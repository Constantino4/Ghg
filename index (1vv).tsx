
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Type } from "@google/genai";
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

// --- DATABASE SERVICE ---
const DB_NAME = "LuminaStudioDB";
const STORE_NAME = "assets";

const initDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
  });
};

const saveAsset = async (asset: any) => {
  const db = await initDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put({ ...asset, id: crypto.randomUUID(), timestamp: Date.now() });
};

const getAssets = async (): Promise<any[]> => {
  const db = await initDB();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result.sort((a,b) => b.timestamp - a.timestamp));
  });
};

// --- HELPERS ---
const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.readAsDataURL(file);
  });
};

// --- UI COMPONENTS ---
const Loader = ({ msg }: { msg: string }) => (
  <div className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center">
    <div className="loader-ring mb-6"></div>
    <p className="text-[10px] font-black uppercase tracking-[0.5em] text-emerald-400 animate-pulse">{msg}</p>
  </div>
);

const App = () => {
  const [view, setView] = useState<'scan' | 'create' | 'edit' | 'animate' | 'history'>('scan');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [imageIn, setImageIn] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const loader = document.getElementById('loading-screen');
    if (loader) {
      loader.style.opacity = '0';
      setTimeout(() => loader.style.display = 'none', 500);
    }
    loadHistory();
  }, []);

  const loadHistory = async () => {
    const data = await getAssets();
    setHistory(data);
  };

  const handleAction = async () => {
    // @ts-ignore
    const hasKey = await window.aistudio.hasSelectedApiKey();
    if (!hasKey) {
      // @ts-ignore
      await window.aistudio.openSelectKey();
      return;
    }

    setLoading(true);
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || "" });

    try {
      if (view === 'scan' && imageIn) {
        setStatus("Analisando Composição...");
        const res = await ai.models.generateContent({
          model: 'gemini-3-flash-preview',
          contents: {
            parts: [
              { inlineData: { data: imageIn.split(',')[1], mimeType: 'image/png' } },
              { text: "Analise a comida. Retorne JSON: cal (calorias), p (proteina), c (carboidrato), f (gordura), score (0-100) e foods (array strings)." }
            ]
          },
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                cal: { type: Type.NUMBER },
                p: { type: Type.NUMBER },
                c: { type: Type.NUMBER },
                f: { type: Type.NUMBER },
                score: { type: Type.NUMBER },
                foods: { type: Type.ARRAY, items: { type: Type.STRING } }
              }
            }
          }
        });
        const data = JSON.parse(res.text);
        setResult({ ...data, type: 'nutri', url: imageIn });
        await saveAsset({ type: 'SCAN', img: imageIn, data });
      }

      if (view === 'create' && prompt) {
        setStatus("Criando Imagem...");
        const res = await ai.models.generateContent({
          model: 'gemini-2.5-flash-image',
          contents: { parts: [{ text: prompt }] }
        });
        const part = res.candidates?.[0]?.content?.parts.find(p => p.inlineData);
        if (part?.inlineData) {
          const url = `data:image/png;base64,${part.inlineData.data}`;
          setResult({ url, type: 'image', prompt });
          await saveAsset({ type: 'GERAR', img: url, prompt });
        }
      }

      if (view === 'edit' && imageIn && prompt) {
        setStatus("Processando Edição...");
        const res = await ai.models.generateContent({
          model: 'gemini-2.5-flash-image',
          contents: {
            parts: [
              { inlineData: { data: imageIn.split(',')[1], mimeType: 'image/png' } },
              { text: prompt }
            ]
          }
        });
        const part = res.candidates?.[0]?.content?.parts.find(p => p.inlineData);
        if (part?.inlineData) {
          const url = `data:image/png;base64,${part.inlineData.data}`;
          setResult({ url, type: 'image', prompt });
          await saveAsset({ type: 'EDIT', img: url, prompt });
        }
      }

      if (view === 'animate' && imageIn) {
        setStatus("Gerando Vídeo (Veo)...");
        let op = await ai.models.generateVideos({
          model: 'veo-3.1-fast-generate-preview',
          image: { imageBytes: imageIn.split(',')[1], mimeType: 'image/png' },
          prompt: prompt || "Cinematic smooth motion",
          config: { numberOfVideos: 1, resolution: '720p', aspectRatio: '16:9' }
        });
        while (!op.done) {
          await new Promise(r => setTimeout(r, 8000));
          op = await ai.operations.getVideosOperation({ operation: op });
        }
        const uri = op.response.generatedVideos[0].video.uri;
        const resp = await fetch(`${uri}&key=${process.env.API_KEY}`);
        const blob = await resp.blob();
        const videoUrl = URL.createObjectURL(blob);
        setResult({ video: videoUrl, type: 'video', url: imageIn });
        await saveAsset({ type: 'ANIM', img: imageIn, video: videoUrl });
      }
      loadHistory();
    } catch (e: any) {
      alert("Erro na IA: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleExportPDF = async () => {
    if (!reportRef.current) return;
    const canvas = await html2canvas(reportRef.current, { backgroundColor: '#020617' });
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF('p', 'mm', 'a4');
    pdf.addImage(imgData, 'PNG', 0, 0, 210, (canvas.height * 210) / canvas.width);
    pdf.save(`lumina-report-${Date.now()}.pdf`);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col pb-32">
      <header className="fixed top-0 inset-x-0 z-50 glass px-6 py-4 flex justify-between items-center border-b border-white/5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-emerald-500 rounded-xl flex items-center justify-center font-black text-slate-950 italic">L</div>
          <h1 className="font-black uppercase tracking-tighter text-lg">Lumina <span className="text-emerald-500">Studio</span></h1>
        </div>
        <button onClick={() => { // @ts-ignore
          window.aistudio.openSelectKey(); }} className="text-[10px] font-black uppercase bg-white/5 border border-white/10 px-4 py-2 rounded-xl text-emerald-400">Chave API</button>
      </header>

      <main className="flex-1 pt-24 px-6 max-w-xl mx-auto w-full space-y-8 animate-up">
        <h2 className="text-4xl font-black uppercase tracking-tighter">
          {view === 'scan' && <span className="text-emerald-400">Scanner Nutri</span>}
          {view === 'create' && <span className="text-purple-400">Criar Arte</span>}
          {view === 'edit' && <span className="text-blue-400">Editor IA</span>}
          {view === 'animate' && <span className="text-orange-400">Animar</span>}
          {view === 'history' && <span className="text-slate-500">Histórico</span>}
        </h2>

        {view !== 'create' && view !== 'history' && (
          <div onClick={() => fileRef.current?.click()} className="h-72 w-full glass rounded-[2.5rem] flex items-center justify-center overflow-hidden border-2 border-dashed border-white/5 cursor-pointer shadow-2xl active:scale-95 transition-all">
            {imageIn ? <img src={imageIn} className="w-full h-full object-cover" /> : <p className="text-[10px] font-black uppercase tracking-widest opacity-30">Tocar para Imagem</p>}
          </div>
        )}

        {view !== 'history' && (
          <div className="space-y-6">
            {view !== 'scan' && (
              <textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Comandos para a IA..." className="w-full bg-slate-900 border border-white/5 rounded-3xl p-6 text-sm outline-none focus:border-emerald-500/30 min-h-[120px]" />
            )}
            <button onClick={handleAction} disabled={loading || (view !== 'create' && !imageIn)} className="w-full py-5 bg-emerald-600 rounded-2xl font-black uppercase tracking-widest text-slate-950 text-xs shadow-xl active:scale-95 transition-all">
              {loading ? 'Processando...' : 'Ativar IA'}
            </button>
          </div>
        )}

        {result && view !== 'history' && (
          <div className="animate-up space-y-6">
            {result.url && result.type !== 'nutri' && <img src={result.url} className="w-full rounded-[2.5rem] shadow-2xl" />}
            {result.video && <video src={result.video} controls autoPlay loop className="w-full rounded-[2.5rem] shadow-2xl" />}
            {result.type === 'nutri' && (
              <div ref={reportRef} className="glass p-8 rounded-[2.5rem] space-y-6 bg-slate-950">
                <div className="flex justify-between items-center">
                   <h3 className="text-6xl font-black">{result.cal} <span className="text-xs text-emerald-500 block uppercase">Kcal</span></h3>
                   <div className="text-right"><p className="text-[10px] uppercase font-bold opacity-50">Score Saúde</p><p className="text-3xl font-black text-emerald-400">{result.score}</p></div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {[['P', result.p, 'blue'], ['C', result.c, 'orange'], ['G', result.f, 'yellow']].map(([l, v, c]) => (
                    <div key={l as string} className="bg-white/5 p-4 rounded-2xl border border-white/5 text-center">
                      <p className={`text-[10px] font-black text-${c}-400 uppercase`}>{l as string}</p>
                      <p className="text-lg font-bold">{v as number}g</p>
                    </div>
                  ))}
                </div>
                <button onClick={handleExportPDF} className="w-full py-4 bg-white/5 border border-white/10 rounded-2xl text-[10px] font-black uppercase">Exportar PDF</button>
              </div>
            )}
          </div>
        )}

        {view === 'history' && (
          <div className="grid grid-cols-2 gap-4">
            {history.map(h => (
              <div key={h.id} className="glass rounded-3xl overflow-hidden aspect-square relative group">
                <img src={h.img} className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition-all" />
                <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col justify-end p-4">
                  <p className="text-[8px] font-black text-emerald-400 uppercase">{h.type}</p>
                  <p className="text-[10px] text-slate-300 truncate italic">{h.prompt || 'Análise'}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <nav className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 flex gap-2 p-2 bg-slate-900/90 backdrop-blur-3xl rounded-[2.2rem] border border-white/10 shadow-2xl">
        {['scan', 'create', 'edit', 'animate', 'history'].map(v => (
          <button key={v} onClick={() => { setView(v as any); setResult(null); setImageIn(null); setPrompt(''); }} className={`px-5 py-3 rounded-2xl text-[10px] font-black uppercase transition-all ${view === v ? 'bg-emerald-600 text-white' : 'text-slate-500'}`}>
            {v === 'scan' ? 'Nutri' : v.charAt(0).toUpperCase() + v.slice(1)}
          </button>
        ))}
      </nav>

      {loading && <Loader msg={status} />}
      <input type="file" ref={fileRef} className="hidden" accept="image/*" onChange={async (e) => {
        const file = e.target.files?.[0];
        if (file) setImageIn(`data:${file.type};base64,${await fileToBase64(file)}`);
      }} />
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
