import { loadImageFromBlob } from './hash';
import {
  normalizeTextureRotation,
  type PhysicalScale,
  type TextureRotation,
} from '../types/material';

/**
 * Lossless clockwise quarter-turn rotation on an RGBA pixel buffer.
 *
 * When `isNormalMap` is true, also rotates each pixel's OpenGL tangent-space
 * `(nx, ny)` vector (+X right, +Y up) so 3D, Enscape, and V-Ray relief lighting
 * matches the rotated surface orientation accurately:
 * -  90° CW: (nx', ny') = (+ny, -nx) => (R', G') = (G, 255 - R)
 * - 180°   : (nx', ny') = (-nx, -ny) => (R', G') = (255 - R, 255 - G)
 * - 270° CW: (nx', ny') = (-ny, +nx) => (R', G') = (255 - G, R)
 */
export function rotateRgbaQuarterTurn(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  rotation: TextureRotation,
  isNormalMap = false
): { data: Uint8ClampedArray; width: number; height: number } {
  const rot = normalizeTextureRotation(rotation);
  if (rot === 0) {
    return { data: new Uint8ClampedArray(src), width, height };
  }

  const outW = rot === 90 || rot === 270 ? height : width;
  const outH = rot === 90 || rot === 270 ? width : height;
  const dst = new Uint8ClampedArray(src.length);

  for (let sy = 0; sy < height; sy++) {
    for (let sx = 0; sx < width; sx++) {
      let dx: number;
      let dy: number;
      if (rot === 90) {
        dx = height - 1 - sy;
        dy = sx;
      } else if (rot === 180) {
        dx = width - 1 - sx;
        dy = height - 1 - sy;
      } else {
        // 270° CW (90° CCW)
        dx = sy;
        dy = width - 1 - sx;
      }

      const sp = (sy * width + sx) * 4;
      const dp = (dy * outW + dx) * 4;

      const r = src[sp];
      const g = src[sp + 1];
      const b = src[sp + 2];
      const a = src[sp + 3];

      if (isNormalMap) {
        if (rot === 90) {
          dst[dp] = g;
          dst[dp + 1] = 255 - r;
          dst[dp + 2] = b;
        } else if (rot === 180) {
          dst[dp] = 255 - r;
          dst[dp + 1] = 255 - g;
          dst[dp + 2] = b;
        } else {
          dst[dp] = 255 - g;
          dst[dp + 1] = r;
          dst[dp + 2] = b;
        }
        dst[dp + 3] = a;
      } else {
        dst[dp] = r;
        dst[dp + 1] = g;
        dst[dp + 2] = b;
        dst[dp + 3] = a;
      }
    }
  }

  return { data: dst, width: outW, height: outH };
}

/**
 * Rotates an HTMLCanvasElement by a lossless 90° increment (rotating OpenGL normal vectors
 * accurately when `isNormalMap` is true).
 */
export function rotateCanvasQuarterTurn(
  sourceCanvas: HTMLCanvasElement,
  rotation?: TextureRotation,
  isNormalMap = false
): HTMLCanvasElement {
  const rot = normalizeTextureRotation(rotation);
  if (rot === 0) return sourceCanvas;

  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return sourceCanvas;

  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;
  const rotated = rotateRgbaQuarterTurn(srcData, srcW, srcH, rot, isNormalMap);

  const out = document.createElement('canvas');
  out.width = rotated.width;
  out.height = rotated.height;
  const outCtx = out.getContext('2d');
  if (!outCtx) return sourceCanvas;

  const imgData = outCtx.createImageData(rotated.width, rotated.height);
  imgData.data.set(rotated.data);
  outCtx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Rotates a full-resolution PBR companion Blob losslessly for export.
 * Returns the original blob unchanged when `rotation` is 0 or running in headless Node tests.
 */
export async function rotateBlobQuarterTurn(
  blob: Blob,
  rotation?: TextureRotation,
  isNormalMap = false
): Promise<Blob> {
  const rot = normalizeTextureRotation(rotation);
  if (
    rot === 0 ||
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  ) {
    return blob;
  }

  const img = await loadImageFromBlob(blob);
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return blob;
  ctx.drawImage(img, 0, 0);

  const rotatedCanvas = rotateCanvasQuarterTurn(srcCanvas, rot, isNormalMap);
  const mime =
    blob.type === 'image/jpeg' || blob.type === 'image/webp' ? blob.type : 'image/png';
  const quality = mime === 'image/jpeg' ? 0.95 : undefined;
  const encoded = await new Promise<Blob | null>((resolve) =>
    rotatedCanvas.toBlob(resolve, mime, quality)
  );
  return encoded ?? blob;
}

/** Swaps physical `widthCm` and `heightCm` when rotated 90° or 270°. */
export function rotatePhysicalScale(
  scale: PhysicalScale,
  rotation?: TextureRotation
): PhysicalScale {
  const rot = normalizeTextureRotation(rotation);
  if (rot === 90 || rot === 270) {
    return { widthCm: scale.heightCm, heightCm: scale.widthCm };
  }
  return scale;
}
