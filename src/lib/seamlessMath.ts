import { loadImageFromBlob } from './hash';
import { normalizePbrRgba } from './pbrPromptBuilder';
import type { PbrMapType } from '../types/material';

export type SeamHealthRating = 'good' | 'minor' | 'visible';

export interface SeamDiagnostics {
  /** Seam boundary pixel step divided by natural interior pixel step (horizontal wrap). */
  horizontalRatio: number;
  /** Seam boundary pixel step divided by natural interior pixel step (vertical wrap). */
  verticalRatio: number;
  /** Max RGB mean color delta across opposing 16px edge strips (0–255). */
  maxEdgeStripDelta: number;
  /** Max minus min mean luminance across the 4 quadrants + center (0–255). */
  quadrantLumaSpread: number;
  rating: SeamHealthRating;
  lightingEven: boolean;
}

/**
 * Exact modular toroidal roll on RGBA pixel buffers.
 * Shifting by (+dx, +dy) then (-dx, -dy) restores the original buffer bit-for-bit.
 */
export function rollRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  dx: number,
  dy: number
): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(src.length);
  const shiftX = ((Math.trunc(dx) % width) + width) % width;
  const shiftY = ((Math.trunc(dy) % height) + height) % height;

  for (let y = 0; y < height; y++) {
    const srcY = (y - shiftY + height) % height;
    const dstRow = y * width * 4;
    const srcRow = srcY * width * 4;
    for (let x = 0; x < width; x++) {
      const srcX = (x - shiftX + width) % width;
      const d = dstRow + x * 4;
      const s = srcRow + srcX * 4;
      dst[d] = src[s];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s + 2];
      dst[d + 3] = src[s + 3];
    }
  }
  return dst;
}

/**
 * Builds both:
 * 1) A strict lossless binary PNG RGBA mask (255 white in editable '+' center cross, 0 black outside)
 *    for Nano Banana 3's hard-mask bounded inpainting (`BASE_IMAGE` + `MASK`).
 * 2) A matching float [0..1] cosine-feathered alpha map for locking untouched outer perimeter pixels.
 */
export function buildSeamCrossMask(
  width: number,
  height: number,
  coreHalfRatio = 0.05,
  featherRatio = 0.03
): { binaryMaskRgba: Uint8ClampedArray; featherAlpha: Float32Array } {
  const binaryMaskRgba = new Uint8ClampedArray(width * height * 4);
  const featherAlpha = new Float32Array(width * height);

  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);

  const coreX = Math.max(4, Math.round(width * coreHalfRatio));
  const featherX = Math.max(4, Math.round(width * featherRatio));
  const totalX = coreX + featherX;

  const coreY = Math.max(4, Math.round(height * coreHalfRatio));
  const featherY = Math.max(4, Math.round(height * featherRatio));
  const totalY = coreY + featherY;

  const axisAlpha = (dist: number, core: number, feather: number): number => {
    if (dist <= core) return 1;
    if (dist >= core + feather) return 0;
    const t = (dist - core) / feather;
    return 0.5 * (1 + Math.cos(Math.PI * t));
  };

  for (let y = 0; y < height; y++) {
    const dy = Math.abs(y - cy);
    const ay = axisAlpha(dy, coreY, featherY);
    const inBandY = dy <= totalY;

    for (let x = 0; x < width; x++) {
      const dx = Math.abs(x - cx);
      const ax = axisAlpha(dx, coreX, featherX);
      const alpha = Math.max(ax, ay);
      const inBand = inBandY || dx <= totalX;

      const idx = y * width + x;
      featherAlpha[idx] = alpha;

      const v = inBand ? 255 : 0;
      const p = idx * 4;
      binaryMaskRgba[p] = v;
      binaryMaskRgba[p + 1] = v;
      binaryMaskRgba[p + 2] = v;
      binaryMaskRgba[p + 3] = 255;
    }
  }

  return { binaryMaskRgba, featherAlpha };
}

/**
 * Composites the Nano Banana healed central cross back onto the original rolled pixels
 * using cosine feathering so the 4 outer corners remain 100% bit-identical to originalRolled.
 */
