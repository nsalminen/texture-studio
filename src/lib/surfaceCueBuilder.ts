import { loadImageFromBlob } from './hash';
import type { SamplePoint } from '../types/material';

export interface DualSurfaceCues {
  annotatedBase64: string;
  annotatedMimeType: string;
  cropBase64: string;
  cropMimeType: string;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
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

/**
 * Samples a 5×5 neighborhood average around normalized (x, y) to give a clean,
 * noise-resistant preview swatch hex right when the designer clicks a surface.
 */
export function samplePixelHexFromImage(
  img: HTMLImageElement,
  xNorm: number,
  yNorm: number
): string {
  const size = 5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#D6D3CD';

  const cx = clamp01(xNorm) * img.naturalWidth;
  const cy = clamp01(yNorm) * img.naturalHeight;
  const half = Math.floor(size / 2);

  ctx.drawImage(
    img,
    Math.max(0, Math.min(img.naturalWidth - size, Math.round(cx - half))),
    Math.max(0, Math.min(img.naturalHeight - size, Math.round(cy - half))),
    Math.min(size, img.naturalWidth),
    Math.min(size, img.naturalHeight),
    0,
    0,
    size,
    size
  );

  const data = ctx.getImageData(0, 0, size, size).data;
  let r = 0;
  let g = 0;
  let b = 0;
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return rgbToHex(r / count, g / count, b / count);
}

function canvasToBase64(canvas: HTMLCanvasElement, mimeType = 'image/jpeg', quality = 0.92): string {
  const dataUrl = canvas.toDataURL(mimeType, quality);
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Prepares two complementary visual cues for Nano Banana:
 * 1) Annotated full reference image with an unmistakable reticle / region frame on the target surface.
 * 2) Unobstructed close-up crop around the clicked point so fine grain, weave & color are unoccluded.
 */
export async function buildDualSurfaceCues(
  sourceBlob: Blob,
  samplePoint: SamplePoint
): Promise<DualSurfaceCues> {
  const img = await loadImageFromBlob(sourceBlob);
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;

  // --- Cue 1: Annotated Reference Image (max 1536px long edge) ---
  const maxLongEdge = 1536;
  const scale = Math.min(1, maxLongEdge / Math.max(naturalW, naturalH, 1));
  const annW = Math.max(1, Math.round(naturalW * scale));
  const annH = Math.max(1, Math.round(naturalH * scale));

  const annCanvas = document.createElement('canvas');
  annCanvas.width = annW;
  annCanvas.height = annH;
  const annCtx = annCanvas.getContext('2d');
  if (!annCtx) throw new Error('Canvas 2D context unavailable.');

  annCtx.imageSmoothingEnabled = true;
  annCtx.imageSmoothingQuality = 'high';
  annCtx.drawImage(img, 0, 0, annW, annH);

  const px = clamp01(samplePoint.x) * annW;
  const py = clamp01(samplePoint.y) * annH;
  const strokeBase = Math.max(2, Math.round(Math.min(annW, annH) * 0.0045));

  if (samplePoint.region && samplePoint.region.width > 0.01 && samplePoint.region.height > 0.01) {
    const rx = clamp01(samplePoint.region.x) * annW;
    const ry = clamp01(samplePoint.region.y) * annH;
    const rw = clamp01(samplePoint.region.width) * annW;
    const rh = clamp01(samplePoint.region.height) * annH;

    annCtx.lineWidth = strokeBase + 3;
    annCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    annCtx.strokeRect(rx, ry, rw, rh);

    annCtx.lineWidth = strokeBase;
    annCtx.strokeStyle = '#E11D48';
    annCtx.strokeRect(rx, ry, rw, rh);
  }

  // Draw crisp architectural target reticle (leaves center open so pixels remain visible)
  const radius = Math.max(18, Math.round(Math.min(annW, annH) * 0.032));
  const tickLen = Math.round(radius * 0.55);

  annCtx.lineCap = 'round';
  // White outer halo
  annCtx.beginPath();
  annCtx.arc(px, py, radius, 0, Math.PI * 2);
  annCtx.lineWidth = strokeBase + 3;
  annCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  annCtx.stroke();

  // Vermilion reticle ring
  annCtx.beginPath();
  annCtx.arc(px, py, radius, 0, Math.PI * 2);
  annCtx.lineWidth = strokeBase;
  annCtx.strokeStyle = '#E11D48';
  annCtx.stroke();

  // Crosshair ticks outside the ring
  const ticks: Array<[number, number, number, number]> = [
    [px, py - radius - tickLen, px, py - radius + 2],
    [px, py + radius - 2, px, py + radius + tickLen],
    [px - radius - tickLen, py, px - radius + 2, py],
    [px + radius - 2, py, px + radius + tickLen, py],
  ];
  for (const [x1, y1, x2, y2] of ticks) {
    annCtx.beginPath();
    annCtx.moveTo(x1, y1);
    annCtx.lineTo(x2, y2);
    annCtx.lineWidth = strokeBase + 2;
    annCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    annCtx.stroke();

    annCtx.beginPath();
    annCtx.moveTo(x1, y1);
    annCtx.lineTo(x2, y2);
    annCtx.lineWidth = strokeBase;
    annCtx.strokeStyle = '#E11D48';
    annCtx.stroke();
  }

  // --- Cue 2: Clean Unobstructed Close-Up Crop (512×512) ---
  const cropOutSize = 512;
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropOutSize;
  cropCanvas.height = cropOutSize;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) throw new Error('Canvas 2D context unavailable.');

  let srcX: number;
  let srcY: number;
  let srcW: number;
  let srcH: number;

  if (samplePoint.region && samplePoint.region.width > 0.015 && samplePoint.region.height > 0.015) {
    const padX = samplePoint.region.width * 0.12;
    const padY = samplePoint.region.height * 0.12;
    srcX = clamp01(samplePoint.region.x - padX) * naturalW;
    srcY = clamp01(samplePoint.region.y - padY) * naturalH;
    srcW = Math.min(naturalW - srcX, (samplePoint.region.width + padX * 2) * naturalW);
    srcH = Math.min(naturalH - srcY, (samplePoint.region.height + padY * 2) * naturalH);
  } else {
    const cropSpan = Math.max(96, Math.round(Math.min(naturalW, naturalH) * 0.24));
    const halfSpan = cropSpan / 2;
    srcX = Math.max(0, Math.min(naturalW - cropSpan, clamp01(samplePoint.x) * naturalW - halfSpan));
    srcY = Math.max(0, Math.min(naturalH - cropSpan, clamp01(samplePoint.y) * naturalH - halfSpan));
    srcW = Math.min(cropSpan, naturalW - srcX);
    srcH = Math.min(cropSpan, naturalH - srcY);
  }

  cropCtx.imageSmoothingEnabled = true;
  cropCtx.imageSmoothingQuality = 'high';
  cropCtx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, cropOutSize, cropOutSize);

  return {
    annotatedBase64: canvasToBase64(annCanvas, 'image/jpeg', 0.92),
    annotatedMimeType: 'image/jpeg',
    cropBase64: canvasToBase64(cropCanvas, 'image/jpeg', 0.94),
    cropMimeType: 'image/jpeg',
  };
}
