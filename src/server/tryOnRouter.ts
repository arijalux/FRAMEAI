import { Router, Request, Response, NextFunction } from 'express';
import { getAi, isTransient } from './geminiRouter';

/**
 * POST /api/try-on
 * Puts a product (a frame, clothing, a bag...) from one photo onto the person in another, with
 * a Gemini image model. The result shows how it looks, not how it fits: image models make
 * things look like they fit, so sizes still come from AR (glasses) or measurements.
 * Photos are only passed through to Gemini; nothing is stored.
 */
export const tryOnRouter = Router();

// Image generation costs far more than text, so it gets its own, tighter limit per client IP
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 5;
const counts = new Map<string, { count: number; start: number }>();

function tryOnLimit(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const entry = counts.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    counts.set(key, { count: 1, start: now });
    if (counts.size > 10_000) for (const [k, v] of counts) if (now - v.start >= WINDOW_MS) counts.delete(k);
    next();
    return;
  }
  if (entry.count >= MAX_PER_WINDOW) {
    const retryAfter = Math.ceil((entry.start + WINDOW_MS - now) / 1000);
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      success: false,
      error: `Batas ${MAX_PER_WINDOW} gambar per 10 menit tercapai. Coba lagi dalam ${Math.ceil(retryAfter / 60)} menit.`,
    });
    return;
  }
  entry.count++;
  next();
}

// Newest first; the older ones take over when a model is busy
const IMAGE_MODELS = ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
const TIMEOUT_MS = 90_000;

// ~3 MB of image each after the client shrinks them; base64 adds a third
const MAX_BASE64_CHARS = 4_000_000;
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

const parseImage = (value: unknown) => {
  if (typeof value !== 'string' || value.length > MAX_BASE64_CHARS + 40) return null;
  const match = DATA_URL.exec(value);
  return match ? { mimeType: match[1], data: match[2] } : null;
};

const PROMPT = (productNote: string) => `You are a virtual fitting room for an Indonesian online shop.
Image 1 is a photo of a customer. Image 2 is a product photo${productNote ? ` (${productNote})` : ''}.

Create one photorealistic photo of the same customer from image 1 wearing or using the product from image 2.
- Keep the customer exactly the same: face, identity, skin tone, hair, body shape and proportions, pose, and the background and lighting of image 1.
- Keep the product exactly as designed: shape, colour, material, pattern, text and logos. Do not invent details.
- Place it the way it is normally worn: glasses on the face, a top on the torso, trousers on the legs, a bag in the hand or on the shoulder.
- Do not make the person thinner, taller or otherwise more idealised, and do not add other people or text.
Return only the image.`;

tryOnRouter.post('/try-on', tryOnLimit, async (req: Request, res: Response): Promise<void> => {
  const person = parseImage(req.body?.personImage);
  const product = parseImage(req.body?.productImage);
  const productNote = typeof req.body?.productNote === 'string' ? req.body.productNote.slice(0, 120) : '';
  if (!person || !product) {
    res.status(400).json({ success: false, error: 'Foto kamu dan foto produk wajib diisi (JPG, PNG atau WebP, maks. 3 MB).' });
    return;
  }

  let lastError: unknown;
  for (const model of IMAGE_MODELS) {
    try {
      const response = await getAi().models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [{ inlineData: person }, { inlineData: product }, { text: PROMPT(productNote) }],
          },
        ],
        config: { responseModalities: ['IMAGE'], httpOptions: { timeout: TIMEOUT_MS } },
      });
      const image = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!image?.data) {
        // The model answered without an image: usually a safety refusal or an unusable photo
        res.status(422).json({
          success: false,
          error: 'AI tidak bisa membuat gambar dari foto ini. Coba foto lain: wajah atau badan terlihat jelas dan produk tanpa latar ramai.',
        });
        return;
      }
      res.json({ success: true, image: `data:${image.mimeType ?? 'image/png'};base64,${image.data}`, model });
      return;
    } catch (error) {
      lastError = error;
      if (!isTransient(error)) break;
      console.warn(`Try-on model ${model} unavailable, trying next:`, (error as { status?: number }).status ?? (error as Error).message);
    }
  }
  const message = (lastError as Error)?.message ?? String(lastError);
  console.error('Try-on failed:', message);
  // Free-tier keys have no image-model quota at all ("limit: 0"), which is not a busy service
  const noQuota = (lastError as { status?: number }).status === 429 && /RESOURCE_EXHAUSTED|quota/i.test(message);
  res.status(503).json({
    success: false,
    error: noQuota
      ? 'Coba pakai AI belum aktif: kuota model gambar Gemini di server habis atau belum diaktifkan.'
      : 'Layanan coba pakai AI sedang sibuk. Silakan coba lagi sebentar lagi.',
  });
});