export function compositeHealedCrossRgba(
  originalRolled: Uint8ClampedArray,
  healedRolled: Uint8ClampedArray,
  width: number,
  height: number,
  coreHalfRatio = 0.05,
  featherRatio = 0.03
): Uint8ClampedArray {
  const { featherAlpha } = buildSeamCrossMask(width, height, coreHalfRatio, featherRatio);
  const out = new Uint8ClampedArray(originalRolled.length);

  for (let i = 0; i < featherAlpha.length; i++) {
    const a = featherAlpha[i];
    const p = i * 4;
    if (a <= 0) {
      out[p] = originalRolled[p];
      out[p + 1] = originalRolled[p + 1];
      out[p + 2] = originalRolled[p + 2];
      out[p + 3] = originalRolled[p + 3];
    } else if (a >= 1) {
      out[p] = healedRolled[p];
      out[p + 1] = healedRolled[p + 1];
      out[p + 2] = healedRolled[p + 2];
      out[p + 3] = originalRolled[p + 3];
    } else {
      const inv = 1 - a;
      out[p] = Math.round(originalRolled[p] * inv + healedRolled[p] * a);
      out[p + 1] = Math.round(originalRolled[p + 1] * inv + healedRolled[p + 1] * a);
      out[p + 2] = Math.round(originalRolled[p + 2] * inv + healedRolled[p + 2] * a);
      out[p + 3] = originalRolled[p + 3];
    }
  }
  return out;
}

function rgbDist(rgba: Uint8ClampedArray, a: number, b: number): number {
  const dr = rgba[a] - rgba[b];
  const dg = rgba[a + 1] - rgba[b + 1];
  const db = rgba[a + 2] - rgba[b + 2];
  return Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
}

/** 2nd-order smoothness kink: distance between center pixel `m` and midpoint of neighbors `a`, `b`. */
function rgbKink(rgba: Uint8ClampedArray, a: number, m: number, b: number): number {
  const dr = rgba[m] - 0.5 * (rgba[a] + rgba[b]);
  const dg = rgba[m + 1] - 0.5 * (rgba[a + 1] + rgba[b + 1]);
  const db = rgba[m + 2] - 0.5 * (rgba[a + 2] + rgba[b + 2]);
  return Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
}

/**
 * Fast (<3ms) objective seamlessness & macro-lighting diagnostic.
 * Uses both 1st-order edge jump and 2nd-order slope continuity normalized against
 * the texture's own interior variation so smooth periodic waves and high-contrast
 * weaves do not produce false seam warnings.
 */
