import type {
  MaterialRecord,
  PbrMapType,
  RenderHints,
  SurfaceFinish,
} from '../types/material';

export interface PbrPromptOptions {
  mapType: PbrMapType;
  width: number;
  height: number;
  seamless: boolean;
  material: MaterialRecord;
}

/**
 * Builds specialized dense visual perception prompts for Nano Banana 3 to derive
 * pixel-aligned PBR companion maps (Normal, Roughness, Height/Bump) directly from an
 * approved diffuse/albedo texture.
 */
export function buildPbrMapPrompt(opts: PbrPromptOptions): string {
  const { mapType, width, height, seamless, material } = opts;
  const { category, subMaterial, finish, pattern, renderHints } = material.metadata;

  const alignmentRules = `
STRICT PIXEL ALIGNMENT & SEAMLESSNESS:
- Image 1 is the finalized, approved Diffuse/Albedo texture map (${width}×${height} px) for "${material.name}" (${category} — ${subMaterial}, ${finish} finish, ${pattern}).
- Every single structural feature (wood grain pores, plank seams, battens, tile edges, grout joints, mineral veins, weave threads, surface undulations) MUST align 1:1 pixel-for-pixel with Image 1.
- Do NOT rearrange, shift, crop, zoom, or invent a new layout. Keep the exact composition of Image 1.
${
  seamless
    ? '- Preserve strict edge-to-edge seamless tiling: top wraps continuously into bottom, left wraps continuously into right.'
    : '- Preserve full-bleed edge-to-edge continuity.'
}
- Output ONLY the pure technical PBR map image—no text labels, borders, legends, or split previews.
`.trim();

  if (mapType === 'normal') {
    return `You are a physically-based rendering (PBR) surface normal estimator generating an OpenGL tangent-space Normal Map for V-Ray and Enscape.

TASK:
Using dense 3D surface perception on Image 1, generate a mathematically clean OpenGL tangent-space Normal Map (+Y green up, +X red right, +Z blue out of surface).

NORMAL MAP SPECIFICATION:
- Flat unperturbed areas MUST be neutral tangent-space blue-violet RGB(128, 128, 255) (#8080FF).
- Encode smooth, physically accurate micro-surface slopes for ${subMaterial} (${finish}): raised faces/planks/battens/tiles/threads, recessed grout lines, wood pores, bevels, and tactile relief appropriate for "${renderHints.bumpStrength}" bump depth.
- Keep normal slopes natural and well-behaved (avoid extreme clipped neon cyan/yellow vertical cliffs that cause dark grazing artifacts).
- NEVER copy albedo pigment colors or painted patterns into the normal map unless they correspond to real physical 3D surface elevation changes.

${alignmentRules}`;
  }

  if (mapType === 'roughness') {
    const isMatteClass =
      (finish === 'Matte' || finish === 'Textured' || finish === 'Woven') &&
      renderHints.roughness >= 0.65;
    const targetByte = Math.round(Math.max(0.08, Math.min(0.95, renderHints.roughness)) * 255);

    const roughnessGuidance = isMatteClass
      ? `- THIS IS A MATTE / ROUGH ARCHITECTURAL MATERIAL (${finish}, baseline roughness ~${renderHints.roughness.toFixed(
          2
        )}):
  - The ENTIRE map MUST stay in a bright light-gray range (175–248) with ZERO black or dark-gray pixels.
  - Deep crevices, dark cracks, plank gaps, rough weathered bark, knots, porous pits, and mortar grout MUST be the BRIGHTEST near-white values (225–248 = completely matte, zero specular shine).
  - Slightly smoother worn plank faces or raised ridges are moderately lighter gray (175–208).
  - CRITICAL ANTI-PHOTOCOPY RULE: Do NOT output a black-and-white/desaturated copy of Image 1! In a real roughness map, dark shadow gaps and dark rough bark are BRIGHT WHITE, never dark gray or black.`
      : `- Pure monochrome grayscale ONLY (no color tinting), centered around ~${targetByte}/255:
  - Darker values (20–95) = smoother, glossier, more reflective areas (e.g., glazed ceramic tile faces, polished marble, satin lacquer).
  - Mid-gray values (105–175) = honed stone, satin finishes, brushed metal.
  - Brighter values (185–248) = rough, matte, porous areas (e.g., matte mortar grout joints, deep pores, crevices).
- Differentiate surface material boundaries accurately (for example, glossy tile glazing vs. bright rough matte grout lines).
- CRITICAL: Do NOT simply desaturate Image 1 into grayscale—dark crevices and matte joints MUST be BRIGHT gray (190–248), NEVER black.`;

    return `You are a physically-based rendering (PBR) material artist generating a linear Grayscale Roughness Map for V-Ray and Enscape.

TASK:
Analyze Image 1 and generate a strictly monochrome grayscale Roughness Map representing true physical micro-surface roughness across this ${subMaterial} (${finish} finish, average roughness ~${renderHints.roughness.toFixed(
      2
    )}).

ROUGHNESS MAP SPECIFICATION:
${roughnessGuidance}

${alignmentRules}`;
  }

  return `You are a physically-based rendering (PBR) surface perception specialist generating a calibrated linear Grayscale Height / Displacement Map for V-Ray and Enscape.

TASK:
Using dense depth perception on Image 1, generate a smooth, gently graduated monochrome grayscale Height (Displacement / Bump) Map encoding true relative surface elevation for this ${subMaterial} (${finish} finish, "${renderHints.bumpStrength}" architectural relief).

HEIGHT MAP SPECIFICATION (CRITICAL — AVOID OVER-INTENSE CONTRAST):
- Pure monochrome grayscale ONLY (no color tinting), centered around neutral mid-gray (~128):
  - Gently brighter values (155–205) = raised architectural elements (protruding battens, raised plank faces, tile faces, woven ridge crowns).
  - Mid-gray values (110–150) = primary base surface plane.
  - Gently darker values (55–105) = recessed features (plank gaps, grout channels, subtle bevel joints, wood grain grooves, porous pits).
- SMOOTH GRADUATED RELIEF: Use smooth, continuous slope transitions at bevels and edges—NEVER create harsh binary black-and-white (0 vs. 255) contrast, clipped pure white highlights, or crushed pure black pits that cause spiky displacement tearing in V-Ray or Enscape.
- IGNORE FLAT ALBEDO COLOR: Do NOT map dark wood stain, aged weathering patches, dark bark color, knots, or flat stone veining into deep black holes unless there is an actual physical gap or groove.

${alignmentRules}`;
}

