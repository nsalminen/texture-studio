/**
 * Converts a single 8-bit grayscale Height / Displacement sample into a crevice-only
 * ambient occlusion value.
 *
 * - Neutral and raised areas (`h >= 128`) stay pure white (`255`) so flat surfaces
 *   and elevated grain/planks are never artificially darkened.
 * - Recessed seams, grout lines, and pores (`h < 128`) taper smoothly into `[153, 255)`
 *   (`0.60..1.00`), adding natural micro-shadowing without crushing dark wood or stone.
 */
export function heightByteToCreviceAoByte(h: number): number {
  const clamped = Math.max(0, Math.min(255, h));
  if (clamped >= 128) return 255;
  return Math.round(153 + (clamped / 128) * 102);
}

/**
 * Generates an offscreen grayscale crevice-only AO canvas from a decoded Height map canvas.
 * Used strictly as a fallback in the 3D preview when a material has no dedicated AO map.
 */
export function buildCreviceAoCanvas(heightCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const width = Math.max(1, heightCanvas.width);
  const height = Math.max(1, heightCanvas.height);

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;

  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const outCtx = out.getContext('2d');
  if (!srcCtx || !outCtx) {
    return out;
  }

  const src = srcCtx.getImageData(0, 0, width, height);
  const dst = outCtx.createImageData(width, height);
  const s = src.data;
  const d = dst.data;

  for (let i = 0; i < s.length; i += 4) {
    const ao = heightByteToCreviceAoByte(s[i]);
    d[i] = ao;
    d[i + 1] = ao;
    d[i + 2] = ao;
    d[i + 3] = 255;
  }

  outCtx.putImageData(dst, 0, 0);
  return out;
}
