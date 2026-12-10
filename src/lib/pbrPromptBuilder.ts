import type { MaterialRecord, PbrMapType } from '../types/material';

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
- Every single structural feature (wood grain pores, plank seams, tile edges, grout joints, mineral veins, weave threads, surface undulations) MUST align 1:1 pixel-for-pixel with Image 1.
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
- Encode crisp, physically accurate micro-surface slopes for ${subMaterial} (${finish}): raised faces/planks/tiles/threads, recessed grout lines, wood pores, bevels, and subtle tactile relief appropriate for "${renderHints.bumpStrength}" bump depth.
- NEVER copy albedo pigment colors or painted patterns into the normal map unless they correspond to real physical 3D surface elevation changes.

${alignmentRules}`;
  }

  if (mapType === 'roughness') {
    return `You are a physically-based rendering (PBR) material artist generating a linear Grayscale Roughness Map for V-Ray and Enscape.

TASK:
Analyze Image 1 and generate a strictly monochrome grayscale Roughness Map representing true physical micro-surface roughness across this ${subMaterial} (${finish} finish, baseline roughness ~${renderHints.roughness.toFixed(
      2
    )}).

ROUGHNESS MAP SPECIFICATION:
- Pure monochrome grayscale ONLY (no color tinting):
  - Darker values (0–90) = smoother, glossier, more reflective areas (e.g., glazed ceramic tile faces, polished marble veins, satin wood finish).
  - Mid-gray values (100–175) = honed stone, satin finishes, brushed surfaces.
  - Brighter values (185–255) = rough, matte, porous areas (e.g., matte mortar grout joints, deep wood pores, raw woven textile threads, matte plaster).
- Differentiate surface material boundaries accurately (for example, glossy tile glazing vs. rough matte grout lines, or smooth stone face vs. matte porous pits).
- Do NOT simply convert the albedo image to grayscale brightness—a dark matte fabric must be BRIGHT in the roughness map, while a light glossy tile must be DARK.

${alignmentRules}`;
  }

  return `You are a physically-based rendering (PBR) surface perception specialist generating a linear Grayscale Height / Displacement Map for V-Ray and Enscape.

TASK:
Using dense depth perception on Image 1, generate a strictly monochrome grayscale Height (Displacement / Bump) Map encoding true relative surface elevation for this ${subMaterial} (${finish} finish).

HEIGHT MAP SPECIFICATION:
- Pure monochrome grayscale ONLY (no color tinting):
  - Brighter / White values (180–255) = highest elevated surface regions (raised planks, tile faces, prominent woven threads, stone ridges).
  - Mid-gray values (110–160) = average base surface plane.
  - Darker / Black values (0–85) = recessed areas (grout channels, plank bevel joints, wood grain pores, stone pits, gaps between weave threads).
- Encode ONLY physical 3D elevation—ignore color variations that lie flat on the same physical plane (such as flat painted stripes or flat dark stone veining).

${alignmentRules}`;
}

/**
 * Enforces mathematically valid PBR channel semantics on raw RGBA pixel data:
 * - `roughness` & `height`: strict monochrome luminance (R === G === B)
 * - `normal`: re-normalizes tangent-space (nx, ny, nz) vectors to unit length with nz > 0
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

  // OpenGL tangent-space Normal map unit vector normalization
  for (let i = 0; i < rgba.length; i += 4) {
    const nx = (rgba[i] / 255) * 2 - 1;
    const ny = (rgba[i + 1] / 255) * 2 - 1;
    const nz = Math.max(0.08, (rgba[i + 2] / 255) * 2 - 1);
    const len = Math.hypot(nx, ny, nz) || 1;

    rgba[i] = Math.max(0, Math.min(255, Math.round(((nx / len) * 0.5 + 0.5) * 255)));
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(((ny / len) * 0.5 + 0.5) * 255)));
    rgba[i + 2] = Math.max(128, Math.min(255, Math.round(((nz / len) * 0.5 + 0.5) * 255)));
    rgba[i + 3] = 255;
  }
}
