import React, { useEffect, useRef, useState } from 'react';
import { Camera, Download, ImagePlus, RotateCcw, Sparkles, Upload } from 'lucide-react';
import { OpticalFrame } from '../types';
import { formatRupiah, materialLabel } from '../utils/format';

interface AITryOnViewProps {
  frames: OpticalFrame[];
  /** Product to start with, e.g. from a frame's detail page */
  initialFrame?: OpticalFrame | null;
  onOpenArTryOn: () => void;
}

type Product = { kind: 'frame'; frame: OpticalFrame } | { kind: 'upload'; dataUrl: string };

const MAX_SIDE = 1024;

/** Shrinks a photo to at most 1024 px on its long side as JPEG, so uploads stay small */
const toJpeg = (src: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff'; // transparent PNGs get a white background
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Gambar tidak bisa dibaca.'));
    img.src = src;
  });

const readFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => toJpeg(reader.result as string).then(resolve, reject);
    reader.onerror = () => reject(new Error('File tidak bisa dibaca.'));
    reader.readAsDataURL(file);
  });

/**
 * "Coba pakai (AI)": the visitor's photo plus any product photo, from the catalog or uploaded
 * (a screenshot from any online shop works), turned into one picture of them wearing it by a
 * Gemini image model on the server. It shows the look, not the fit.
 */
