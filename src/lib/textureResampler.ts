import type { ColorFamily } from '../types/material';
import { blobToArrayBuffer, loadImageFromBlob } from './hash';

export interface NanoBananaImageConfig {
  aspectRatio: string;
  imageSize: '1K' | '2K' | '4K';
}

export type PbrResolutionMode = '1k' | 'match';

const SUPPORTED_ASPECT_RATIOS: Array<{ label: string; ratio: number }> = [
  { label: '1:1', ratio: 1 },
  { label: '5:4', ratio: 5 / 4 },
  { label: '4:5', ratio: 4 / 5 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '3:4', ratio: 3 / 4 },
  { label: '3:2', ratio: 3 / 2 },
  { label: '2:3', ratio: 2 / 3 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '9:16', ratio: 9 / 16 },
  { label: '21:9', ratio: 21 / 9 },
];

export function selectNanoBananaImageConfig(width: number, height: number): NanoBananaImageConfig {
  const safeW = Math.max(64, width);
  const safeH = Math.max(64, height);
  const targetRatio = safeW / safeH;

  let best = SUPPORTED_ASPECT_RATIOS[0];
  let bestDelta = Math.abs(Math.log(targetRatio / best.ratio));
  for (const candidate of SUPPORTED_ASPECT_RATIOS) {
    const delta = Math.abs(Math.log(targetRatio / candidate.ratio));
    if (delta < bestDelta) {
      best = candidate;
      bestDelta = delta;
    }
  }

  const pixels = safeW * safeH;
  const maxSide = Math.max(safeW, safeH);
  let imageSize: '1K' | '2K' | '4K' = '1K';
  if (pixels > 4_400_000 || maxSide > 3200) {
    imageSize = '4K';
  } else if (pixels > 1_100_000 || maxSide > 1600) {
    imageSize = '2K';
  }

  return {
    aspectRatio: best.label,
    imageSize,
  };
}

/**
 * Computes aspect-preserving target dimensions for PBR maps.
 * In `'1k'` mode, scales `2K`/`4K` textures down into the native `1K` API tier (~1 MP)
 * so V-Ray / Enscape materials get clean, aligned relief maps without 4K API surcharges.
 */
export function computePbrDimensions(
  diffuseWidth: number,
  diffuseHeight: number,
  mode: PbrResolutionMode = '1k'
): { width: number; height: number } {
  const safeW = Math.max(64, Math.round(diffuseWidth));
  const safeH = Math.max(64, Math.round(diffuseHeight));
  if (mode === 'match' || selectNanoBananaImageConfig(safeW, safeH).imageSize === '1K') {
    return { width: safeW, height: safeH };
  }

  const maxPixels = 1_048_576; // 1024 × 1024
  const maxLongEdge = 1536; // Keeps extreme strips crisp within 21:9 1K native bounds
  const areaScale = Math.sqrt(maxPixels / (safeW * safeH));
  const edgeScale = maxLongEdge / Math.max(safeW, safeH);
  const scale = Math.min(1, areaScale, edgeScale);

  const roundEven = (v: number) => Math.max(64, Math.round(v / 2) * 2);
  return {
    width: roundEven(safeW * scale),
    height: roundEven(safeH * scale),
  };
}

/**
 * Deterministically maps a 6-digit HEX pigment into Texture Studio's interior-design
 * ColorFamily taxonomy using HSL thresholds (used on image-only HEX recolor versions).
 */
export function classifyHexToColorFamily(hex: string): ColorFamily {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return 'Warm Neutrals';
  }

  const r = parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = parseInt(cleaned.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

  let h = 0;
  if (delta > 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
    if (h < 0) h += 360;
  }

  if (l <= 0.19) return 'Blacks & Charcoals';
  if (l >= 0.87 && s <= 0.35) return 'Whites & Creams';

  // Low-saturation architectural neutrals
  if (s <= 0.14) {
    if (l >= 0.78) return 'Whites & Creams';
    // Warm-leaning neutrals (beige/taupe/greige) vs cool architectural grays
    if (r >= b + 0.02 && h >= 15 && h <= 65) return 'Warm Neutrals';
    return 'Cool Grays';
  }

  // Warm sand / cream / greige neutrals with moderate saturation
  if (l >= 0.72 && s <= 0.32 && h >= 20 && h <= 60) {
    return 'Warm Neutrals';
  }

  // Chromatic architectural color families
  if (h >= 75 && h < 170) return 'Greens';
  if (h >= 170 && h < 265) return 'Blues';
  if (h >= 265 && h < 335) {
    return l < 0.38 ? 'Blacks & Charcoals' : 'Terracotta & Reds';
  }
  if (h >= 335 || h < 20) {
    return l < 0.36 && s < 0.48 ? 'Browns & Woods' : 'Terracotta & Reds';
  }
  // Orange / Amber / Brown / Yellow range (20..75)
  if (h >= 20 && h < 44) {
    if (l <= 0.56) return 'Browns & Woods';
    return s >= 0.45 ? 'Terracotta & Reds' : 'Warm Neutrals';
  }
  // 44..75: Yellows, Ochres, or Olive-Browns
  if (l <= 0.45) return 'Browns & Woods';
  return 'Yellows & Ochres';
}

