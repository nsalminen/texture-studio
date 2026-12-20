import { equalizeTileLightingRgba } from './seamlessMath';

export type SeamlessStructureMode = 'planks-v' | 'planks-h' | 'tile-grid' | 'organic';

export interface AxisJointAnalysis {
  joints: number[];
  medianStep: number;
  meanSpacing: number;
  spacingCv: number;
  /** True when >=2 sharp periodic architectural grooves exist along this axis. */
  hasRegularGrooves: boolean;
  /** True when the outer borders already land cleanly on a groove or wrap smoothly as matching halves. */
  outerAlreadyWraps: boolean;
  /** True when the outer border (`0` vs `len-1`) sits directly on a periodic plank/tile groove. */
  outerSitsOnPeriodicGroove: boolean;
  /** Mean gradient across the detected interior grooves (useful for joint-aware diagnostics). */
  meanGrooveStep: number;
}

export interface StructureDetectionResult {
  recommendedMode: SeamlessStructureMode;
  vertical: AxisJointAnalysis;
  horizontal: AxisJointAnalysis;
}

export interface QuickSeamlessResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  usedMode: SeamlessStructureMode;
  usedFallbackToOrganic: boolean;
  croppedX: boolean;
  croppedY: boolean;
}

function clampByte(v: number): number {
  const n = Math.round(v);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function computeLumaPlane(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const count = width * height;
  const luma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    luma[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  }
  return luma;
}

function medianOf(values: Float32Array): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function meanRgbRegion(
  rgba: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 32));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 32));
  for (let y = y0; y < y1; y += stepY) {
    const row = y * width;
    for (let x = x0; x < x1; x += stepX) {
      const p = (row + x) * 4;
      r += rgba[p];
      g += rgba[p + 1];
      b += rgba[p + 2];
      n++;
    }
  }
  return n > 0 ? [r / n, g / n, b / n] : [0, 0, 0];
}

function perceptualRgbDist(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt(
    0.299 * (a[0] - b[0]) ** 2 + 0.587 * (a[1] - b[1]) ** 2 + 0.114 * (a[2] - b[2]) ** 2
  );
}

/**
 * Analyzes an RGBA image along either X (vertical grooves like vertical wood planks)
 * or Y (horizontal grooves like horizontal planks/tiles) for regular architectural joints.
 *
 * Uses local groove sharpness relative to surrounding texture median so woven plaid,
 * brushed metal, and natural wood fibers do not produce false joint detections.
 */