export const AITryOnView: React.FC<AITryOnViewProps> = ({ frames, initialFrame, onOpenArTryOn }) => {
  const [person, setPerson] = useState<string | null>(null);
  const [product, setProduct] = useState<Product | null>(initialFrame ? { kind: 'frame', frame: initialFrame } : null);
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const personInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const productInput = useRef<HTMLInputElement>(null);

  // Elapsed time while the image is being made (it takes a while)
  useEffect(() => {
    if (state !== 'working') return;
    setSeconds(0);
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [state]);

  const pickPerson = async (file?: File) => {
    if (!file) return;
    try {
      setPerson(await readFile(file));
      setResult(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pickProduct = async (file?: File) => {
    if (!file) return;
    try {
      setProduct({ kind: 'upload', dataUrl: await readFile(file) });
      setResult(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const generate = async () => {
    if (!person || !product) return;
    setState('working');
    setError(null);
    try {
      const productImage = product.kind === 'frame' ? await toJpeg(product.frame.imageUrl) : product.dataUrl;
      const productNote =
        product.kind === 'frame'
          ? `wooden eyeglasses frame "${product.frame.name}" in ${product.frame.material} wood`
          : '';
      const res = await fetch('/api/try-on', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personImage: person, productImage, productNote }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membuat gambar. Coba lagi.');
      setResult(data.image);
      setState('done');
    } catch (e) {
      setError((e as Error).message);
      setState('error');
    }
  };

  const productPreview = product ? (product.kind === 'frame' ? product.frame.imageUrl : product.dataUrl) : null;
  const ready = Boolean(person && product && consent) && state !== 'working';
  const isGlasses = product?.kind === 'frame';

  return (
    <div className="space-y-10">
      <div className="space-y-2 max-w-2xl">
        <span className="inline-flex items-center gap-1.5 text-sm text-sage">
          <Sparkles className="w-4 h-4" />
          Coba pakai (AI)
        </span>
        <h2 className="text-3xl md:text-4xl font-normal tracking-[-0.04em] text-ink">Lihat dirimu memakai produk apa saja.</h2>
        <p className="text-muted leading-relaxed">
          Unggah fotomu dan foto produknya: frame dari koleksi, atau tangkapan layar jaket, baju, tas, topi dari toko online
          mana pun. AI membuat gambar kamu memakainya.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr_1.2fr] gap-6 items-start">
        {/* 1. The visitor */}
        <section className="min-w-0 rounded-3xl border border-line bg-white p-5 space-y-4">
          <p className="text-sm text-ink"><span className="text-sage tabular-nums">01</span> Fotomu</p>
          <div className="aspect-[3/4] rounded-2xl bg-soft overflow-hidden flex items-center justify-center">
            {person ? (
              <img src={person} alt="Fotomu" className="w-full h-full object-cover" />
            ) : (
              <p className="px-6 text-center text-sm text-muted">Badan menghadap kamera, terang, satu orang saja.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => personInput.current?.click()} className="h-10 rounded-full border border-line hover:border-ink text-sm text-ink flex items-center justify-center gap-1.5">
              <Upload className="w-4 h-4" />
              Unggah
            </button>
            <button onClick={() => cameraInput.current?.click()} className="h-10 rounded-full border border-line hover:border-ink text-sm text-ink flex items-center justify-center gap-1.5">
              <Camera className="w-4 h-4" />
              Kamera
            </button>
          </div>
          <input ref={personInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pickPerson(e.target.files?.[0])} />
          <input ref={cameraInput} type="file" accept="image/*" capture="user" hidden onChange={(e) => pickPerson(e.target.files?.[0])} />
        </section>

        {/* 2. The product */}
        <section className="min-w-0 rounded-3xl border border-line bg-white p-5 space-y-4">
          <p className="text-sm text-ink"><span className="text-sage tabular-nums">02</span> Produk</p>
          <div className="aspect-[3/4] rounded-2xl bg-soft overflow-hidden flex items-center justify-center">
            {productPreview ? (
              <img src={productPreview} alt="Produk" className="w-full h-full object-contain bg-white" />
            ) : (
              <p className="px-6 text-center text-sm text-muted">Pilih frame di bawah, atau unggah foto produk lain.</p>
            )}
          </div>
          <button onClick={() => productInput.current?.click()} className="w-full h-10 rounded-full border border-line hover:border-ink text-sm text-ink flex items-center justify-center gap-1.5">
            <ImagePlus className="w-4 h-4" />
            Unggah foto produk
          </button>
          <input ref={productInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pickProduct(e.target.files?.[0])} />
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1">
            {frames.map((f) => {
              const active = product?.kind === 'frame' && product.frame.id === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() => {
                    setProduct({ kind: 'frame', frame: f });
                    setResult(null);
                  }}
                  title={`${f.name} · ${materialLabel(f.material)} · ${formatRupiah(f.price)}`}
                  aria-pressed={active}
                  className={`shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 ${active ? 'border-ink' : 'border-transparent'}`}
                >
                  <img src={f.imageUrl} alt={f.name} className="w-full h-full object-cover" />
                </button>
              );
            })}
          </div>
        </section>

        {/* 3. The result */}
        <section className="min-w-0 rounded-3xl border border-line bg-white p-5 space-y-4">
          <p className="text-sm text-ink"><span className="text-sage tabular-nums">03</span> Hasil</p>
          <div className="aspect-[3/4] rounded-2xl bg-soft overflow-hidden flex items-center justify-center">
            {result ? (
              <img src={result} alt="Kamu memakai produk ini (dibuat AI)" className="w-full h-full object-cover" />
            ) : state === 'working' ? (
              <div className="text-center space-y-2 px-6">
                <Sparkles className="w-6 h-6 text-sage mx-auto animate-pulse" />
                <p className="text-sm text-ink">Membuat gambar… {seconds} dtk</p>
                <p className="text-xs text-muted">Biasanya 15–60 detik.</p>
              </div>
            ) : (
              <p className="px-6 text-center text-sm text-muted">Hasilnya muncul di sini.</p>
            )}
          </div>

          {state !== 'done' ? (
            <>
              <label className="flex items-start gap-2 text-xs text-muted leading-relaxed cursor-pointer">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 accent-ink" />
                Saya setuju foto saya dikirim ke Google Gemini untuk membuat gambar ini. FrameAI tidak menyimpan fotonya.
              </label>
              <button
                onClick={generate}
                disabled={!ready}
                className="w-full h-12 rounded-full bg-ink hover:bg-ink-soft disabled:opacity-40 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
                {state === 'working' ? 'Membuat gambar…' : 'Buat gambar'}
              </button>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <a
                href={result!}
                download="frameai-coba-pakai.png"
                className="h-12 rounded-full bg-ink hover:bg-ink-soft text-white text-sm font-medium flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                Unduh
              </a>
              <button
                onClick={() => {
                  setResult(null);
                  setState('idle');
                }}
                className="h-12 rounded-full border border-line hover:border-ink text-sm text-ink flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Coba lagi
              </button>
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}

          <p className="text-xs text-muted leading-relaxed">
            Gambar dibuat AI untuk melihat tampilan, <strong className="font-medium text-body">bukan ukuran</strong>: AI cenderung
            membuat produk terlihat pas.
            {isGlasses && (
              <>
                {' '}
                Untuk ukuran asli frame,{' '}
                <button onClick={onOpenArTryOn} className="underline underline-offset-2 text-ink">
                  coba lewat kamera AR
                </button>
                .
              </>
            )}
          </p>
        </section>
      </div>
    </div>
  );
};
