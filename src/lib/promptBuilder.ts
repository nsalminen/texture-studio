import {
  COLOR_FAMILIES,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
  type SamplePoint,
} from '../types/material';
import type { Locale } from '../types/settings';

export interface TexturePromptOptions {
  mode: 'initial' | 'redo' | 'refine' | 'recolor';
  width: number;
  height: number;
  seamless: boolean;
  samplePoint: SamplePoint | null;
  supplementalRequest?: string;
  targetHex?: string;
  locale?: Locale;
  /** Defaults to true on `initial`, false on `redo`/`refine`/`recolor` to keep iterations image-only. */
  includeMetadataJson?: boolean;
}

export function normalizeHexColor(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

function buildMetadataJsonInstructions(locale: Locale = 'en'): string {
  const languageDirective =
    locale === 'ko'
      ? `Write "suggestedName", "subMaterial", "primaryColor", "pattern", "renderHints.notes", and "description" in natural Korean interior-design terminology, while keeping "category", "colorFamily", "finish", "reflectivity", and "bumpStrength" strictly as the exact English enum values listed below.`
      : `Write all descriptive text fields in concise interior-design English.`;

  return `In your text response alongside the generated texture image, include a single valid JSON object inside a \`\`\`json code block describing the true physical architectural material (after de-lighting) using this exact schema. ${languageDirective}
{
  "suggestedName": "Concise 2-5 word interior design material name",
  "category": "One of: ${MATERIAL_CATEGORIES.join(' | ')}",
  "subMaterial": "Specific material subtype (e.g. White Oak, Calacatta Marble, Glazed Zellige Tile)",
  "primaryColor": "True unlit physical color name (not sunlit highlight color)",
  "colorFamily": "One of: ${COLOR_FAMILIES.join(' | ')}",
  "finish": "One of: ${SURFACE_FINISHES.join(' | ')}",
  "pattern": "Short pattern descriptor (e.g. Straight Grain, Subtle Veining, Stacked Ceramic Grid, Fine Weave)",
  "physicalScale": { "widthCm": 60, "heightCm": 60 },
  "renderHints": {
    "roughness": 0.65,
    "reflectivity": "Low | Medium | High",
    "bumpStrength": "None | Subtle | Moderate | Strong",
    "notes": "Brief 1-sentence tip for V-Ray / Enscape setup"
  },
  "tags": ["4 to 8 concise lowercase semantic tags covering color, material, style, and interior application"],
  "description": "One concise sentence describing the surface material."
}`;
}

export function buildTextureGenerationPrompt(options: TexturePromptOptions): string {
  const {
    mode,
    width,
    height,
    seamless,
    samplePoint,
    supplementalRequest,
    targetHex,
    locale = 'en',
    includeMetadataJson,
  } = options;
  const shouldIncludeJson = includeMetadataJson ?? mode === 'initial';
  const outputBlock = shouldIncludeJson
    ? buildMetadataJsonInstructions(locale)
    : 'OUTPUT: Return ONLY the diffuse texture map image with no text, annotations, or JSON.';
  const normalizedHex = normalizeHexColor(targetHex);

  const coordSummary = samplePoint
    ? samplePoint.region
      ? `the surface framed inside the blue rectangle centered around (${Math.round(
          samplePoint.x * 100
        )}% from left, ${Math.round(samplePoint.y * 100)}% from top)`
      : `the exact surface marked by the blue circular marker at (${Math.round(
          samplePoint.x * 100
        )}% from left, ${Math.round(samplePoint.y * 100)}% from top)`
    : 'the primary architectural material surface shown in the reference';

  const seamlessDirectives = seamless
    ? `- SEAMLESS TILING (CRITICAL): The texture MUST be strictly seamless and tileable edge-to-edge. The top edge must wrap continuously into the bottom edge, and the left edge must wrap continuously into the right edge, with zero visible seam lines, zero edge brightness shift, and uniform pattern rhythm across the entire tile.`
    : `- FULL-BLEED SLAB: Generate a full-bleed edge-to-edge architectural material panel with natural continuous surface character and zero borders, margins, or framing.`;

  const physicalDelightingRules = `
PHYSICAL DE-LIGHTING & REFLECTION REMOVAL (CRITICAL — INVERSE RENDERING FOR PBR ALBEDO):
Your output will be placed into a 3D renderer (SketchUp / V-Ray / Enscape) that simulates its own sunlight, shadows, and reflections dynamically. Therefore, you MUST recover the material's TRUE INTRINSIC BASE COLOR (ALBEDO) rather than copying lit photograph pixels:
1. ANALYZE FULL-ROOM LIGHTING FIRST: Study the entire interior in Image 1 to identify sunlight beams, window exposure falloff, overhead light hotspots, cast shadows, and neighboring reflective objects.
2. RECOVER TRUE UNLIT COLOR VALUE (NO SUNLIT WASHOUT): If the marked surface is struck by direct sunlight or bright window light, DO NOT output the washed-out, overly light pixel appearance at that spot. Instead, deduce the material's true, richer, deeper physical pigment (e.g., natural oak wood's true mid-tone depth rather than bleached sunbeam pixels) by referencing unlit/mid-tone areas of the same material elsewhere in Image 1. Likewise, if the point lies in shadow, restore its true mid-tone value.
3. COMPLETELY STRIP ENVIRONMENTAL REFLECTIONS & COLOR BOUNCE: For glossy, glazed, polished, or semi-reflective surfaces (such as glazed ceramic tile, porcelain, marble, lacquered wood, or metal), COMPLETELY REMOVE all reflections of the surrounding room—including warm brown/orange floor reflections cast onto wall tiles, window glare hotspots, furniture silhouettes, and adjacent-surface color bleed. Every tile or area must exhibit its pure, uniform, factory-finished intrinsic glaze and pigment evenly across the entire map.
4. ZERO BAKED GRADIENTS: Eliminate directional lighting ramps, corner vignetting, ambient occlusion gradients, and cast shadows. Every quadrant of the output must share identical neutral overcast studio illumination.
`.trim();

  const coreQualityRules = `
TECHNICAL SPECIFICATIONS FOR DIFFUSE / ALBEDO MAP:
- ORTHOGRAPHIC FLAT VIEW: Pure straight-on, 90-degree flat front/top-down surface capture. Zero perspective tilt, zero vanishing points, zero furniture edges or room boundaries.
- STRUCTURAL FIDELITY: Faithfully reproduce the real physical grain, veining, weave density, plank/tile proportions, grout line thickness, and micro-detail shown in the reference material.
${seamlessDirectives}
- TARGET OUTPUT FORMAT: Designed for a ${width}×${height} px diffuse texture map.
`.trim();

  const hexBlock = normalizedHex
    ? `\nEXACT HEX PIGMENT TARGET (${normalizedHex}):\nMatch the material's primary unlit intrinsic base pigment precisely to HEX ${normalizedHex} under neutral diffused lighting. Preserve authentic physical micro-variation, natural wood grain/veining contrast, textile weave shadows, and realistic neutral mortar/grout joints—do NOT flatten the texture into a uniform solid color block.`
    : '';

  const noteBlock = supplementalRequest?.trim()
    ? `\nDESIGNER SUPPLEMENTAL REQUEST:\n${supplementalRequest.trim()}\nPrioritize fulfilling this request while maintaining strict de-lit albedo accuracy and uniform studio lighting.`
    : '';

  if (mode === 'recolor') {
    return `You are a senior architectural visualization (ArchViz) PBR texture artist performing precision physical re-pigmentation for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUT PROVIDED:
- Image 1: The finalized, approved architectural diffuse texture map.

TASK:
Re-pigment Image 1 so the primary material base color matches HEX ${normalizedHex ?? '#D8CFC2'} with exact color fidelity while keeping the EXACT physical structure, plank/tile geometry, wood grain, mineral veining, weave threads, grout lines, and seamless edge alignment of Image 1 completely intact.
${hexBlock}${noteBlock}

${coreQualityRules}

${outputBlock}`;
  }

  if (mode === 'refine') {
    return `You are a senior architectural visualization (ArchViz) PBR texture artist producing physically accurate Diffuse/Albedo maps for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1: The current diffuse texture map to refine.
- Image 2 (if provided): Original full interior photo with the target surface marked at ${coordSummary} (use this to verify true unlit physical base color and diagnose any baked sunlight or room reflections to remove).
- Image 3 (if provided): Close-up detail crop of the original surface (use for fine grain, weave, and joint proportions only).

TASK:
Refine Image 1 into a cleaner, physically accurate, de-lit architectural diffuse texture map following the designer's supplemental request while staying faithful to the true underlying material.
${noteBlock}

${physicalDelightingRules}

${coreQualityRules}

${outputBlock}`;
  }

  const redoHint =
    mode === 'redo'
      ? '\nCreate a fresh, clean, physically faithful variation of this exact material.'
      : '';

  return `You are a senior architectural visualization (ArchViz) PBR texture artist producing physically accurate Diffuse/Albedo maps for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1: Full interior reference photo with ${coordSummary} marked by a blue circular marker (ignore the blue marker itself—never render blue rings or overlays). Use Image 1 to understand global scene lighting, compare sunlit vs. shaded areas of this material, and determine its TRUE unlit intrinsic base color and uniform glaze/pigment free of room reflections.
- Image 2: Unobstructed close-up detail crop around the marked surface. Use Image 2 strictly to match fine grain, veining, weave, tile joint scale, and micro-texture—DO NOT blindly copy overexposed sunlight or reflected floor/window tints from this crop.

TASK:
Synthesize a studio-grade, completely de-lit, reflection-free PBR diffuse texture map faithfully representing the TRUE physical material of the marked surface.${redoHint}
${hexBlock}${noteBlock}

${physicalDelightingRules}

${coreQualityRules}

${outputBlock}`;
}

export function computeUpscaledDimensions(
  currentWidth: number,
  currentHeight: number,
  targetLongEdge: 2048 | 4096
): { width: number; height: number } {
  const safeW = Math.max(64, currentWidth);
  const safeH = Math.max(64, currentHeight);
  const scale = targetLongEdge / Math.max(safeW, safeH);
  return {
    width: Math.max(64, Math.round(safeW * scale)),
    height: Math.max(64, Math.round(safeH * scale)),
  };
}

export function buildHeroUpscalePrompt(opts: {
  targetWidth: number;
  targetHeight: number;
  seamless: boolean;
  materialName: string;
}): string {
  const { targetWidth, targetHeight, seamless, materialName } = opts;
  return `You are a senior architectural visualization (ArchViz) texture specialist performing high-resolution material upscaling for close-up V-Ray and Enscape renders.

REFERENCE INPUT:
- Image 1: The finalized, approved diffuse/albedo texture map for "${materialName}".

TASK:
Upscale Image 1 to razor-sharp ${targetWidth}×${targetHeight} px resolution with authentic high-frequency micro-detail (crisp wood fibers and pores, fine mineral crystal structure, woven thread twist, clean tile glaze micro-texture, subtle grout grain).

STRICT PRESERVATION RULES:
- PRESERVE EXACT LAYOUT: Keep every plank joint, tile grid position, stone vein, knot, pattern repeat, and proportion in the EXACT same location as Image 1. Do NOT invent a new pattern or shift features.
- PRESERVE EXACT ALBEDO COLOR & FLAT LIGHTING: Keep identical color temperature, brightness, contrast, and completely uniform shadow-free diffuse illumination.
${
  seamless
    ? '- PRESERVE SEAMLESS TILING: Maintain strict edge-to-edge seamless wrapping across top/bottom and left/right borders.'
    : '- Preserve full-bleed edge-to-edge continuity.'
}
- Output ONLY the crisp upscaled diffuse texture map image.`;
}

export function buildSeamHealPrompt(opts: {
  width: number;
  height: number;
  materialName: string;
  category?: string;
  subMaterial?: string;
  finish?: string;
  pattern?: string;
}): string {
  const materialSummary = [
    opts.materialName,
    opts.subMaterial && opts.subMaterial !== opts.materialName ? opts.subMaterial : '',
    opts.category ?? '',
    opts.finish ? `${opts.finish} finish` : '',
    opts.pattern ? `${opts.pattern} pattern` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return `You are a senior architectural visualization (ArchViz) texture artist performing precision seamless tile healing for SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1 (BASE_IMAGE): A ${opts.width}×${opts.height} px orthographic diffuse/albedo texture (${materialSummary}) that has been toroidally rolled by 50% horizontally and 50% vertically. Because of this offset, the original tile borders now meet directly through the dead-center vertical and horizontal axes, forming a visible "+" seam cross.
- Image 2 (MASK): A strict binary mask matching Image 1's exact dimensions. WHITE pixels mark the narrow central "+" seam band to heal. BLACK pixels mark the locked untouched regions surrounding the cross.

TASK:
Inpaint ONLY inside the WHITE "+" mask region to completely erase both the vertical and horizontal seam discontinuities so the texture wraps invisibly across its edges when unrolled.

STRICT HEALING RULES:
1. HARD MASK BOUNDARY: Do NOT alter, shift, blur, recolor, or regenerate anything inside the BLACK locked outer regions. Match the boundary pixels where WHITE meets BLACK seamlessly so there is zero halo, color step, or blur transition.
2. NATURAL STRUCTURAL CONTINUITY: Smoothly reconnect broken wood grain fibers, plank joints, stone/marble mineral veins, ceramic tile grout lines, and textile weave threads straight across the center cross with authentic physical rhythm.
3. IDENTICAL ALBEDO & LIGHTING: Match the exact surrounding pigment, micro-grain sharpness, contrast, and flat neutral diffuse lighting of the locked regions. Introduce zero lighting gradients, shadows, or vignetting.
4. OUTPUT: Return ONLY the healed ${opts.width}×${opts.height} px diffuse texture image with no annotations or text.`;
}

export function buildFallbackTaggingPrompt(locale: Locale = 'en'): string {
  const languageNote =
    locale === 'ko'
      ? 'Write "suggestedName", "subMaterial", "primaryColor", "pattern", "renderHints.notes", and "description" in natural Korean interior-design terms, while keeping "category", "colorFamily", "finish", "reflectivity", and "bumpStrength" strictly as the exact English enum values below.'
      : '';

  return `Analyze this architectural diffuse texture map for an interior designer using SketchUp, V-Ray, and Enscape. ${languageNote}
Return ONLY valid JSON matching this schema:
{
  "suggestedName": "Concise 2-5 word material title",
  "category": "One of: ${MATERIAL_CATEGORIES.join(' | ')}",
  "subMaterial": "Specific material subtype",
  "primaryColor": "Descriptive interior design color name",
  "colorFamily": "One of: ${COLOR_FAMILIES.join(' | ')}",
  "finish": "One of: ${SURFACE_FINISHES.join(' | ')}",
  "pattern": "Short pattern descriptor",
  "physicalScale": { "widthCm": 60, "heightCm": 60 },
  "renderHints": {
    "roughness": 0.65,
    "reflectivity": "Low | Medium | High",
    "bumpStrength": "None | Subtle | Moderate | Strong",
    "notes": "Brief 1-sentence V-Ray / Enscape material setup tip"
  },
  "tags": ["4 to 8 concise lowercase semantic tags"],
  "description": "One concise sentence describing the surface."
}`;
}