export function analyzeAxisJoints(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'x' | 'y',
  relaxed = false
): AxisJointAnalysis {
  const length = axis === 'x' ? width : height;
  const perp = axis === 'x' ? height : width;
  if (length < 48 || perp < 16) {
    return {
      joints: [],
      medianStep: 0,
      meanSpacing: 0,
      spacingCv: 99,
      hasRegularGrooves: false,
      outerAlreadyWraps: false,
      outerSitsOnPeriodicGroove: false,
      meanGrooveStep: 0,
    };
  }

  const luma = computeLumaPlane(rgba, width, height);
  const gradLen = length - 1;
  const grad = new Float32Array(gradLen);
  const perpStep = Math.max(1, Math.floor(perp / 128));

  if (axis === 'x') {
    for (let x = 0; x < gradLen; x++) {
      let sum = 0;
      let count = 0;
      for (let y = 0; y < height; y += perpStep) {
        const idx = y * width + x;
        sum += Math.abs(luma[idx + 1] - luma[idx]);
        count++;
      }
      grad[x] = count > 0 ? sum / count : 0;
    }
  } else {
    for (let y = 0; y < gradLen; y++) {
      let sum = 0;
      let count = 0;
      const r0 = y * width;
      const r1 = (y + 1) * width;
      for (let x = 0; x < width; x += perpStep) {
        sum += Math.abs(luma[r1 + x] - luma[r0 + x]);
        count++;
      }
      grad[y] = count > 0 ? sum / count : 0;
    }
  }

  const med = medianOf(grad);
  const minDist = Math.max(16, Math.floor(length / 22));
  const surroundOffset = Math.max(4, Math.min(8, Math.floor(length / 128)));
  const minRatio = relaxed ? 1.65 : 2.3;
  const minAbsDelta = relaxed ? 3.0 : 5.5;
  const minSharpness = relaxed ? 1.4 : 1.75;
  const threshold = Math.max(med * minRatio, med + minAbsDelta);

  const peaks: number[] = [];
  for (let i = 4; i < gradLen - 4; i++) {
    const val = grad[i];
    if (val < threshold) continue;
    const winStart = Math.max(0, i - minDist);
    const winEnd = Math.min(gradLen - 1, i + minDist);
    let isMax = true;
    for (let k = winStart; k <= winEnd; k++) {
      if (grad[k] > val || (grad[k] === val && k < i)) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;

    const leftRef = grad[Math.max(0, i - surroundOffset)];
    const rightRef = grad[Math.min(gradLen - 1, i + surroundOffset)];
    const surround = 0.5 * (leftRef + rightRef);
    const sharpness = val / Math.max(1, surround);
    if (sharpness >= minSharpness) {
      peaks.push(i);
    }
  }

  if (peaks.length < 2) {
    return {
      joints: peaks,
      medianStep: med,
      meanSpacing: 0,
      spacingCv: 99,
      hasRegularGrooves: false,
      outerAlreadyWraps: false,
      outerSitsOnPeriodicGroove: false,
      meanGrooveStep: 0,
    };
  }

  const spacings: number[] = [];
  for (let i = 0; i < peaks.length - 1; i++) {
    spacings.push(peaks[i + 1] - peaks[i]);
  }
  const meanSpacing = spacings.reduce((a, b) => a + b, 0) / spacings.length;
  let variance = 0;
  for (const sp of spacings) {
    variance += (sp - meanSpacing) ** 2;
  }
  const std = Math.sqrt(variance / spacings.length);
  const spacingCv = meanSpacing > 0 ? std / meanSpacing : 99;

  const meanGrooveStep =
    peaks.reduce((sum, idx) => sum + grad[idx], 0) / Math.max(1, peaks.length);

  const validSpacingRange = meanSpacing >= length * 0.045 && meanSpacing <= length * 0.55;
  const maxCv = relaxed ? 0.22 : 0.16;
  const hasRegularGrooves = validSpacingRange && spacingCv <= maxCv;

  // Measure outer edge wrap continuity + whether outer edges already sit on a periodic groove
  const firstPeak = peaks[0];
  const lastPeak = peaks[peaks.length - 1];
  const leftMargin = firstPeak;
  const rightMargin = length - 1 - lastPeak;

  let edgeStep = 0;
  let edgeCount = 0;
  if (axis === 'x') {
    for (let y = 0; y < height; y += perpStep) {
      edgeStep += Math.abs(luma[y * width] - luma[y * width + (width - 1)]);
      edgeCount++;
    }
  } else {
    const lastRow = (height - 1) * width;
    for (let x = 0; x < width; x += perpStep) {
      edgeStep += Math.abs(luma[x] - luma[lastRow + x]);
      edgeCount++;
    }
  }
  const meanEdgeStep = edgeCount > 0 ? edgeStep / edgeCount : 0;

  const strip = Math.max(4, Math.min(16, Math.floor(Math.min(width, height) * 0.04)));
  const stripA =
    axis === 'x'
      ? meanRgbRegion(rgba, width, 0, 0, strip, height)
      : meanRgbRegion(rgba, width, 0, 0, width, strip);
  const stripB =
    axis === 'x'
      ? meanRgbRegion(rgba, width, width - strip, 0, width, height)
      : meanRgbRegion(rgba, width, 0, height - strip, width, height);
  const edgeStripDelta = perceptualRgbDist(stripA, stripB);

  const leftRatio = meanSpacing > 0 ? leftMargin / meanSpacing : 0;
  const rightRatio = meanSpacing > 0 ? rightMargin / meanSpacing : 0;
  const combinedRatio = meanSpacing > 0 ? (leftMargin + rightMargin) / meanSpacing : 0;

  // Outer border sits directly on a periodic groove when both margins equal ~1 full plank/tile
  // (or ~0px right at border) and the edge step is consistent with interior plank grooves.
  const marginsMatchWholeUnit =
    (leftRatio >= 0.8 && leftRatio <= 1.2 && rightRatio >= 0.8 && rightRatio <= 1.2) ||
    (leftMargin <= 5 && rightMargin <= 5);
  const outerSitsOnPeriodicGroove =
    hasRegularGrooves &&
    marginsMatchWholeUnit &&
    meanEdgeStep >= meanGrooveStep * 0.35 &&
    meanEdgeStep <= meanGrooveStep * 2.2;

  // Already wraps cleanly if outer border is already on a groove OR opposing half-planks sum to ~1
  // full plank with smooth seam continuity and matching brightness/color.
  const halfPlanksWrapCleanly =
    hasRegularGrooves &&
    combinedRatio >= 0.82 &&
    combinedRatio <= 1.18 &&
    meanEdgeStep <= Math.max(med * 1.65, med + 3.5) &&
    edgeStripDelta <= 8.0;

  const outerAlreadyWraps = outerSitsOnPeriodicGroove || halfPlanksWrapCleanly;

  return {
    joints: peaks,
    medianStep: med,
    meanSpacing,
    spacingCv,
    hasRegularGrooves,
    outerAlreadyWraps,
    outerSitsOnPeriodicGroove,
    meanGrooveStep,
  };
}

/**
 * Recommends the best structural seamless strategy (`planks-v`, `planks-h`, `tile-grid`, or `organic`)
 * in <5ms so the designer sees the auto-detected choice pre-selected in Tile Check.
 */
export function detectTextureStructure(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): StructureDetectionResult {
  const vertical = analyzeAxisJoints(rgba, width, height, 'x', false);
  const horizontal = analyzeAxisJoints(rgba, width, height, 'y', false);

  let recommendedMode: SeamlessStructureMode = 'organic';
  if (vertical.hasRegularGrooves && horizontal.hasRegularGrooves) {
    recommendedMode = 'tile-grid';
  } else if (vertical.hasRegularGrooves) {
    recommendedMode = 'planks-v';
  } else if (horizontal.hasRegularGrooves) {
    recommendedMode = 'planks-h';
  }

  return {
    recommendedMode,
    vertical,
    horizontal,
  };
}

/** Transposes an RGBA image from (width × height) to (height × width). */
function transposeRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number
): { data: Uint8ClampedArray; width: number; height: number } {
  const dst = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    for (let x = 0; x < width; x++) {
      const s = (srcRow + x) * 4;
      const d = (x * height + y) * 4;
      dst[d] = src[s];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s + 2];
      dst[d + 3] = src[s + 3];
    }
  }
  return { data: dst, width: height, height: width };
}