/**
 * Enforces mathematically valid PBR channel semantics on raw RGBA pixel data:
 * - `roughness` & `height`: strict monochrome luminance (R === G === B)
 * - `normal`: re-normalizes OpenGL tangent-space (nx, ny, nz) vectors to unit length,
 *   preserving exact slope direction while clamping grazing tilt so nz >= 0.55 (B >= 198)
 *   to eliminate dark backface artifacts on steep rustic ridges.
 */
export function normalizePbrRgba(rgba: Uint8ClampedArray, mapType: PbrMapType): void {
  if (mapType === 'roughness' || mapType === 'height') {
    for (let i = 0; i < rgba.length; i += 4) {
      const gray = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
      rgba[i] = gray;
      rgba[i + 1] = gray;
      rgba[i + 2] = gray;
      rgba[i + 3] = 255;
    }
    return;
  }

  // OpenGL tangent-space Normal map unit vector normalization with direction-preserving Z floor
  const maxSlopeRatio = 1.45; // Guarantees normalized nz >= 1 / sqrt(1 + 1.45^2) ≈ 0.567 (B >= 200)
  for (let i = 0; i < rgba.length; i += 4) {
    let nx = (rgba[i] / 255) * 2 - 1;
    let ny = (rgba[i + 1] / 255) * 2 - 1;
    const nz = Math.max(0.55, (rgba[i + 2] / 255) * 2 - 1);

    const xyLen = Math.hypot(nx, ny);
    const maxXY = nz * maxSlopeRatio;
    if (xyLen > maxXY && xyLen > 1e-6) {
      const scale = maxXY / xyLen;
      nx *= scale;
      ny *= scale;
    }

    const len = Math.hypot(nx, ny, nz) || 1;
    rgba[i] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
    rgba[i + 2] = Math.max(192, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
    rgba[i + 3] = 255;
  }
}

function sampleGray(
  field: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  seamless: boolean
): number {
  const sx = seamless
    ? ((x % width) + width) % width
    : Math.max(0, Math.min(width - 1, x));
  const sy = seamless
    ? ((y % height) + height) % height
    : Math.max(0, Math.min(height - 1, y));
  return field[sy * width + sx];
}

/** Separable 3-tap binomial blur `[1, 2, 1] / 4` (toroidally wrapped when `seamless` is true). */
function binomialBlurPass(
  src: Float32Array,
  width: number,
  height: number,
  seamless: boolean
): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xm = seamless ? (x - 1 + width) % width : Math.max(0, x - 1);
      const xp = seamless ? (x + 1) % width : Math.min(width - 1, x + 1);
      tmp[row + x] = 0.25 * src[row + xm] + 0.5 * src[row + x] + 0.25 * src[row + xp];
    }
  }

  for (let y = 0; y < height; y++) {
    const ym = seamless ? (y - 1 + height) % height : Math.max(0, y - 1);
    const yp = seamless ? (y + 1) % height : Math.min(height - 1, y + 1);
    const row = y * width;
    const rowM = ym * width;
    const rowP = yp * width;
    for (let x = 0; x < width; x++) {
      dst[row + x] = 0.25 * tmp[rowM + x] + 0.5 * tmp[row + x] + 0.25 * tmp[rowP + x];
    }
  }

  return dst;
}

