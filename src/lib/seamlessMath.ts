import { loadImageFromBlob } from './hash';
import { normalizePbrRgba } from './pbrPromptBuilder';
import {
  analyzeAxisJoints,
  blendHealedBandLaplacianRgba,
  cropRgba,
  detectTextureStructure,
  makeSeamlessQuickRgba,
  resampleRgbaCubic,
  type QuickSeamlessResult,
  type SeamlessStructureMode,
} from './quickSeamless';
import type { PbrMapType } from '../types/material';

export type SeamHealAxisMode = 'cross' | 'horizontal' | 'vertical';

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
 * Fast O(W·H) 1D edge-clamped moving-average pass over a Float32Array plane.
 * Clamping (rather than wrap-around) preserves true illumination estimates all the way
 * to the borders so non-periodic sunlit/shaded ramps across opposing tile edges equalize cleanly.
 */
function clampedBoxBlurHorizontal(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(1, Math.min(radius, Math.floor((width - 1) / 2)));
  const win = 2 * r + 1;
  const inv = 1 / win;
  const lastX = width - 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const sx = k < 0 ? 0 : k > lastX ? lastX : k;
      sum += src[row + sx];
    }
    for (let x = 0; x < width; x++) {
      dst[row + x] = sum * inv;
      const addX = x + r + 1 > lastX ? lastX : x + r + 1;
      const subX = x - r < 0 ? 0 : x - r;
      sum += src[row + addX] - src[row + subX];
    }
  }
}

function clampedBoxBlurVertical(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(1, Math.min(radius, Math.floor((height - 1) / 2)));
  const win = 2 * r + 1;
  const inv = 1 / win;
  const lastY = height - 1;

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const sy = k < 0 ? 0 : k > lastY ? lastY : k;
      sum += src[sy * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum * inv;
      const addY = y + r + 1 > lastY ? lastY : y + r + 1;
      const subY = y - r < 0 ? 0 : y - r;
      sum += src[addY * width + x] - src[subY * width + x];
    }
  }
}

/**
 * Deterministic low-frequency luminance equalizer (inverse-lighting de-shade).
 *
 * Estimates the smooth illumination field via a 3-pass separable edge-clamped
 * Gaussian approximation (radius ≈ 14% of tile short edge) and divides it out multiplicatively
 * (`gain = clamp((meanL / lowL)^strength, 0.65, 1.55)`). Eliminates both interior light/shade
 * streaks and opposing-edge brightness steps so all four borders equalize to the same mean
 * luminance while preserving exact grain sharpness and hue.
 */