/** Crops an RGBA buffer to `[x0..x1) × [y0..y1)`. */
export function cropRgba(
  src: Uint8ClampedArray,
  srcW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { data: Uint8ClampedArray; width: number; height: number } {
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const dst = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcStart = ((y0 + y) * srcW + x0) * 4;
    dst.set(src.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }
  return { data: dst, width: w, height: h };
}

function catmullRomWeight(t: number): number {
  const at = Math.abs(t);
  if (at >= 2) return 0;
  if (at < 1) return 1.5 * at * at * at - 2.5 * at * at + 1;
  return -0.5 * at * at * at + 2.5 * at * at - 4 * at + 2;
}

/**
 * Separable Catmull-Rom bicubic RGBA resampler (pure typed arrays, works identically
 * in browser and Node tests while keeping wood pores and joints razor-sharp).
 */
export function resampleRgbaCubic(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8ClampedArray(src);
  }

  // Pass 1: Horizontal srcW -> dstW (keep srcH)
  const mid = new Float32Array(dstW * srcH * 4);
  const scaleX = srcW / dstW;
  const xIdx = new Int32Array(dstW * 4);
  const xWt = new Float32Array(dstW * 4);

  for (let x = 0; x < dstW; x++) {
    const sx = (x + 0.5) * scaleX - 0.5;
    const base = Math.floor(sx);
    const f = sx - base;
    let wSum = 0;
    for (let k = -1; k <= 2; k++) {
      const clamped = Math.max(0, Math.min(srcW - 1, base + k));
      const wt = catmullRomWeight(f - k);
      const o = x * 4 + (k + 1);
      xIdx[o] = clamped;
      xWt[o] = wt;
      wSum += wt;
    }
    const inv = wSum !== 0 ? 1 / wSum : 1;
    for (let k = 0; k < 4; k++) xWt[x * 4 + k] *= inv;
  }

  for (let y = 0; y < srcH; y++) {
    const sRow = y * srcW;
    const mRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const o = x * 4;
      const i0 = (sRow + xIdx[o]) * 4;
      const i1 = (sRow + xIdx[o + 1]) * 4;
      const i2 = (sRow + xIdx[o + 2]) * 4;
      const i3 = (sRow + xIdx[o + 3]) * 4;
      const w0 = xWt[o];
      const w1 = xWt[o + 1];
      const w2 = xWt[o + 2];
      const w3 = xWt[o + 3];
      const d = (mRow + x) * 4;
      mid[d] = src[i0] * w0 + src[i1] * w1 + src[i2] * w2 + src[i3] * w3;
      mid[d + 1] = src[i0 + 1] * w0 + src[i1 + 1] * w1 + src[i2 + 1] * w2 + src[i3 + 1] * w3;
      mid[d + 2] = src[i0 + 2] * w0 + src[i1 + 2] * w1 + src[i2 + 2] * w2 + src[i3 + 2] * w3;
      mid[d + 3] = src[i0 + 3] * w0 + src[i1 + 3] * w1 + src[i2 + 3] * w2 + src[i3 + 3] * w3;
    }
  }

  // Pass 2: Vertical srcH -> dstH (keep dstW)
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleY = srcH / dstH;
  const yIdx = new Int32Array(dstH * 4);
  const yWt = new Float32Array(dstH * 4);

  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const base = Math.floor(sy);
    const f = sy - base;
    let wSum = 0;
    for (let k = -1; k <= 2; k++) {
      const clamped = Math.max(0, Math.min(srcH - 1, base + k));
      const wt = catmullRomWeight(f - k);
      const o = y * 4 + (k + 1);
      yIdx[o] = clamped;
      yWt[o] = wt;
      wSum += wt;
    }
    const inv = wSum !== 0 ? 1 / wSum : 1;
    for (let k = 0; k < 4; k++) yWt[y * 4 + k] *= inv;
  }

  for (let y = 0; y < dstH; y++) {
    const o = y * 4;
    const r0 = yIdx[o] * dstW;
    const r1 = yIdx[o + 1] * dstW;
    const r2 = yIdx[o + 2] * dstW;
    const r3 = yIdx[o + 3] * dstW;
    const w0 = yWt[o];
    const w1 = yWt[o + 1];
    const w2 = yWt[o + 2];
    const w3 = yWt[o + 3];
    const dRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const i0 = (r0 + x) * 4;
      const i1 = (r1 + x) * 4;
      const i2 = (r2 + x) * 4;
      const i3 = (r3 + x) * 4;
      const d = (dRow + x) * 4;
      dst[d] = clampByte(mid[i0] * w0 + mid[i1] * w1 + mid[i2] * w2 + mid[i3] * w3);
      dst[d + 1] = clampByte(
        mid[i0 + 1] * w0 + mid[i1 + 1] * w1 + mid[i2 + 1] * w2 + mid[i3 + 1] * w3
      );
      dst[d + 2] = clampByte(
        mid[i0 + 2] * w0 + mid[i1 + 2] * w1 + mid[i2 + 2] * w2 + mid[i3 + 2] * w3
      );
      dst[d + 3] = clampByte(
        mid[i0 + 3] * w0 + mid[i1 + 3] * w1 + mid[i2 + 3] * w2 + mid[i3 + 3] * w3
      );
    }
  }

  return dst;
}