export function base64ToBlob(base64: string, mimeType = 'image/png'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blobToArrayBuffer(blob);
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Resamples a generated image Blob to the exact requested pixel dimensions (e.g., 1000×1000 px).
 * When `seamlessWrap` is true:
 * - Scales cleanly without slicing off outer edges (preserving edge wrap continuity)
 * - Uses a 3×3 toroidally tiled intermediate canvas so bicubic resampling wraps across all 4 edges
 *   with zero 1–2px clamp-to-edge border asymmetry.
 */
export async function resampleTextureBlob(
  blob: Blob,
  targetWidth: number,
  targetHeight: number,
  options?: { seamlessWrap?: boolean }
): Promise<Blob> {
  const img = await loadImageFromBlob(blob);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  if (srcW === targetWidth && srcH === targetHeight && blob.type === 'image/png') {
    return blob;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable for texture resampling.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (options?.seamlessWrap) {
    // Wrap-safe 3×3 toroidal resampling: prevents clamp-to-edge border blur and avoids cropping off edges
    const pad = Math.max(8, Math.min(32, Math.round(Math.min(srcW, srcH) * 0.04)));
    const tiledCanvas = document.createElement('canvas');
    tiledCanvas.width = srcW + pad * 2;
    tiledCanvas.height = srcH + pad * 2;
    const tCtx = tiledCanvas.getContext('2d');

    if (tCtx) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          tCtx.drawImage(img, pad + ox * srcW, pad + oy * srcH, srcW, srcH);
        }
      }
      ctx.drawImage(tiledCanvas, pad, pad, srcW, srcH, 0, 0, targetWidth, targetHeight);
    } else {
      ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, targetWidth, targetHeight);
    }
  } else {
    const srcAspect = srcW / srcH;
    const dstAspect = targetWidth / targetHeight;

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;

    if (srcAspect > dstAspect) {
      sw = srcH * dstAspect;
      sx = (srcW - sw) / 2;
    } else if (srcAspect < dstAspect) {
      sh = srcW / dstAspect;
      sy = (srcH - sh) / 2;
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  }

  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!out) throw new Error('Failed to encode resampled PNG texture.');
  return out;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function colorDistSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

/**
 * Quantizes pixel RGB tuples (exposed for direct unit testing) into `count` distinct dominant hexes.
 */
export function quantizeRgbSamplesToHexes(
  pixels: Array<[number, number, number]>,
  count = 5
): string[] {
  if (pixels.length === 0) return [];

  // 5-bit per channel histogram bucket quantization (fast, deterministic, ideal for material swatches)
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (const [r, g, b] of pixels) {
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = buckets.get(key);
    if (entry) {
      entry.r += r;
      entry.g += g;
      entry.b += b;
      entry.n += 1;
    } else {
      buckets.set(key, { r, g, b, n: 1 });
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => b.n - a.n)
    .map((entry) => ({
      rgb: [entry.r / entry.n, entry.g / entry.n, entry.b / entry.n] as [number, number, number],
      n: entry.n,
    }));

  const selected: Array<[number, number, number]> = [];
  const minDistSq = 28 * 28; // Ensure swatches are visually distinct

  for (const item of sorted) {
    if (selected.length >= count) break;
    const tooClose = selected.some((existing) => colorDistSq(existing, item.rgb) < minDistSq);
    if (!tooClose) {
      selected.push(item.rgb);
    }
  }

  // Fill remaining slots with slightly relaxed threshold if material is near-monochrome
  if (selected.length < Math.min(3, sorted.length)) {
    for (const item of sorted) {
      if (selected.length >= Math.min(3, count)) break;
      const tooClose = selected.some((existing) => colorDistSq(existing, item.rgb) < 10 * 10);
      if (!tooClose) {
        selected.push(item.rgb);
      }
    }
  }

  return selected.map(([r, g, b]) => rgbToHex(r, g, b));
}

/**
 * Extracts dominant hex palette directly from a generated texture Blob.
 */
export async function extractDominantHexesFromBlob(blob: Blob, count = 5): Promise<string[]> {
  if (typeof document === 'undefined') return [];
  try {
    const img = await loadImageFromBlob(blob);
    const sampleSize = 48;
    const canvas = document.createElement('canvas');
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];

    ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
    const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);
    const pixels: Array<[number, number, number]> = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      pixels.push([data[i], data[i + 1], data[i + 2]]);
    }
    return quantizeRgbSamplesToHexes(pixels, count);
  } catch {
    return [];
  }
}