export function equalizeTileLightingRgba(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): void {
  const s = Math.max(0, Math.min(1, strength));
  const count = width * height;
  if (s <= 0.001 || width < 8 || height < 8 || count === 0) {
    dst.set(src);
    return;
  }

  const luma = new Float32Array(count);
  let sumL = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXL = 0;
  let sumYL = 0;
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const i = row + x;
      const p = i * 4;
      const l = 0.2126 * src[p] + 0.7152 * src[p + 1] + 0.0722 * src[p + 2];
      luma[i] = l;
      sumL += l;
      sumX += dx;
      sumY += dy;
      sumXX += dx * dx;
      sumYY += dy * dy;
      sumXL += dx * l;
      sumYL += dy * l;
    }
  }
  const meanL = Math.max(12, sumL / count);

  // Stage 1: Exact centered least-squares 2D linear illumination plane (removes directional
  // sun/window ramps with zero border bias, unlike pure blur near edges).
  const slopeX = sumXX > 1e-6 ? (sumXL - (sumX * sumL) / count) / sumXX : 0;
  const slopeY = sumYY > 1e-6 ? (sumYL - (sumY * sumL) / count) / sumYY : 0;

  const plane = new Float32Array(count);
  const residual = new Float32Array(count);
  const minPlane = meanL * 0.35;
  const maxPlane = meanL * 2.2;
  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const pl = Math.max(minPlane, Math.min(maxPlane, meanL + slopeX * (x - cx) + slopeY * dy));
      plane[i] = pl;
      residual[i] = (luma[i] / pl) * meanL;
    }
  }

  // Stage 2: 3-pass separable edge-clamped Gaussian on the detrended residual removes
  // interior sunlight streaks, shadow bands, and corner vignettes.
  const radius = Math.max(4, Math.round(Math.min(width, height) * 0.12));
  const bufA = new Float32Array(residual);
  const bufB = new Float32Array(count);
  for (let pass = 0; pass < 3; pass++) {
    clampedBoxBlurHorizontal(bufA, bufB, width, height, radius);
    clampedBoxBlurVertical(bufB, bufA, width, height, radius);
  }

  for (let i = 0; i < count; i++) {
    const smoothResidual = Math.max(14, bufA[i]);
    const estimatedIllum = (plane[i] * smoothResidual) / meanL;
    const rawGain = meanL / Math.max(14, estimatedIllum);
    const gain = Math.max(0.58, Math.min(1.72, Math.pow(rawGain, s)));
    const p = i * 4;
    const r = Math.round(src[p] * gain);
    const g = Math.round(src[p + 1] * gain);
    const b = Math.round(src[p + 2] * gain);
    dst[p] = r < 0 ? 0 : r > 255 ? 255 : r;
    dst[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    dst[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    dst[p + 3] = src[p + 3];
  }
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
  coreHalfRatio = 0.08,
  featherRatio = 0.005,
  axisMode: SeamHealAxisMode = 'cross'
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

  const useX = axisMode === 'cross' || axisMode === 'vertical';
  const useY = axisMode === 'cross' || axisMode === 'horizontal';

  const axisAlpha = (dist: number, core: number, feather: number): number => {
    if (dist <= core) return 1;
    if (dist >= core + feather) return 0;
    const t = (dist - core) / feather;
    return 0.5 * (1 + Math.cos(Math.PI * t));
  };

  for (let y = 0; y < height; y++) {
    const dy = Math.abs(y - cy);
    const ay = useY ? axisAlpha(dy, coreY, featherY) : 0;
    const inBandY = useY && dy <= totalY;

    for (let x = 0; x < width; x++) {
      const dx = Math.abs(x - cx);
      const ax = useX ? axisAlpha(dx, coreX, featherX) : 0;
      const alpha = Math.max(ax, ay);
      const inBand = inBandY || (useX && dx <= totalX);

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
  coreHalfRatio = 0.08,
  featherRatio = 0.005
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

  // Joint-aware check: if an outer edge lands cleanly on a periodic architectural groove
  // (e.g., whole-width wood planks or stacked ceramic tile grout), do not falsely penalize that axis.
  const xJoints = width >= 48 && height >= 48 ? analyzeAxisJoints(rgba, width, height, 'x', false) : null;
  const yJoints = width >= 48 && height >= 48 ? analyzeAxisJoints(rgba, width, height, 'y', false) : null;

  const effHRatio = xJoints?.outerSitsOnPeriodicGroove ? 1 : horizontalRatio;
  const effVRatio = yJoints?.outerSitsOnPeriodicGroove ? 1 : verticalRatio;
  const effHSeam = xJoints?.outerSitsOnPeriodicGroove ? 0 : seamH;
  const effVSeam = yJoints?.outerSitsOnPeriodicGroove ? 0 : seamV;
  const effHStrip = xJoints?.outerSitsOnPeriodicGroove ? 0 : hEdgeStripDelta;
  const effVStrip = yJoints?.outerSitsOnPeriodicGroove ? 0 : vEdgeStripDelta;
  const effHStripAnom = xJoints?.outerSitsOnPeriodicGroove ? 0 : hStripAnomalous;
  const effVStripAnom = yJoints?.outerSitsOnPeriodicGroove ? 0 : vStripAnomalous;

  const effMaxStripDelta = Math.max(effHStrip, effVStrip);
  const effMaxStripAnomaly = Math.max(effHStripAnom, effVStripAnom);
  const maxRatio = Math.max(effHRatio, effVRatio);
  const maxAbsoluteSeam = Math.max(effHSeam, effVSeam);

  let rating: SeamHealthRating = 'good';
  if (
    (maxRatio >= 1.9 && maxAbsoluteSeam >= 6.5) ||
    (effMaxStripDelta >= 12 && effMaxStripAnomaly >= 1.8)
  ) {
    rating = 'visible';
  } else if (
    (maxRatio >= 1.35 && maxAbsoluteSeam >= 4.0) ||
    (effMaxStripDelta >= 6.5 && effMaxStripAnomaly >= 1.45)
  ) {
    rating = 'minor';
  }

  return {
    horizontalRatio: Number(effHRatio.toFixed(2)),
    verticalRatio: Number(effVRatio.toFixed(2)),
    maxEdgeStripDelta: Number(effMaxStripDelta.toFixed(1)),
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
  axisMode: SeamHealAxisMode;
  originalRolledRgba: Uint8ClampedArray;
  rolledPngBlob: Blob;
  binaryMaskPngBlob: Blob;
}

/**
 * Prepares the toroidally rolled image and exact matching lossless binary PNG mask
 * for Nano Banana 3 hard-mask seam healing (`BASE_IMAGE` + `MASK`).
 *
 * - For vertical/horizontal plank structures with unmatched partial edge slivers, pre-snaps
 *   the cross-plank axis to whole planks and rolls ONLY along the grain axis (`1D` mask band)
 *   so AI never damages perpendicular plank grooves.
 * - Pre-equalizes opposing edge lighting ramps when detected so borders meet cleanly.
 */
export async function prepareRolledSeamHealInputs(
  sourceBlob: Blob,
  width: number,
  height: number,
  coreHalfRatio = 0.08,
  featherRatio = 0.005
): Promise<RolledHealBundle> {
  let rawRgba = await blobToExactRgba(sourceBlob, width, height);

  // Detect plank geometry so we can pre-snap unmatched slivers and avoid cross-cutting plank borders
  const structure = detectTextureStructure(rawRgba, width, height);
  let axisMode: SeamHealAxisMode = 'cross';

  if (structure.recommendedMode === 'planks-v') {
    const v = structure.vertical;
    if (!v.outerAlreadyWraps && v.joints.length >= 2) {
      const first = v.joints[0];
      const last = v.joints[v.joints.length - 1];
      const cropAmt = first + (width - 1 - last);
      if (cropAmt > 4 && cropAmt <= width * 0.3) {
        const cropped = cropRgba(rawRgba, width, first, 0, last, height);
        rawRgba = resampleRgbaCubic(cropped.data, cropped.width, cropped.height, width, height);
      }
    }
    axisMode = 'horizontal';
  } else if (structure.recommendedMode === 'planks-h') {
    const h = structure.horizontal;
    if (!h.outerAlreadyWraps && h.joints.length >= 2) {
      const first = h.joints[0];
      const last = h.joints[h.joints.length - 1];
      const cropAmt = first + (height - 1 - last);
      if (cropAmt > 4 && cropAmt <= height * 0.3) {
        const cropped = cropRgba(rawRgba, width, 0, first, width, last);
        rawRgba = resampleRgbaCubic(cropped.data, cropped.width, cropped.height, width, height);
      }
    }
    axisMode = 'vertical';
  }

  const diag = analyzeSeamContinuity(rawRgba, width, height);
  let preppedRgba = rawRgba;
  if (diag.maxEdgeStripDelta > 4 || diag.quadrantLumaSpread > 8) {
    preppedRgba = new Uint8ClampedArray(rawRgba.length);
    equalizeTileLightingRgba(rawRgba, preppedRgba, width, height, 0.72);
  }

  const dx = axisMode === 'horizontal' ? 0 : Math.floor(width / 2);
  const dy = axisMode === 'vertical' ? 0 : Math.floor(height / 2);
  const originalRolledRgba = rollRgba(preppedRgba, width, height, dx, dy);
  const { binaryMaskRgba } = buildSeamCrossMask(
    width,
    height,
    coreHalfRatio,
    featherRatio,
    axisMode
  );

  const [rolledPngBlob, binaryMaskPngBlob] = await Promise.all([
    rgbaToPngBlob(originalRolledRgba, width, height),
    rgbaToPngBlob(binaryMaskRgba, width, height),
  ]);

  return {
    width,
    height,
    dx,
    dy,
    axisMode,
    originalRolledRgba,
    rolledPngBlob,
    binaryMaskPngBlob,
  };
}

/**
 * Composites Nano Banana 3's healed seam band onto the locked outer quadrants of the rolled tile
 * using boundary color-bias alignment + Minimum-Error DP Cut + 2-Band Laplacian Blending
 * (eliminating twin cut lines at the mask boundary), then reverse-rolls back to original framing.
 */
export async function finalizeHealedSeamBlob(
  bundle: RolledHealBundle,
  healedBlob: Blob,
  coreHalfRatio = 0.08
): Promise<Blob> {
  const healedRgba = await blobToExactRgba(healedBlob, bundle.width, bundle.height);
  const composited = blendHealedBandLaplacianRgba(
    bundle.originalRolledRgba,
    healedRgba,
    bundle.width,
    bundle.height,
    bundle.axisMode,
    coreHalfRatio
  );
  const unrolled = rollRgba(composited, bundle.width, bundle.height, -bundle.dx, -bundle.dy);
  return rgbaToPngBlob(unrolled, bundle.width, bundle.height);
}

/**
 * Runs deterministic structure-aware Quick Seamless at full resolution on a texture Blob
 * and encodes a lossless PNG Blob ready to save as a new material version.
 */
export async function applyQuickSeamlessBlob(
  sourceBlob: Blob,
  width: number,
  height: number,
  mode: SeamlessStructureMode
): Promise<{ blob: Blob; result: QuickSeamlessResult }> {
  const rawRgba = await blobToExactRgba(sourceBlob, width, height);
  const result = makeSeamlessQuickRgba(rawRgba, width, height, mode);
  const blob = await rgbaToPngBlob(result.data, result.width, result.height);
  return { blob, result };
}

export interface AnchoredExpandInputs {
  width: number;
  height: number;
  innerWidth: number;
  innerHeight: number;
  basePngBlob: Blob;
  binaryMaskPngBlob: Blob;
}

/**
 * Pure binary outpainting mask builder for scale-anchored texture expansion:
 * - BLACK (0) locks the interior core of the centered downscaled reference tile
 *   (inset slightly by `insetPx` so Nano Banana 3 fuses the transition seam invisibly).
 * - WHITE (255) opens the surrounding expansion frame for seamless material synthesis.
 */
export function buildAnchoredExpandMaskRgba(
  width: number,
  height: number,
  innerWidth: number,
  innerHeight: number
): Uint8ClampedArray {
  const mask = new Uint8ClampedArray(width * height * 4);
  const ox = Math.floor((width - innerWidth) / 2);
  const oy = Math.floor((height - innerHeight) / 2);
  const inset = Math.max(4, Math.round(Math.min(innerWidth, innerHeight) * 0.04));

  const lockX0 = ox + inset;
  const lockY0 = oy + inset;
  const lockX1 = ox + innerWidth - inset;
  const lockY1 = oy + innerHeight - inset;

  for (let y = 0; y < height; y++) {
    const insideY = y >= lockY0 && y < lockY1;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const locked = insideY && x >= lockX0 && x < lockX1;
      const v = locked ? 0 : 255;
      const p = (row + x) * 4;
      mask[p] = v;
      mask[p + 1] = v;
      mask[p + 2] = v;
      mask[p + 3] = 255;
    }
  }
  return mask;
}

/**
 * Prepares scale-anchored `BASE_IMAGE` + lossless binary `MASK` PNGs for Nano Banana 3
 * texture expansion (`1.5×`, `2×`, or `3×` larger real-world surface coverage).
 */
export async function prepareAnchoredExpandInputs(
  sourceBlob: Blob,
  width: number,
  height: number,
  factor: 1.5 | 2 | 3
): Promise<AnchoredExpandInputs> {
  const img = await loadImageFromBlob(sourceBlob);
  const innerWidth = Math.max(64, Math.round(width / factor));
  const innerHeight = Math.max(64, Math.round(height / factor));

  // Measure mean RGB so the outer expansion area starts neutral instead of harsh black/white
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 32;
  sampleCanvas.height = 32;
  const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  let meanR = 160;
  let meanG = 160;
  let meanB = 160;
  if (sCtx) {
    sCtx.drawImage(img, 0, 0, 32, 32);
    const { data } = sCtx.getImageData(0, 0, 32, 32);
    let r = 0;
    let g = 0;
    let b = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    meanR = Math.round(r / n);
    meanG = Math.round(g / n);
    meanB = Math.round(b / n);
  }

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = width;
  baseCanvas.height = height;
  const bCtx = baseCanvas.getContext('2d');
  if (!bCtx) throw new Error('Canvas 2D context unavailable for texture expansion.');

  bCtx.fillStyle = `rgb(${meanR}, ${meanG}, ${meanB})`;
  bCtx.fillRect(0, 0, width, height);
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'high';
  const ox = Math.floor((width - innerWidth) / 2);
  const oy = Math.floor((height - innerHeight) / 2);
  bCtx.drawImage(img, ox, oy, innerWidth, innerHeight);

  const maskRgba = buildAnchoredExpandMaskRgba(width, height, innerWidth, innerHeight);

  const [basePngBlob, binaryMaskPngBlob] = await Promise.all([
    new Promise<Blob>((resolve, reject) =>
      baseCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode expand base canvas.'))),
        'image/png'
      )
    ),
    rgbaToPngBlob(maskRgba, width, height),
  ]);

  return {
    width,
    height,
    innerWidth,
    innerHeight,
    basePngBlob,
    binaryMaskPngBlob,
  };
}