/** Fast O(W·H) 2-pass separable edge-clamped RGB box blur over interleaved Float32 RGB (`w*h*3`). */
function boxBlurRgb2Pass(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const rx = Math.max(1, Math.min(radius, Math.floor((width - 1) / 2)));
  const ry = Math.max(1, Math.min(radius, Math.floor((height - 1) / 2)));
  const cur = new Float32Array(src);
  const tmp = new Float32Array(src.length);
  const lastX = width - 1;
  const lastY = height - 1;
  const invX = 1 / (2 * rx + 1);
  const invY = 1 / (2 * ry + 1);

  for (let pass = 0; pass < 2; pass++) {
    // Horizontal
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -rx; k <= rx; k++) {
        const sx = k < 0 ? 0 : k > lastX ? lastX : k;
        const p = (row + sx) * 3;
        sr += cur[p];
        sg += cur[p + 1];
        sb += cur[p + 2];
      }
      for (let x = 0; x < width; x++) {
        const d = (row + x) * 3;
        tmp[d] = sr * invX;
        tmp[d + 1] = sg * invX;
        tmp[d + 2] = sb * invX;
        const addX = x + rx + 1 > lastX ? lastX : x + rx + 1;
        const subX = x - rx < 0 ? 0 : x - rx;
        const pAdd = (row + addX) * 3;
        const pSub = (row + subX) * 3;
        sr += cur[pAdd] - cur[pSub];
        sg += cur[pAdd + 1] - cur[pSub + 1];
        sb += cur[pAdd + 2] - cur[pSub + 2];
      }
    }
    // Vertical
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -ry; k <= ry; k++) {
        const sy = k < 0 ? 0 : k > lastY ? lastY : k;
        const p = (sy * width + x) * 3;
        sr += tmp[p];
        sg += tmp[p + 1];
        sb += tmp[p + 2];
      }
      for (let y = 0; y < height; y++) {
        const d = (y * width + x) * 3;
        cur[d] = sr * invY;
        cur[d + 1] = sg * invY;
        cur[d + 2] = sb * invY;
        const addY = y + ry + 1 > lastY ? lastY : y + ry + 1;
        const subY = y - ry < 0 ? 0 : y - ry;
        const pAdd = (addY * width + x) * 3;
        const pSub = (subY * width + x) * 3;
        sr += tmp[pAdd] - tmp[pSub];
        sg += tmp[pAdd + 1] - tmp[pSub + 1];
        sb += tmp[pAdd + 2] - tmp[pSub + 2];
      }
    }
  }
  return cur;
}

/**
 * Merges two overlapping horizontal strips (`topA`: upper image entering at y=O-1,
 * `botB`: lower image entering at y=0) using:
 * 1) Efros-Freeman Minimum-Error Boundary Cut (color + horizontal gradient cost)
 * 2) Burt-Adelson 2-Band Laplacian (frequency-split) blending:
 *    - Low-frequency tone blends smoothly across ±lowFeather px (no color step)
 *    - High-frequency wood grain / pore detail switches sharply over ±2.5 px along the cut (no ghosting)
 *
 * Output transition: y = 0 matches `botB[0]`, y = O - 1 matches `topA[O - 1]`.
 */
function mergeHorizontalOverlapLaplacian(
  topA: Float32Array,
  botB: Float32Array,
  stripW: number,
  stripH: number
): Float32Array {
  const count = stripW * stripH;
  const err = new Float32Array(count);

  // Perceptual color error + horizontal derivative cost so vertical wood fibers align
  for (let y = 0; y < stripH; y++) {
    const row = y * stripW;
    let prevLA = 0;
    let prevLB = 0;
    for (let x = 0; x < stripW; x++) {
      const idx = row + x;
      const p = idx * 3;
      const dr = topA[p] - botB[p];
      const dg = topA[p + 1] - botB[p + 1];
      const db = topA[p + 2] - botB[p + 2];
      const cErr = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);

      const lA = 0.2126 * topA[p] + 0.7152 * topA[p + 1] + 0.0722 * topA[p + 2];
      const lB = 0.2126 * botB[p] + 0.7152 * botB[p + 1] + 0.0722 * botB[p + 2];
      const gErr = x > 0 ? Math.abs(lA - prevLA - (lB - prevLB)) : 0;
      prevLA = lA;
      prevLB = lB;
      err[idx] = cErr + 0.65 * gErr;
    }
  }

  // Keep the DP cut away from the top/bottom edges so low-frequency feather stays inside [0..stripH-1]
  const margin = Math.max(3, Math.min(28, Math.floor(stripH * 0.16)));
  for (let y = 0; y < margin; y++) {
    const rowTop = y * stripW;
    const rowBot = (stripH - 1 - y) * stripW;
    for (let x = 0; x < stripW; x++) {
      err[rowTop + x] += 120;
      err[rowBot + x] += 120;
    }
  }

  // Dynamic programming minimum-cost path left -> right across x = 0..stripW-1
  const dp = new Float32Array(count);
  const parent = new Int32Array(count);
  for (let y = 0; y < stripH; y++) {
    dp[y * stripW] = err[y * stripW];
  }
  for (let x = 1; x < stripW; x++) {
    for (let y = 0; y < stripH; y++) {
      const yMin = y > 0 ? y - 1 : 0;
      const yMax = y < stripH - 1 ? y + 1 : stripH - 1;
      let bestY = yMin;
      let bestVal = dp[yMin * stripW + (x - 1)];
      for (let py = yMin + 1; py <= yMax; py++) {
        const v = dp[py * stripW + (x - 1)];
        if (v < bestVal) {
          bestVal = v;
          bestY = py;
        }
      }
      const idx = y * stripW + x;
      dp[idx] = err[idx] + bestVal;
      parent[idx] = bestY;
    }
  }

  const cutY = new Int32Array(stripW);
  let bestLastY = 0;
  let bestLastVal = dp[stripW - 1];
  for (let y = 1; y < stripH; y++) {
    const v = dp[y * stripW + (stripW - 1)];
    if (v < bestLastVal) {
      bestLastVal = v;
      bestLastY = y;
    }
  }
  cutY[stripW - 1] = bestLastY;
  for (let x = stripW - 2; x >= 0; x--) {
    cutY[x] = parent[cutY[x + 1] * stripW + (x + 1)];
  }

  // 2-band Laplacian frequency split
  const blurR = Math.max(3, Math.min(18, Math.round(stripH * 0.09)));
  const lowA = boxBlurRgb2Pass(topA, stripW, stripH, blurR);
  const lowB = boxBlurRgb2Pass(botB, stripW, stripH, blurR);

  const lowFeather = Math.max(6, Math.min(26, Math.round(stripH * 0.14)));
  const highFeather = Math.max(1.5, Math.min(3.0, stripH * 0.025));

  const out = new Float32Array(topA.length);
  for (let y = 0; y < stripH; y++) {
    const row = y * stripW;
    for (let x = 0; x < stripW; x++) {
      const cy = cutY[x];
      const tLow = Math.max(0, Math.min(1, (y - (cy - lowFeather)) / (2 * lowFeather)));
      const aLow = 0.5 - 0.5 * Math.cos(Math.PI * tLow);

      const tHigh = Math.max(0, Math.min(1, (y - (cy - highFeather)) / (2 * highFeather)));
      const aHigh = 0.5 - 0.5 * Math.cos(Math.PI * tHigh);

      const p = (row + x) * 3;
      for (let c = 0; c < 3; c++) {
        const lA = lowA[p + c];
        const lB = lowB[p + c];
        const hA = topA[p + c] - lA;
        const hB = botB[p + c] - lB;
        const lowBlend = lB * (1 - aLow) + lA * aLow;
        const highBlend = hB * (1 - aHigh) + hA * aHigh;
        out[p + c] = Math.max(0, Math.min(255, lowBlend + highBlend));
      }
    }
  }
  return out;
}

