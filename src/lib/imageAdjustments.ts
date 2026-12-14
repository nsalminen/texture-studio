import { loadImageFromBlob } from './hash';
import { rotateRgbaQuarterTurn } from './pbrTransform';
import { equalizeTileLightingRgba } from './seamlessMath';
import {
  areAdjustmentsDefault,
  normalizeTextureRotation,
  type ImageAdjustments,
} from '../types/material';

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

/** Lightweight CSS filter approximation for fast thumbnail cards & version timeline icons. */
export function adjustmentsToPreviewCssFilter(adj: ImageAdjustments): string | undefined {
  if (
    adj.hue === 0 &&
    adj.saturation === 0 &&
    adj.brightness === 0 &&
    adj.contrast === 0 &&
    adj.warmth === 0 &&
    adj.exposure === 0
  ) {
    return undefined;
  }
  const brightness = Math.max(0.2, 1 + adj.brightness / 100 + adj.exposure / 120);
  const contrast = Math.max(0.2, 1 + adj.contrast / 100);
  const saturate = Math.max(0, 1 + adj.saturation / 100);
  const sepia = adj.warmth > 0 ? (adj.warmth / 100) * 0.45 : 0;
  const hue = adj.hue + (adj.warmth < 0 ? adj.warmth * 0.35 : 0);
  return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hue.toFixed(1)}deg)`;
}

/** Optional CSS rotation transform for thumbnail cards so rotated materials display upright. */
export function adjustmentsToPreviewRotationTransform(adj: ImageAdjustments): string | undefined {
  const rot = normalizeTextureRotation(adj.rotation);
  return rot === 0 ? undefined : `rotate(${rot}deg)`;
}

/**
 * Exact luminance-preserving 3×3 RGB hue rotation matrix (W3C SVG feColorMatrix spec).
 * Neutral grays (R === G === B) remain strictly unchanged at any angle.
 */
function buildHueMatrix(degrees: number): [
  number, number, number,
  number, number, number,
  number, number, number,
] {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return [
    0.213 + cos * 0.787 - sin * 0.213,
    0.715 - cos * 0.715 - sin * 0.715,
    0.072 - cos * 0.072 + sin * 0.928,

    0.213 - cos * 0.213 + sin * 0.143,
    0.715 + cos * 0.285 + sin * 0.140,
    0.072 - cos * 0.072 - sin * 0.283,

    0.213 - cos * 0.213 - sin * 0.787,
    0.715 - cos * 0.715 + sin * 0.715,
    0.072 + cos * 0.928 + sin * 0.072,
  ];
}

/**
 * Deterministic pixel-level adjustment processor ensuring identical output across
 * 2D Swatch, Tile Check, Three.js 3D Preview, and exported PNG / JPG / Material Pack (.zip) files.
 */
export function applyAdjustmentsToRgba(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  adj: ImageAdjustments
): void {
  if (areAdjustmentsDefault(adj)) {
    dst.set(src);
    return;
  }

  const exposureGain = Math.pow(2, adj.exposure / 50);
  const brightnessOffset = adj.brightness * 1.8;
  const contrastFactor = adj.contrast >= 0
    ? 1 + adj.contrast / 35
    : Math.max(0.15, 1 + adj.contrast / 65);
  const satFactor = Math.max(0, 1 + adj.saturation / 100);
  const warmR = adj.warmth * 0.58;
  const warmG = adj.warmth * 0.12;
  const warmB = -adj.warmth * 0.62;

  const hasHue = adj.hue !== 0;
  const hm = hasHue ? buildHueMatrix(adj.hue) : null;

  for (let i = 0; i < src.length; i += 4) {
    let r = src[i];
    let g = src[i + 1];
    let b = src[i + 2];

    // 1. Exposure + Brightness
    if (adj.exposure !== 0) {
      r *= exposureGain;
      g *= exposureGain;
      b *= exposureGain;
    }
    if (adj.brightness !== 0) {
      r += brightnessOffset;
      g += brightnessOffset;
      b += brightnessOffset;
    }

    // 2. Contrast around neutral mid-gray (128)
    if (adj.contrast !== 0) {
      r = (r - 128) * contrastFactor + 128;
      g = (g - 128) * contrastFactor + 128;
      b = (b - 128) * contrastFactor + 128;
    }

    // 3. Color Temperature / Warmth
    if (adj.warmth !== 0) {
      r += warmR;
      g += warmG;
      b += warmB;
    }

    // 4. Perceptual Saturation
    if (adj.saturation !== 0) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * satFactor;
      g = luma + (g - luma) * satFactor;
      b = luma + (b - luma) * satFactor;
    }

    // 5. Luminance-preserving Hue Rotation
    if (hm) {
      const nr = r * hm[0] + g * hm[1] + b * hm[2];
      const ng = r * hm[3] + g * hm[4] + b * hm[5];
      const nb = r * hm[6] + g * hm[7] + b * hm[8];
      r = nr;
      g = ng;
      b = nb;
    }

    dst[i] = clampByte(Math.round(r));
    dst[i + 1] = clampByte(Math.round(g));
    dst[i + 2] = clampByte(Math.round(b));
    dst[i + 3] = src[i + 3];
  }
}

export interface CachedSourceRaster {
  width: number;
  height: number;
  sourceData: Uint8ClampedArray;
}

/**
 * Decodes a texture Blob once into a reusable preview raster (capped at `maxEdge`)
 * so slider interactions run smoothly at 60fps.
 */
export async function decodeBlobToRaster(
  blob: Blob,
  maxEdge = 768
): Promise<CachedSourceRaster> {
  const img = await loadImageFromBlob(blob);
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  return {
    width,
    height,
    sourceData: new Uint8ClampedArray(imageData.data),
  };
}

/**
 * Writes an adjusted raster onto an existing (or new) canvas element, applying
 * optional toroidal lighting equalization (`evenLighting`), tone/color sliders,
 * and lossless quarter-turn rotation (`rotation`).
 */
export function renderRasterToCanvas(
  raster: CachedSourceRaster,
  adj: ImageAdjustments,
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement('canvas');
  const evenStrength = Math.max(0, Math.min(1, (adj.evenLighting ?? 0) / 100));
  const rotation = normalizeTextureRotation(adj.rotation);

  let working = new Uint8ClampedArray(raster.sourceData.length);
  if (evenStrength > 0.001) {
    equalizeTileLightingRgba(raster.sourceData, working, raster.width, raster.height, evenStrength);
  } else {
    working.set(raster.sourceData);
  }

  const toned = new Uint8ClampedArray(working.length);
  applyAdjustmentsToRgba(working, toned, adj);

  const rotated =
    rotation !== 0
      ? rotateRgbaQuarterTurn(toned, raster.width, raster.height, rotation, false)
      : { data: toned, width: raster.width, height: raster.height };

  if (canvas.width !== rotated.width) canvas.width = rotated.width;
  if (canvas.height !== rotated.height) canvas.height = rotated.height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  const out = ctx.createImageData(rotated.width, rotated.height);
  out.data.set(rotated.data);
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/**
 * Bakes non-destructive adjustments (including toroidal `evenLighting` and `rotation`)
 * at FULL original resolution into an export Blob.
 */
export async function bakeAdjustedBlob(
  sourceBlob: Blob,
  adj: ImageAdjustments,
  format: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.95
): Promise<Blob> {
  if (areAdjustmentsDefault(adj) && sourceBlob.type === format) {
    return sourceBlob;
  }

  const img = await loadImageFromBlob(sourceBlob);
  const width = img.naturalWidth;
  const height = img.naturalHeight;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Canvas 2D context unavailable for baking export.');

  srcCtx.drawImage(img, 0, 0, width, height);

  let outCanvas = srcCanvas;
  if (!areAdjustmentsDefault(adj)) {
    const imgData = srcCtx.getImageData(0, 0, width, height);
    const evenStrength = Math.max(0, Math.min(1, (adj.evenLighting ?? 0) / 100));
    const working = new Uint8ClampedArray(imgData.data.length);
    if (evenStrength > 0.001) {
      equalizeTileLightingRgba(imgData.data, working, width, height, evenStrength);
    } else {
      working.set(imgData.data);
    }

    const toned = new Uint8ClampedArray(working.length);
    applyAdjustmentsToRgba(working, toned, adj);

    const rotation = normalizeTextureRotation(adj.rotation);
    const rotated =
      rotation !== 0
        ? rotateRgbaQuarterTurn(toned, width, height, rotation, false)
        : { data: toned, width, height };

    outCanvas = document.createElement('canvas');
    outCanvas.width = rotated.width;
    outCanvas.height = rotated.height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas 2D context unavailable for rotated export.');
    const outImg = outCtx.createImageData(rotated.width, rotated.height);
    outImg.data.set(rotated.data);
    outCtx.putImageData(outImg, 0, 0);
  }

  const encoded = await new Promise<Blob | null>((resolve) =>
    outCanvas.toBlob(resolve, format, format === 'image/jpeg' ? quality : undefined)
  );
  if (!encoded) throw new Error('Failed to encode adjusted texture.');
  return encoded;
}