export function analyzeSeamContinuity(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): SeamDiagnostics {
  if (width < 16 || height < 16) {
    return {
      horizontalRatio: 1,
      verticalRatio: 1,
      maxEdgeStripDelta: 0,
      quadrantLumaSpread: 0,
      rating: 'good',
      lightingEven: true,
    };
  }

  // 1. Horizontal seam (x = 0 vs x = W-1) 1st-order step & 2nd-order kink
  let seamH = 0;
  let seamKinkH = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const p0 = row * 4;
    const p1 = (row + 1) * 4;
    const pLast = (row + width - 1) * 4;
    const pPrev = (row + width - 2) * 4;
    seamH += rgbDist(rgba, p0, pLast);
    seamKinkH += 0.5 * (rgbKink(rgba, pLast, p0, p1) + rgbKink(rgba, pPrev, pLast, p0));
  }
  seamH /= height;
  seamKinkH /= height;

  const sampleCols: number[] = [];
  for (let i = 1; i <= 9; i++) {
    sampleCols.push(Math.max(2, Math.min(width - 3, Math.floor((width * i) / 10))));
  }
  let interiorH = 0;
  let interiorKinkH = 0;
  let countH = 0;
  for (const col of sampleCols) {
    for (let y = 0; y < height; y += 2) {
      const row = y * width;
      const a = (row + col - 1) * 4;
      const m = (row + col) * 4;
      const b = (row + col + 1) * 4;
      interiorH += rgbDist(rgba, m, b);
      interiorKinkH += rgbKink(rgba, a, m, b);
      countH++;
    }
  }
  interiorH = countH > 0 ? interiorH / countH : 1;
  interiorKinkH = countH > 0 ? interiorKinkH / countH : 1;

  // 2. Vertical seam (y = 0 vs y = H-1) 1st-order step & 2nd-order kink
  let seamV = 0;
  let seamKinkV = 0;
  for (let x = 0; x < width; x++) {
    const p0 = x * 4;
    const p1 = (width + x) * 4;
    const pLast = ((height - 1) * width + x) * 4;
    const pPrev = ((height - 2) * width + x) * 4;
    seamV += rgbDist(rgba, p0, pLast);
    seamKinkV += 0.5 * (rgbKink(rgba, pLast, p0, p1) + rgbKink(rgba, pPrev, pLast, p0));
  }
  seamV /= width;
  seamKinkV /= width;

  const sampleRows: number[] = [];
  for (let i = 1; i <= 9; i++) {
    sampleRows.push(Math.max(2, Math.min(height - 3, Math.floor((height * i) / 10))));
  }
  let interiorV = 0;
  let interiorKinkV = 0;
  let countV = 0;
  for (const row of sampleRows) {
    for (let x = 0; x < width; x += 2) {
      const a = ((row - 1) * width + x) * 4;
      const m = (row * width + x) * 4;
      const b = ((row + 1) * width + x) * 4;
      interiorV += rgbDist(rgba, m, b);
      interiorKinkV += rgbKink(rgba, a, m, b);
      countV++;
    }
  }
  interiorV = countV > 0 ? interiorV / countV : 1;
  interiorKinkV = countV > 0 ? interiorKinkV / countV : 1;

  // Require BOTH 1st-order step AND 2nd-order kink to exceed interior baseline
  // so smooth periodic waves at high slope never trigger false positives.
  const hStepRatio = seamH / Math.max(2.5, interiorH);
  const hKinkRatio = seamKinkH / Math.max(2.0, interiorKinkH);
  const vStepRatio = seamV / Math.max(2.5, interiorV);
  const vKinkRatio = seamKinkV / Math.max(2.0, interiorKinkV);

  const horizontalRatio = Number(Math.min(hStepRatio, hKinkRatio).toFixed(2));
  const verticalRatio = Number(Math.min(vStepRatio, vKinkRatio).toFixed(2));

  // 3. Opposing edge-strip tonal step normalized against interior strip variation
  const strip = Math.max(4, Math.min(16, Math.floor(Math.min(width, height) * 0.04)));
  const regionMeanRgb = (x0: number, y0: number, x1: number, y1: number): [number, number, number] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const stepX = Math.max(1, Math.floor((x1 - x0) / 32));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 32));
    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const p = (y * width + x) * 4;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        n++;
      }
    }
    return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
  };

  const meanDelta = (c1: [number, number, number], c2: [number, number, number]) =>
    Math.sqrt(
      0.299 * (c1[0] - c2[0]) ** 2 +
        0.587 * (c1[1] - c2[1]) ** 2 +
        0.114 * (c1[2] - c2[2]) ** 2
    );

  const leftStrip = regionMeanRgb(0, 0, strip, height);
  const rightStrip = regionMeanRgb(width - strip, 0, width, height);
  const topStrip = regionMeanRgb(0, 0, width, strip);
  const bottomStrip = regionMeanRgb(0, height - strip, width, height);

  const hEdgeStripDelta = meanDelta(leftStrip, rightStrip);
  const vEdgeStripDelta = meanDelta(topStrip, bottomStrip);

  let maxInteriorHStrip = 0;
  for (const col of sampleCols) {
    if (col - strip >= 0 && col + strip <= width) {
      const d = meanDelta(
        regionMeanRgb(col - strip, 0, col, height),
        regionMeanRgb(col, 0, col + strip, height)
      );
      if (d > maxInteriorHStrip) maxInteriorHStrip = d;
    }
  }
  let maxInteriorVStrip = 0;
  for (const row of sampleRows) {
    if (row - strip >= 0 && row + strip <= height) {
      const d = meanDelta(
        regionMeanRgb(0, row - strip, width, row),
        regionMeanRgb(0, row, width, row + strip)
      );
      if (d > maxInteriorVStrip) maxInteriorVStrip = d;
    }
  }

  const hStripAnomalous = hEdgeStripDelta / Math.max(4, maxInteriorHStrip);
  const vStripAnomalous = vEdgeStripDelta / Math.max(4, maxInteriorVStrip);
  const maxStripAnomaly = Math.max(hStripAnomalous, vStripAnomalous);
  const maxEdgeStripDelta = Number(Math.max(hEdgeStripDelta, vEdgeStripDelta).toFixed(1));

  // 4. Quadrant luminance balance (macro-tiling brightness evenness)
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  const lumaOf = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const quadLumas = [
    lumaOf(regionMeanRgb(0, 0, midX, midY)),
    lumaOf(regionMeanRgb(midX, 0, width, midY)),
    lumaOf(regionMeanRgb(0, midY, midX, height)),
    lumaOf(regionMeanRgb(midX, midY, width, height)),
  ];
  const quadrantLumaSpread = Number(
    (Math.max(...quadLumas) - Math.min(...quadLumas)).toFixed(1)
  );

  const maxRatio = Math.max(horizontalRatio, verticalRatio);
  const maxAbsoluteSeam = Math.max(seamH, seamV);

  let rating: SeamHealthRating = 'good';
  if (
    (maxRatio >= 1.9 && maxAbsoluteSeam >= 6.5) ||
    (maxEdgeStripDelta >= 12 && maxStripAnomaly >= 1.8)
  ) {
    rating = 'visible';
  } else if (
    (maxRatio >= 1.35 && maxAbsoluteSeam >= 4.0) ||
    (maxEdgeStripDelta >= 6.5 && maxStripAnomaly >= 1.45)
  ) {
    rating = 'minor';
  }

  return {
    horizontalRatio,
    verticalRatio,
    maxEdgeStripDelta,
    quadrantLumaSpread,
    rating,
    lightingEven: quadrantLumaSpread <= 13,
  };
}