/**
 * Vertically stitches a slice of columns `[x0 .. x1)` (or the full width) seamlessly
 * by equalizing linear vertical color drift inside that column slice and merging top/bottom
 * `overlapH` rows via Minimum-Error Cut + 2-Band Laplacian Blending.
 */
function quiltVerticalSlice(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  x1: number,
  overlapH: number,
  outDst: Uint8ClampedArray,
  equalizeVerticalDrift = true
): void {
  const pw = x1 - x0;
  const outH = height - overlapH;
  if (pw <= 0 || outH <= overlapH) return;

  // Extract column slice as Float32 RGB (height × pw × 3)
  const col = new Float32Array(height * pw * 3);
  for (let y = 0; y < height; y++) {
    const sRow = y * width + x0;
    const dRow = y * pw;
    for (let x = 0; x < pw; x++) {
      const sp = (sRow + x) * 4;
      const dp = (dRow + x) * 3;
      col[dp] = src[sp];
      col[dp + 1] = src[sp + 1];
      col[dp + 2] = src[sp + 2];
    }
  }

  // Equalize linear top-to-bottom color/brightness drift within this plank so top & bottom match
  if (equalizeVerticalDrift) {
    let tr = 0,
      tg = 0,
      tb = 0;
    let br = 0,
      bg = 0,
      bb = 0;
    const nStrip = overlapH * pw;
    const botStart = (height - overlapH) * pw;
    for (let i = 0; i < nStrip; i++) {
      const tp = i * 3;
      tr += col[tp];
      tg += col[tp + 1];
      tb += col[tp + 2];
      const bp = (botStart + i) * 3;
      br += col[bp];
      bg += col[bp + 1];
      bb += col[bp + 2];
    }
    const dr = (br - tr) / nStrip;
    const dg = (bg - tg) / nStrip;
    const db = (bb - tb) / nStrip;
    const denom = Math.max(1, height - 1);
    for (let y = 0; y < height; y++) {
      const t = y / denom - 0.5;
      const row = y * pw;
      for (let x = 0; x < pw; x++) {
        const p = (row + x) * 3;
        col[p] = Math.max(0, Math.min(255, col[p] - t * dr));
        col[p + 1] = Math.max(0, Math.min(255, col[p + 1] - t * dg));
        col[p + 2] = Math.max(0, Math.min(255, col[p + 2] - t * db));
      }
    }
  }

  const topStrip = col.subarray(0, overlapH * pw * 3);
  const botStrip = col.subarray(outH * pw * 3, height * pw * 3);
  const blended = mergeHorizontalOverlapLaplacian(topStrip, botStrip, pw, overlapH);

  // Write blended overlap at top [0..overlapH) and middle untouched [overlapH..outH)
  for (let y = 0; y < overlapH; y++) {
    const sRow = y * pw;
    const dRow = y * width + x0;
    for (let x = 0; x < pw; x++) {
      const sp = (sRow + x) * 3;
      const dp = (dRow + x) * 4;
      outDst[dp] = clampByte(blended[sp]);
      outDst[dp + 1] = clampByte(blended[sp + 1]);
      outDst[dp + 2] = clampByte(blended[sp + 2]);
      outDst[dp + 3] = 255;
    }
  }
  for (let y = overlapH; y < outH; y++) {
    const sRow = y * pw;
    const dRow = y * width + x0;
    for (let x = 0; x < pw; x++) {
      const sp = (sRow + x) * 3;
      const dp = (dRow + x) * 4;
      outDst[dp] = clampByte(col[sp]);
      outDst[dp + 1] = clampByte(col[sp + 1]);
      outDst[dp + 2] = clampByte(col[sp + 2]);
      outDst[dp + 3] = 255;
    }
  }
}

