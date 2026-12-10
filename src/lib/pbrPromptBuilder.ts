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
- Encode smooth, physically accurate micro-surface slopes for ${subMaterial} (${finish}): raised faces/planks/tiles/threads, recessed grout lines, wood pores, bevels, and subtle tactile relief appropriate for "${renderHints.bumpStrength}" bump depth.
- NEVER copy albedo pigment colors or painted patterns into the normal map unless they correspond to real physical 3D surface elevation changes.

${alignmentRules}`;
  }

  if (mapType === 'roughness') {
    const targetByte = Math.round(Math.max(0.08, Math.min(0.95, renderHints.roughness)) * 255);
    return `You are a physically-based rendering (PBR) material artist generating a linear Grayscale Roughness Map for V-Ray and Enscape.

TASK:
Analyze Image 1 and generate a strictly monochrome grayscale Roughness Map representing true physical micro-surface roughness across this ${subMaterial} (${finish} finish, average roughness ~${renderHints.roughness.toFixed(
      2
    )}, centered around gray value ~${targetByte}/255).

ROUGHNESS MAP SPECIFICATION:
- Pure monochrome grayscale ONLY (no color tinting):
  - Darker values (20–95) = smoother, glossier, more reflective areas (e.g., glazed ceramic tile faces, polished marble veins, satin lacquer).
  - Mid-gray values (105–175) = honed stone, satin finishes, brushed metal or worn smooth timber.
  - Brighter values (180–245) = rough, matte, porous areas (e.g., raw aged wood, matte mortar grout joints, deep wood pores, rough bark, raw woven textile threads, matte plaster).
- Differentiate surface material boundaries accurately (for example, glossy tile glazing vs. rough matte grout lines, or slightly worn wood grain vs. rough unfinished bark/recesses).
- CRITICAL: Do NOT invert or copy albedo luminance—a dark matte wood knot, dark bark, or dark fabric is ROUGH and MUST stay BRIGHT gray (190–245), NOT black/glossy.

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
 * - `normal`: re-normalizes tangent-space (nx, ny, nz) vectors to unit length with healthy nz >= 0.35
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

  // OpenGL tangent-space Normal map unit vector normalization with safe positive Z floor
  for (let i = 0; i < rgba.length; i += 4) {
    const nx = (rgba[i] / 255) * 2 - 1;
    const ny = (rgba[i + 1] / 255) * 2 - 1;
    const nz = Math.max(0.35, (rgba[i + 2] / 255) * 2 - 1);
    const len = Math.hypot(nx, ny, nz) || 1;

    rgba[i] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
    rgba[i + 2] = Math.max(128, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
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
 * rough bark, deep joints) never blow out into harsh 0–255 binary spikes in V-Ray / Enscape:
 * - Converts to clean monochrome luminance
 * - Applies a subtle 1-pass binomial denoise to remove 1px halo ringing
 * - Re-centers gently around neutral mid-gray (128) and softly compresses extreme dynamic range
 *   only when it exceeds the architectural relief ceiling for `bumpStrength` (leaving already-subtle
 *   materials like plaster untouched in contrast).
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

  // Compute histogram percentiles (2nd, 50th, 98th) in O(N)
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
  // Only compress when the generated height map is overly intense; never over-amplify flat plaster
  const scale = halfSpread > maxHalfRange ? maxHalfRange / halfSpread : 1.0;

  // Gently recenter median toward neutral 128 so displacement doesn't offset the whole surface plane
  const centerShift = 128 - p50;
  const maxAllowedOffset = maxHalfRange + 12;

  for (let i = 0; i < count; i++) {
    const centered = (smoothed[i] - p50) * scale;
    // Soft knee keeps extreme outliers smoothly inside architectural displacement bounds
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
 * Derives a mathematically exact, pixel-aligned OpenGL (+Y green up) tangent-space Normal Map
 * directly from a calibrated grayscale Height RGBA buffer using multi-scale Scharr 3×3 derivatives.
 * - Guarantees 100% sub-pixel alignment with Height & Albedo
 * - Guarantees valid OpenGL (+Y up, +X right, +Z out) unit vectors with zero black grazing artifacts
 * - Wraps toroidally across all 4 borders when `seamless === true`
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

  // Macro bevel field (3 passes of binomial blur captures clean plank bevels & rafter steps)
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

    // Normalized Scharr 3×3 kernel (sum of positive weights = 16 -> derivative scale = 1/32 * 2)
    const gx = (-3 * tl + 3 * tr - 10 * ml + 10 * mr - 3 * bl + 3 * br) / 16;
    const gy = (-3 * tl - 10 * tc - 3 * tr + 3 * bl + 10 * bc + 3 * br) / 16;
    return [gx, gy];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [fgx, fgy] = scharrGrad(fine, x, y);
      const [mgx, mgy] = scharrGrad(macro, x, y);

      // Blend crisp fine grain detail (55%) with smooth macro architectural relief (45%)
      const gx = fgx * 0.55 + mgx * 0.45;
      const gy = fgy * 0.55 + mgy * 0.45;

      // OpenGL tangent-space convention (+X right, +Y up):
      // Rising left->right (gx > 0) faces LEFT (-X), rising top->bottom (gy > 0) faces UP (+Y)
      let nx = -gx * gain;
      let ny = gy * gain;

      // Smoothly cap steepness so grazing angles never invert or render black artifacts (nz >= ~0.62)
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
      out[p + 2] = Math.max(128, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
      out[p + 3] = 255;
    }
  }

  return out;
}

/**
 * Calibrates a grayscale Roughness map to prevent matte/rustic surfaces from accidentally
 * receiving mirror-glossy dark spots (e.g. dark wood knots or weathered bark mistaken for gloss).
 */
export function calibrateRoughnessRgba(
  rgba: Uint8ClampedArray,
  finish: SurfaceFinish,
  baselineRoughness: number
): void {
  const isMatteClass =
    (finish === 'Matte' || finish === 'Textured' || finish === 'Woven') &&
    baselineRoughness >= 0.65;

  const minFloor = isMatteClass
    ? Math.round(Math.max(0.38, baselineRoughness - 0.32) * 255)
    : 0;

  for (let i = 0; i < rgba.length; i += 4) {
    let gray = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    if (minFloor > 0) {
      // Smoothly remap [0..255] -> [minFloor..250] preserving relative matte variation
      gray = Math.round(minFloor + (gray / 255) * (250 - minFloor));
    }
    rgba[i] = gray;
    rgba[i + 1] = gray;
    rgba[i + 2] = gray;
    rgba[i + 3] = 255;
  }
}