function bumpStrengthToMaxHeightHalfRange(bumpStrength: RenderHints['bumpStrength']): number {
  switch (bumpStrength) {
    case 'None':
      return 24;
    case 'Subtle':
      return 48;
    case 'Moderate':
      return 70;
    case 'Strong':
    default:
      return 86;
  }
}

function bumpStrengthToNormalGain(bumpStrength: RenderHints['bumpStrength']): number {
  switch (bumpStrength) {
    case 'None':
      return 0.7;
    case 'Subtle':
      return 1.5;
    case 'Moderate':
      return 2.4;
    case 'Strong':
    default:
      return 3.2;
  }
}

/**
 * Calibrates a generative Height map so high-relief rustic surfaces (e.g. aged cedar battens,
 * rough bark, deep joints) never blow out into harsh 0–255 binary spikes in V-Ray / Enscape.
 */
export function calibrateHeightRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bumpStrength: RenderHints['bumpStrength'],
  seamless: boolean
): void {
  const count = width * height;
  if (count === 0) return;

  const raw = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    raw[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  }

  // Gentle 3×3 denoise kills 1px ringing without blurring architectural bevels
  const smoothed = binomialBlurPass(raw, width, height, seamless);

  const hist = new Uint32Array(256);
  for (let i = 0; i < count; i++) {
    const bin = Math.max(0, Math.min(255, Math.round(smoothed[i])));
    hist[bin]++;
  }

  const percentile = (fraction: number): number => {
    const target = Math.floor(count * fraction);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 128;
  };

  const p02 = percentile(0.02);
  const p50 = percentile(0.5);
  const p98 = percentile(0.98);

  const halfSpread = Math.max(1, (p98 - p02) * 0.5);
  const maxHalfRange = bumpStrengthToMaxHeightHalfRange(bumpStrength);
  const scale = halfSpread > maxHalfRange ? maxHalfRange / halfSpread : 1.0;

  const centerShift = 128 - p50;
  const maxAllowedOffset = maxHalfRange + 12;

  for (let i = 0; i < count; i++) {
    const centered = (smoothed[i] - p50) * scale;
    const soft =
      Math.abs(centered) > maxAllowedOffset
        ? Math.sign(centered) *
          (maxAllowedOffset +
            10 * Math.tanh((Math.abs(centered) - maxAllowedOffset) / 24))
        : centered;
    const finalVal = Math.max(
      18,
      Math.min(238, Math.round(p50 + centerShift * 0.85 + soft))
    );
    const p = i * 4;
    rgba[p] = finalVal;
    rgba[p + 1] = finalVal;
    rgba[p + 2] = finalVal;
    rgba[p + 3] = 255;
  }
}