/** Organic 2-axis seamless quilting (equal 16% overlap on Y and X -> 0% aspect distortion). */
function runOrganicQuickSeamless(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  // Gently remove macro lighting streaks before quilting so opposing borders match tone
  const prepped = new Uint8ClampedArray(src.length);
  equalizeTileLightingRgba(src, prepped, width, height, 0.55);

  const overlapY = Math.max(16, Math.min(Math.floor(height * 0.25), Math.round(height * 0.16)));
  const outH = height - overlapY;
  const afterY = new Uint8ClampedArray(width * outH * 4);
  quiltVerticalSlice(prepped, width, height, 0, width, overlapY, afterY, true);

  // Transpose, run exact symmetric horizontal stitch along X, transpose back
  const trans = transposeRgba(afterY, width, outH);
  const overlapX = Math.max(16, Math.min(Math.floor(width * 0.25), Math.round(width * 0.16)));
  const outW = width - overlapX;
  const afterXTrans = new Uint8ClampedArray(outH * outW * 4);
  quiltVerticalSlice(trans.data, trans.width, trans.height, 0, trans.width, overlapX, afterXTrans, true);

  const unTrans = transposeRgba(afterXTrans, outH, outW);
  return resampleRgbaCubic(unTrans.data, unTrans.width, unTrans.height, width, height);
}

/** Vertical planks seamless engine (snaps X to whole planks when unmatched slivers exist, quilts Y per plank). */
function runVerticalPlanksSeamless(
  src: Uint8ClampedArray,
  width: number,
  height: number
): QuickSeamlessResult {
  let analysis = analyzeAxisJoints(src, width, height, 'x', false);
  if (!analysis.hasRegularGrooves) {
    analysis = analyzeAxisJoints(src, width, height, 'x', true);
  }
  if (!analysis.hasRegularGrooves || analysis.joints.length < 2) {
    return {
      data: runOrganicQuickSeamless(src, width, height),
      width,
      height,
      usedMode: 'organic',
      usedFallbackToOrganic: true,
      croppedX: false,
      croppedY: false,
    };
  }

  let working = src;
  let scaledJoints: number[] = [];
  let croppedX = false;

  const firstJ = analysis.joints[0];
  const lastJ = analysis.joints[analysis.joints.length - 1];
  const totalCrop = firstJ + (width - 1 - lastJ);
  const canCropSlivers =
    !analysis.outerAlreadyWraps &&
    analysis.joints.length >= 2 &&
    totalCrop > 4 &&
    totalCrop <= width * 0.3;

  if (canCropSlivers) {
    const cropped = cropRgba(src, width, firstJ, 0, lastJ, height);
    working = resampleRgbaCubic(cropped.data, cropped.width, cropped.height, width, height);
    const scaleX = width / (lastJ - firstJ);
    scaledJoints = [
      0,
      ...analysis.joints.slice(1, -1).map((j) => Math.round((j - firstJ) * scaleX)),
      width,
    ];
    croppedX = true;
  } else {
    scaledJoints = [0, ...analysis.joints.filter((j) => j > 4 && j < width - 4), width];
  }

  // Keep vertical overlap balanced (~16%) so plank aspect ratio stays natural
  const overlapY = Math.max(20, Math.min(Math.floor(height * 0.24), Math.round(height * 0.165)));
  const outH = height - overlapY;
  const quilted = new Uint8ClampedArray(width * outH * 4);

  for (let i = 0; i < scaledJoints.length - 1; i++) {
    const x0 = scaledJoints[i];
    const x1 = scaledJoints[i + 1];
    if (x1 - x0 < 8) {
      // Narrow edge strip fallback: copy & linearly cross-fade
      quiltVerticalSlice(working, width, height, x0, x1, overlapY, quilted, false);
    } else {
      quiltVerticalSlice(working, width, height, x0, x1, overlapY, quilted, true);
    }
  }

  // If we did NOT crop X (meaning outer edges were already smooth or exceeded crop limit),
  // preserve X untouched (already wrapped!). Only resample Y back to exact height.
  const finalData = resampleRgbaCubic(quilted, width, outH, width, height);
  return {
    data: finalData,
    width,
    height,
    usedMode: 'planks-v',
    usedFallbackToOrganic: false,
    croppedX,
    croppedY: false,
  };
}