/**
 * Applies an ultra-narrow toroidal border stitch (default 3px) on seamless PBR maps
 * (`normal`, `roughness`, `height`) and re-normalizes normals to unit length.
 * Preserves exact 1:1 alignment against the diffuse Albedo map with zero scale drift.
 */
export function stitchSeamlessPbrRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mapType: PbrMapType,
  blendPx = 3
): void {
  const b = Math.max(1, Math.min(blendPx, Math.floor(Math.min(width, height) / 8)));
  const snap = new Uint8ClampedArray(rgba);

  // Blend left/right borders symmetrically across `b` pixels
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let k = 0; k < b; k++) {
      // w = 0.5 at outermost pixel (k = 0), tapering smoothly to 0 at k = b
      const w = 0.5 * Math.cos((Math.PI / 2) * (k / b));
      const leftIdx = row + k * 4;
      const rightIdx = row + (width - 1 - k) * 4;
      for (let c = 0; c < 3; c++) {
        const lv = snap[leftIdx + c];
        const rv = snap[rightIdx + c];
        rgba[leftIdx + c] = Math.round(lv * (1 - w) + rv * w);
        rgba[rightIdx + c] = Math.round(rv * (1 - w) + lv * w);
      }
    }
  }

  // Blend top/bottom borders symmetrically across `b` pixels
  const snap2 = new Uint8ClampedArray(rgba);
  for (let x = 0; x < width; x++) {
    for (let k = 0; k < b; k++) {
      const w = 0.5 * Math.cos((Math.PI / 2) * (k / b));
      const topIdx = (k * width + x) * 4;
      const botIdx = ((height - 1 - k) * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const tv = snap2[topIdx + c];
        const bv = snap2[botIdx + c];
        rgba[topIdx + c] = Math.round(tv * (1 - w) + bv * w);
        rgba[botIdx + c] = Math.round(bv * (1 - w) + tv * w);
      }
    }
  }

  // Re-enforce strict grayscale or unit-length OpenGL normals after border blending
  normalizePbrRgba(rgba, mapType);
}

/** Analyzes an HTMLCanvasElement directly in <3ms for Tile Check UI feedback. */
export function analyzeCanvasSeamContinuity(canvas: HTMLCanvasElement): SeamDiagnostics | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 16 || canvas.height < 16) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return analyzeSeamContinuity(imgData.data, canvas.width, canvas.height);
}

function rgbaToPngBlob(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG blob.'));
    }, 'image/png');
  });
}

async function blobToExactRgba(
  blob: Blob,
  width: number,
  height: number
): Promise<Uint8ClampedArray> {
  const img = await loadImageFromBlob(blob);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data);
}

export interface RolledHealBundle {
  width: number;
  height: number;
  dx: number;
  dy: number;
  originalRolledRgba: Uint8ClampedArray;
  rolledPngBlob: Blob;
  binaryMaskPngBlob: Blob;
}

/**
 * Prepares the 50% toroidally rolled image and exact matching lossless binary PNG '+' mask
 * for Nano Banana 3 hard-mask seam healing.
 */
export async function prepareRolledSeamHealInputs(
  sourceBlob: Blob,
  width: number,
  height: number,
  coreHalfRatio = 0.05,
  featherRatio = 0.03
): Promise<RolledHealBundle> {
  const origRgba = await blobToExactRgba(sourceBlob, width, height);
  const dx = Math.floor(width / 2);
  const dy = Math.floor(height / 2);
  const originalRolledRgba = rollRgba(origRgba, width, height, dx, dy);
  const { binaryMaskRgba } = buildSeamCrossMask(width, height, coreHalfRatio, featherRatio);

  const [rolledPngBlob, binaryMaskPngBlob] = await Promise.all([
    rgbaToPngBlob(originalRolledRgba, width, height),
    rgbaToPngBlob(binaryMaskRgba, width, height),
  ]);

  return {
    width,
    height,
    dx,
    dy,
    originalRolledRgba,
    rolledPngBlob,
    binaryMaskPngBlob,
  };
}

/**
 * Composites Nano Banana 3's healed center cross onto the locked outer corners of the rolled tile,
 * then reverse-rolls by (-dx, -dy) back to the original tile framing.
 */
export async function finalizeHealedSeamBlob(
  bundle: RolledHealBundle,
  healedBlob: Blob,
  coreHalfRatio = 0.05,
  featherRatio = 0.03
): Promise<Blob> {
  const healedRgba = await blobToExactRgba(healedBlob, bundle.width, bundle.height);
  const composited = compositeHealedCrossRgba(
    bundle.originalRolledRgba,
    healedRgba,
    bundle.width,
    bundle.height,
    coreHalfRatio,
    featherRatio
  );
  const unrolled = rollRgba(composited, bundle.width, bundle.height, -bundle.dx, -bundle.dy);
  return rgbaToPngBlob(unrolled, bundle.width, bundle.height);
}