/**
 * Derives an OpenGL (+Y green up) tangent-space Normal Map from a grayscale Height RGBA buffer.
 * Available as a utility for height-only workflows and unit verification.
 */
export function deriveNormalFromHeightRgba(
  heightRgba: Uint8ClampedArray,
  width: number,
  height: number,
  bumpStrength: RenderHints['bumpStrength'],
  seamless: boolean
): Uint8ClampedArray {
  const count = width * height;
  const fine = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    fine[i] = heightRgba[i * 4] / 255;
  }

  let macro = binomialBlurPass(fine, width, height, seamless);
  macro = binomialBlurPass(macro, width, height, seamless);
  macro = binomialBlurPass(macro, width, height, seamless);

  const gain = bumpStrengthToNormalGain(bumpStrength);
  const out = new Uint8ClampedArray(count * 4);

  const scharrGrad = (field: Float32Array, x: number, y: number): [number, number] => {
    const tl = sampleGray(field, width, height, x - 1, y - 1, seamless);
    const tc = sampleGray(field, width, height, x, y - 1, seamless);
    const tr = sampleGray(field, width, height, x + 1, y - 1, seamless);
    const ml = sampleGray(field, width, height, x - 1, y, seamless);
    const mr = sampleGray(field, width, height, x + 1, y, seamless);
    const bl = sampleGray(field, width, height, x - 1, y + 1, seamless);
    const bc = sampleGray(field, width, height, x, y + 1, seamless);
    const br = sampleGray(field, width, height, x + 1, y + 1, seamless);

    const gx = (-3 * tl + 3 * tr - 10 * ml + 10 * mr - 3 * bl + 3 * br) / 16;
    const gy = (-3 * tl - 10 * tc - 3 * tr + 3 * bl + 10 * bc + 3 * br) / 16;
    return [gx, gy];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [fgx, fgy] = scharrGrad(fine, x, y);
      const [mgx, mgy] = scharrGrad(macro, x, y);

      const gx = fgx * 0.55 + mgx * 0.45;
      const gy = fgy * 0.55 + mgy * 0.45;

      let nx = -gx * gain;
      let ny = gy * gain;

      const slopeMag = Math.hypot(nx, ny);
      if (slopeMag > 0.0001) {
        const cappedMag = 1.2 * Math.tanh(slopeMag / 1.2);
        const factor = cappedMag / slopeMag;
        nx *= factor;
        ny *= factor;
      }

      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const p = (y * width + x) * 4;
      out[p] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
      out[p + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
      out[p + 2] = Math.max(192, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
      out[p + 3] = 255;
    }
  }

  return out;
}

/**
 * Calibrates a grayscale Roughness map to guarantee physical realism:
 * - Strictly enforces monochrome luminance (R === G === B).
 * - For matte/textured/woven materials (`baselineRoughness >= 0.65`):
 *   1. If `albedoRgba` is provided, checks Pearson correlation between albedo luminance and
 *      roughness gray. When `corr > 0.60` (a classic desaturated-albedo photocopy where dark
 *      wood cracks/bark/crevices were mistakenly mapped to low glossy roughness values),
 *      automatically inverts the relative micro-variation so crevices/bark become the ROUGHEST
 *      near-white values (`~225–248`) and smooth plank faces sit around `baselineRoughness`.
 *   2. Enforces a physical matte floor so raw wood/plaster/fabric never shows wet-plastic gloss.
 */