/** 2D Tile Grid seamless engine: snaps X and Y to whole periodic grout joints cleanly. */
function runTileGridSeamless(
  src: Uint8ClampedArray,
  width: number,
  height: number
): QuickSeamlessResult {
  let vx = analyzeAxisJoints(src, width, height, 'x', false);
  let hy = analyzeAxisJoints(src, width, height, 'y', false);
  if (!vx.hasRegularGrooves) vx = analyzeAxisJoints(src, width, height, 'x', true);
  if (!hy.hasRegularGrooves) hy = analyzeAxisJoints(src, width, height, 'y', true);

  if (!vx.hasRegularGrooves && !hy.hasRegularGrooves) {
    return {
      data: runOrganicQuickSeamless(src, width, height),
      width,
      height,
      usedMode: 'organic',
      usedFallbackToOrganic: true,
      croppedX: false,
      croppedY: false,
    };
  }

  // Gently balance macro illumination across the grid so snapped tile edges match brightness
  const prepped = new Uint8ClampedArray(src.length);
  equalizeTileLightingRgba(src, prepped, width, height, 0.5);

  let x0 = 0;
  let x1 = width;
  let y0 = 0;
  let y1 = height;
  let croppedX = false;
  let croppedY = false;

  if (vx.hasRegularGrooves && vx.joints.length >= 2 && !vx.outerAlreadyWraps) {
    const first = vx.joints[0];
    const last = vx.joints[vx.joints.length - 1];
    const cropAmt = first + (width - 1 - last);
    if (cropAmt > 4 && cropAmt <= width * 0.32) {
      x0 = first;
      x1 = last;
      croppedX = true;
    }
  }

  if (hy.hasRegularGrooves && hy.joints.length >= 2 && !hy.outerAlreadyWraps) {
    const first = hy.joints[0];
    const last = hy.joints[hy.joints.length - 1];
    const cropAmt = first + (height - 1 - last);
    if (cropAmt > 4 && cropAmt <= height * 0.32) {
      y0 = first;
      y1 = last;
      croppedY = true;
    }
  }

  const cropped = cropRgba(prepped, width, x0, y0, x1, y1);
  let working = resampleRgbaCubic(cropped.data, cropped.width, cropped.height, width, height);

  // If only ONE axis had regular straight grout lines (e.g. staggered running-bond subway tile),
  // stitch the other axis seamlessly with 1D Laplacian minimum-error cut!
  if (vx.hasRegularGrooves && !hy.hasRegularGrooves) {
    const overlapY = Math.max(16, Math.round(height * 0.16));
    const outH = height - overlapY;
    const out = new Uint8ClampedArray(width * outH * 4);
    quiltVerticalSlice(working, width, height, 0, width, overlapY, out, true);
    working = resampleRgbaCubic(out, width, outH, width, height);
  } else if (!vx.hasRegularGrooves && hy.hasRegularGrooves) {
    const trans = transposeRgba(working, width, height);
    const overlapX = Math.max(16, Math.round(width * 0.16));
    const outW = width - overlapX;
    const outT = new Uint8ClampedArray(height * outW * 4);
    quiltVerticalSlice(trans.data, trans.width, trans.height, 0, trans.width, overlapX, outT, true);
    const unT = transposeRgba(outT, height, outW);
    working = resampleRgbaCubic(unT.data, unT.width, unT.height, width, height);
  }

  return {
    data: working,
    width,
    height,
    usedMode: 'tile-grid',
    usedFallbackToOrganic: false,
    croppedX,
    croppedY,
  };
}

/**
 * Deterministic, structure-aware instant seamless texture processor (<150ms, zero AI calls).
 * Supports vertical planks, horizontal planks, 2D tile grids, and organic continuous surfaces.
 */
export function makeSeamlessQuickRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mode: SeamlessStructureMode
): QuickSeamlessResult {
  if (width < 48 || height < 48) {
    return {
      data: new Uint8ClampedArray(src),
      width,
      height,
      usedMode: mode,
      usedFallbackToOrganic: false,
      croppedX: false,
      croppedY: false,
    };
  }

  if (mode === 'planks-v') {
    return runVerticalPlanksSeamless(src, width, height);
  }

  if (mode === 'planks-h') {
    const trans = transposeRgba(src, width, height);
    const res = runVerticalPlanksSeamless(trans.data, trans.width, trans.height);
    const back = transposeRgba(res.data, res.width, res.height);
    return {
      data: back.data,
      width,
      height,
      usedMode: res.usedFallbackToOrganic ? 'organic' : 'planks-h',
      usedFallbackToOrganic: res.usedFallbackToOrganic,
      croppedX: false,
      croppedY: res.croppedX,
    };
  }

  if (mode === 'tile-grid') {
    return runTileGridSeamless(src, width, height);
  }

  return {
    data: runOrganicQuickSeamless(src, width, height),
    width,
    height,
    usedMode: 'organic',
    usedFallbackToOrganic: false,
    croppedX: false,
    croppedY: false,
  };
}

/**
 * Seamlessly composites an AI-healed center band (`healedRolled`) into `originalRolled`
 * using boundary color-bias alignment + Minimum-Error DP Cut + 2-Band Laplacian Blending
 * along the transition zone, eliminating twin cut lines at the mask boundary while keeping
 * outer corners 100% bit-identical to `originalRolled`.
 */