export function calibrateRoughnessRgba(
  rgba: Uint8ClampedArray,
  finish: SurfaceFinish,
  baselineRoughness: number,
  albedoRgba?: Uint8ClampedArray
): void {
  const count = Math.floor(rgba.length / 4);
  if (count === 0) return;

  const roughGray = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    roughGray[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  }

  const isMatteClass =
    (finish === 'Matte' || finish === 'Textured' || finish === 'Woven') &&
    baselineRoughness >= 0.65;

  if (!isMatteClass) {
    for (let i = 0; i < count; i++) {
      const g = Math.max(0, Math.min(255, Math.round(roughGray[i])));
      const p = i * 4;
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = 255;
    }
    return;
  }

  // Detect desaturated-albedo photocopy bug on matte/rustic materials
  let isInvertedAlbedoCopy = false;
  if (albedoRgba && albedoRgba.length === rgba.length) {
    const step = Math.max(1, Math.floor(count / 16384));
    let sumA = 0;
    let sumR = 0;
    let n = 0;
    for (let i = 0; i < count; i += step) {
      const p = i * 4;
      const a = 0.2126 * albedoRgba[p] + 0.7152 * albedoRgba[p + 1] + 0.0722 * albedoRgba[p + 2];
      sumA += a;
      sumR += roughGray[i];
      n++;
    }
    if (n > 1) {
      const meanA = sumA / n;
      const meanR = sumR / n;
      let cov = 0;
      let varA = 0;
      let varR = 0;
      for (let i = 0; i < count; i += step) {
        const p = i * 4;
        const da =
          0.2126 * albedoRgba[p] + 0.7152 * albedoRgba[p + 1] + 0.0722 * albedoRgba[p + 2] - meanA;
        const dr = roughGray[i] - meanR;
        cov += da * dr;
        varA += da * da;
        varR += dr * dr;
      }
      const stdA = Math.sqrt(varA / n);
      const stdR = Math.sqrt(varR / n);
      const corr = stdA > 4 && stdR > 4 ? cov / (n * stdA * stdR) : 0;
      // Only treat as an albedo photocopy when there is meaningful brightness variation and strong +corr
      if (corr > 0.6 && stdA >= 12) {
        isInvertedAlbedoCopy = true;
      }
    }
  }

  const targetLow = Math.round(Math.max(0.58, baselineRoughness - 0.16) * 255);
  const targetHigh = 248;

  if (isInvertedAlbedoCopy) {
    // Invert relative variation so dark shadow cracks & rough bark become ROUGHEST (~230–248)
    // and lighter smooth wood faces sit cleanly around ~targetLow..baseline
    const hist = new Uint32Array(256);
    for (let i = 0; i < count; i++) {
      hist[Math.max(0, Math.min(255, Math.round(roughGray[i])))]++;
    }
    const pct = (frac: number): number => {
      const target = Math.floor(count * frac);
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= target) return v;
      }
      return 128;
    };
    const p02 = pct(0.02);
    const p98 = pct(0.98);
    const span = Math.max(16, p98 - p02);

    for (let i = 0; i < count; i++) {
      // Normalized 0 (darkest albedo/crack) -> 1 (brightest albedo/wood)
      const norm = Math.max(0, Math.min(1, (roughGray[i] - p02) / span));
      // Invert: norm=0 (crack/bark) -> targetHigh (248); norm=1 (smooth wood) -> targetLow (~168)
      const val = Math.round(targetHigh - norm * (targetHigh - targetLow));
      const p = i * 4;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
      rgba[p + 3] = 255;
    }
    return;
  }

  // Model generated proper roughness; softly lift any stray dark pixels above physical matte floor
  const minFloor = Math.round(Math.max(0.48, baselineRoughness - 0.28) * 255);
  for (let i = 0; i < count; i++) {
    let g = roughGray[i];
    if (g < minFloor) {
      g = minFloor + (g / Math.max(1, minFloor)) * 12;
    }
    const clamped = Math.max(minFloor, Math.min(250, Math.round(g)));
    const p = i * 4;
    rgba[p] = clamped;
    rgba[p + 1] = clamped;
    rgba[p + 2] = clamped;
    rgba[p + 3] = 255;
  }
}