export function blendHealedBandLaplacianRgba(
  originalRolled: Uint8ClampedArray,
  healedRolled: Uint8ClampedArray,
  width: number,
  height: number,
  axisMode: 'cross' | 'horizontal' | 'vertical' = 'cross',
  coreHalfRatio = 0.08
): Uint8ClampedArray {
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const coreX = Math.max(8, Math.round(width * coreHalfRatio));
  const coreY = Math.max(8, Math.round(height * coreHalfRatio));
  const transX = Math.max(14, Math.min(48, Math.round(width * 0.045)));
  const transY = Math.max(14, Math.min(48, Math.round(height * 0.045)));

  // Step 1: Measure & compensate any tiny global RGB/brightness drift in `healedRolled`
  // relative to `originalRolled` along the untouched exterior ring outside the edited band.
  let drSum = 0,
    dgSum = 0,
    dbSum = 0,
    ringN = 0;
  for (let y = 0; y < height; y += 2) {
    const dy = Math.abs(y - cy);
    for (let x = 0; x < width; x += 2) {
      const dx = Math.abs(x - cx);
      const inH = (axisMode === 'cross' || axisMode === 'horizontal') && dy <= coreY + transY;
      const inV = (axisMode === 'cross' || axisMode === 'vertical') && dx <= coreX + transX;
      if (inH || inV) continue;
      const p = (y * width + x) * 4;
      drSum += originalRolled[p] - healedRolled[p];
      dgSum += originalRolled[p + 1] - healedRolled[p + 1];
      dbSum += originalRolled[p + 2] - healedRolled[p + 2];
      ringN++;
    }
  }
  const biasR = ringN > 0 ? Math.max(-14, Math.min(14, drSum / ringN)) : 0;
  const biasG = ringN > 0 ? Math.max(-14, Math.min(14, dgSum / ringN)) : 0;
  const biasB = ringN > 0 ? Math.max(-14, Math.min(14, dbSum / ringN)) : 0;

  const adjustedHealed = new Uint8ClampedArray(healedRolled.length);
  for (let i = 0; i < healedRolled.length; i += 4) {
    adjustedHealed[i] = clampByte(healedRolled[i] + biasR);
    adjustedHealed[i + 1] = clampByte(healedRolled[i + 1] + biasG);
    adjustedHealed[i + 2] = clampByte(healedRolled[i + 2] + biasB);
    adjustedHealed[i + 3] = originalRolled[i + 3];
  }

  const out = new Uint8ClampedArray(originalRolled);

  // Helper: blend a horizontal transition band `[yStart .. yStart + stripH)` across full width
  // where `topSrc` enters at y=0 and `botSrc` exits at y=stripH-1.
  const applyHorizontalTransition = (
    topSrc: Uint8ClampedArray,
    botSrc: Uint8ClampedArray,
    yStart: number,
    stripH: number,
    dst: Uint8ClampedArray
  ) => {
    const safeStart = Math.max(0, Math.min(height - stripH, yStart));
    const aBuf = new Float32Array(width * stripH * 3);
    const bBuf = new Float32Array(width * stripH * 3);
    for (let y = 0; y < stripH; y++) {
      const row = (safeStart + y) * width;
      const dRow = y * width;
      for (let x = 0; x < width; x++) {
        const sp = (row + x) * 4;
        const dp = (dRow + x) * 3;
        // mergeHorizontalOverlapLaplacian expects `botB` at y=0 and `topA` at y=stripH-1
        bBuf[dp] = topSrc[sp];
        bBuf[dp + 1] = topSrc[sp + 1];
        bBuf[dp + 2] = topSrc[sp + 2];
        aBuf[dp] = botSrc[sp];
        aBuf[dp + 1] = botSrc[sp + 1];
        aBuf[dp + 2] = botSrc[sp + 2];
      }
    }
    const merged = mergeHorizontalOverlapLaplacian(aBuf, bBuf, width, stripH);
    for (let y = 0; y < stripH; y++) {
      const row = (safeStart + y) * width;
      const sRow = y * width;
      for (let x = 0; x < width; x++) {
        const sp = (sRow + x) * 3;
        const dp = (row + x) * 4;
        dst[dp] = clampByte(merged[sp]);
        dst[dp + 1] = clampByte(merged[sp + 1]);
        dst[dp + 2] = clampByte(merged[sp + 2]);
      }
    }
  };

  // Apply horizontal healed band (cy - coreY .. cy + coreY) with Laplacian transition zones above & below
  if (axisMode === 'cross' || axisMode === 'horizontal') {
    const innerY0 = Math.max(transY, cy - coreY);
    const innerY1 = Math.min(height - transY, cy + coreY);
    for (let y = innerY0; y < innerY1; y++) {
      const start = y * width * 4;
      out.set(adjustedHealed.subarray(start, start + width * 4), start);
    }
    applyHorizontalTransition(originalRolled, adjustedHealed, innerY0 - transY, transY, out);
    applyHorizontalTransition(adjustedHealed, originalRolled, innerY1, transY, out);
  }

  // Apply vertical healed band (cx - coreX .. cx + coreX) by transposing `out` & `adjustedHealed`
  if (axisMode === 'cross' || axisMode === 'vertical') {
    const outT = transposeRgba(out, width, height);
    const healedT = transposeRgba(adjustedHealed, width, height);
    const innerX0 = Math.max(transX, cx - coreX);
    const innerX1 = Math.min(width - transX, cx + coreX);
    const tw = outT.width; // = height
    const th = outT.height; // = width

    // Copy core vertical band (now horizontal in transposed space)
    for (let y = innerX0; y < innerX1; y++) {
      const start = y * tw * 4;
      outT.data.set(healedT.data.subarray(start, start + tw * 4), start);
    }

    const applyTransBand = (
      topSrc: Uint8ClampedArray,
      botSrc: Uint8ClampedArray,
      yStart: number,
      stripH: number
    ) => {
      const safeStart = Math.max(0, Math.min(th - stripH, yStart));
      const aBuf = new Float32Array(tw * stripH * 3);
      const bBuf = new Float32Array(tw * stripH * 3);
      for (let y = 0; y < stripH; y++) {
        const row = (safeStart + y) * tw;
        const dRow = y * tw;
        for (let x = 0; x < tw; x++) {
          const sp = (row + x) * 4;
          const dp = (dRow + x) * 3;
          bBuf[dp] = topSrc[sp];
          bBuf[dp + 1] = topSrc[sp + 1];
          bBuf[dp + 2] = topSrc[sp + 2];
          aBuf[dp] = botSrc[sp];
          aBuf[dp + 1] = botSrc[sp + 1];
          aBuf[dp + 2] = botSrc[sp + 2];
        }
      }
      const merged = mergeHorizontalOverlapLaplacian(aBuf, bBuf, tw, stripH);
      for (let y = 0; y < stripH; y++) {
        const row = (safeStart + y) * tw;
        const sRow = y * tw;
        for (let x = 0; x < tw; x++) {
          const sp = (sRow + x) * 3;
          const dp = (row + x) * 4;
          outT.data[dp] = clampByte(merged[sp]);
          outT.data[dp + 1] = clampByte(merged[sp + 1]);
          outT.data[dp + 2] = clampByte(merged[sp + 2]);
        }
      }
    };

    const origOutTCopy = new Uint8ClampedArray(outT.data);
    applyTransBand(origOutTCopy, healedT.data, innerX0 - transX, transX);
    applyTransBand(healedT.data, origOutTCopy, innerX1, transX);

    const unT = transposeRgba(outT.data, tw, th);
    out.set(unT.data);
  }

  return out;
}
