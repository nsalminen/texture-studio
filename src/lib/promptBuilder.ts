import {
  COLOR_FAMILIES,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
  type PhysicalScale,
  type SamplePoint,
} from '../types/material';
import type { Locale } from '../types/settings';

export interface TexturePromptOptions {
  mode: 'initial' | 'redo' | 'refine' | 'recolor' | 'expand' | 'variation';
  width: number;
  height: number;
  seamless: boolean;
  samplePoint: SamplePoint | null;
  supplementalRequest?: string;
  targetHex?: string;
  /** Optional explicit real-world surface footprint in cm. */
  physicalScale?: PhysicalScale;
  /** Expansion multiplier (`1.5`, `2`, `3`) used when `mode === 'expand'`. */
  expandFactor?: number;
  locale?: Locale;
  /** Defaults to true on `initial`, false on iterations to keep them image-only. */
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

function buildMetadataJsonInstructions(
  locale: Locale = 'en',
  physicalScale?: PhysicalScale
): string {
  const languageDirective =
    locale === 'ko'
      ? `Write "suggestedName", "subMaterial", "primaryColor", "pattern", "renderHints.notes", and "description" in natural Korean interior-design terminology, while keeping "category", "colorFamily", "finish", "reflectivity", and "bumpStrength" strictly as the exact English enum values listed below.`
      : `Write all descriptive text fields in concise interior-design English.`;

  const scaleExample = physicalScale
    ? `{ "widthCm": ${physicalScale.widthCm}, "heightCm": ${physicalScale.heightCm} }`
    : `{ "widthCm": 60, "heightCm": 60 }`;

  return `In your text response alongside the generated texture image, include a single valid JSON object inside a \`\`\`json code block describing the true physical architectural material (after de-lighting) using this exact schema. ${languageDirective}
{
  "suggestedName": "Concise 2-5 word interior design material name",
  "category": "One of: ${MATERIAL_CATEGORIES.join(' | ')}",
  "subMaterial": "Specific material subtype (e.g. White Oak, Calacatta Marble, Glazed Zellige Tile)",
  "primaryColor": "True unlit physical color name (not sunlit highlight color)",
  "colorFamily": "One of: ${COLOR_FAMILIES.join(' | ')}",
  "finish": "One of: ${SURFACE_FINISHES.join(' | ')}",
  "pattern": "Short pattern descriptor (e.g. Straight Grain, Subtle Veining, Stacked Ceramic Grid, Fine Weave)",
  "physicalScale": ${scaleExample},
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

function formatScaleDualUnit(scale: PhysicalScale): string {
  const wIn = (scale.widthCm / 2.54).toFixed(1);
  const hIn = (scale.heightCm / 2.54).toFixed(1);
  return `${scale.widthCm} × ${scale.heightCm} cm (approx. ${wIn} × ${hIn} in)`;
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
    physicalScale,
    expandFactor,
    locale = 'en',
    includeMetadataJson,
  } = options;
  const shouldIncludeJson = includeMetadataJson ?? mode === 'initial';
  const outputBlock = shouldIncludeJson
    ? buildMetadataJsonInstructions(locale, physicalScale)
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
    ? `- SEAMLESS TILING (CRITICAL): The texture MUST be strictly seamless and tileable edge-to-edge. The top edge must wrap continuously into the bottom edge, and the left edge must wrap continuously into the right edge, with zero visible seam lines, zero edge brightness shift, zero repeating bright/dark bands, and uniform pattern rhythm across the entire tile.
- WHOLE-UNIT EDGE ALIGNMENT (PLANKS, SLATS & TILES): For linear plank flooring, wood wall paneling, stacked ceramic tiles, or masonry, fit an EXACT INTEGER number of complete full-width planks or tiles border-to-border so the outer tile borders land cleanly on natural plank grooves or mortar joints—NEVER leave unmatched partial cut sliver planks on opposite edges.`
    : `- FULL-BLEED SLAB: Generate a full-bleed edge-to-edge architectural material panel with natural continuous surface character and zero borders, margins, or framing.`;

  const physicalDelightingRules = `
PHYSICAL DE-LIGHTING & REFLECTION REMOVAL (CRITICAL — INVERSE RENDERING FOR PBR ALBEDO):
Your output will be placed into a 3D renderer (SketchUp / V-Ray / Enscape) that simulates its own sunlight, shadows, and reflections dynamically. Therefore, you MUST recover the material's TRUE INTRINSIC BASE COLOR (ALBEDO) rather than copying lit photograph pixels:
1. ANALYZE FULL-ROOM LIGHTING FIRST: Study the entire interior in Image 1 to identify sunlight beams, window exposure falloff, overhead light hotspots, cast shadows, and neighboring reflective objects.
2. RECOVER TRUE UNLIT COLOR VALUE (NO SUNLIT WASHOUT): If the marked surface is struck by direct sunlight or bright window light, DO NOT output the washed-out, overly light pixel appearance at that spot. Instead, deduce the material's true, richer, deeper physical pigment (e.g., natural oak wood's true mid-tone depth rather than bleached sunbeam pixels) by referencing unlit/mid-tone areas of the same material elsewhere in Image 1. Likewise, if the point lies in shadow, restore its true mid-tone value.
3. COMPLETELY STRIP ENVIRONMENTAL REFLECTIONS & COLOR BOUNCE: For glossy, glazed, polished, or semi-reflective surfaces (such as glazed ceramic tile, porcelain, marble, lacquered wood, or metal), COMPLETELY REMOVE all reflections of the surrounding room—including warm brown/orange floor reflections cast onto wall tiles, window glare hotspots, furniture silhouettes, and adjacent-surface color bleed. Every tile or area must exhibit its pure, uniform, factory-finished intrinsic glaze and pigment evenly across the entire map.
4. ZERO BAKED GRADIENTS OR LIGHT/SHADE STREAKS: Eliminate all directional lighting ramps, sunlight shafts, window glare streaks, shadow bands, corner vignetting, ambient occlusion gradients, and darker borders. Every quadrant and all four edges of the output MUST share identical, flat, shadow-free overcast studio illumination so large tiled walls and floors never show repeating light or dark streaks.
`.trim();

  const rectificationRule =
    '- ORTHOGRAPHIC FLAT VIEW & PERSPECTIVE RECTIFICATION (CRITICAL): Output MUST be a pure straight-on, 90-degree flat front/top-down orthographic capture. Even if the reference photo shows the material at an oblique angle, foreshortened wall, perspective-converging floor, or slanted ceiling, completely rectify and un-tilt the surface. Align all horizontal and vertical architectural features—wood planks, boards, wood grain direction, tile grids, grout joints, brick courses, and fabric weave threads—strictly parallel (0°) or perpendicular (90°) to the image borders (never slanted, skewed, or converging), EXCEPT where the pattern itself is inherently geometric diagonal (such as herringbone or chevron). Zero vanishing points, zero furniture edges, zero room boundaries.';

  const structuralRule =
    mode === 'refine'
      ? '- STRUCTURAL & LAYOUT ADAPTATION: If the designer request specifies a layout, plank/tile format, joint change, orientation fix, or pattern change (e.g., converting continuous wood into staggered planks, removing plank seams into a single continuous surface, changing tile layout, or straightening slanted grain), FULLY OBEY that structural transformation while faithfully keeping the material’s species, pigment, authentic grain texture, and micro-detail. For aspects not changed by the request, preserve Image 1’s proportions and fine detail.'
      : '- STRUCTURAL FIDELITY: Faithfully reproduce the real physical grain, veining, weave density, plank/tile proportions, grout line thickness, and micro-detail shown in the reference material.';

  const coreQualityRules = `
TECHNICAL SPECIFICATIONS FOR DIFFUSE / ALBEDO MAP:
${rectificationRule}
${structuralRule}
${seamlessDirectives}
- TARGET OUTPUT FORMAT: Designed for a ${width}×${height} px diffuse texture map.
`.trim();

  const scaleBlock = physicalScale
    ? `\nPHYSICAL SURFACE COVERAGE (REAL-WORLD SCALE):\nThis tile MUST depict a continuous ${formatScaleDualUnit(physicalScale)} real-world architectural surface footprint. Scale every physical feature—plank widths, board lengths, tile dimensions, stone slabs, veining sweep, and weave density—realistically for this full ${physicalScale.widthCm} × ${physicalScale.heightCm} cm area. Even if the sampled region in the reference photo is small, synthesize and extrapolate natural material continuity to fill the entire requested surface area rather than zooming into a tiny patch.`
    : '';

  const hexBlock = normalizedHex
    ? `\nEXACT HEX PIGMENT TARGET (${normalizedHex}):\nMatch the material's primary unlit intrinsic base pigment precisely to HEX ${normalizedHex} under neutral diffused lighting. Preserve authentic physical micro-variation, natural wood grain/veining contrast, textile weave shadows, and realistic neutral mortar/grout joints—do NOT flatten the texture into a uniform solid color block.`
    : '';

  const noteBlock = supplementalRequest?.trim()
    ? `\nDESIGNER SUPPLEMENTAL REQUEST:\n${supplementalRequest.trim()}\nPrioritize fulfilling this request while maintaining strict de-lit albedo accuracy, orthographic axis alignment, and uniform streak-free studio lighting.`
    : '';

  if (mode === 'expand') {
    const factorLabel = expandFactor ? `${expandFactor}×` : '2×';
    const targetAreaNote = physicalScale
      ? ` The expanded full canvas MUST depict a continuous ${formatScaleDualUnit(physicalScale)} real-world surface area.`
      : '';

    return `You are a senior architectural visualization (ArchViz) PBR texture artist performing scale-anchored seamless surface expansion (outpainting) for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1 (BASE_IMAGE): A ${width}×${height} px canvas containing the approved reference material scaled down into the center to lock its exact real-world feature scale, surrounded by a neutral expansion margin.
- Image 2 (MASK): A strict binary mask matching Image 1's exact pixel dimensions. BLACK pixels lock the interior core of the centered reference tile; WHITE pixels mark the surrounding expansion frame to synthesize.

TASK:
Seamlessly expand and outpaint ONLY the WHITE outer frame around the locked centered tile so the complete ${width}×${height} px texture depicts a ${factorLabel} wider and taller real-world surface area with matching physical scale.${targetAreaNote}
${noteBlock}

STRICT EXPANSION RULES:
1. LOCKED CENTER SCALE & SEAMLESS FUSION: Keep the BLACK centered reference core completely intact with zero drift, and fuse the BLACK/WHITE boundary invisibly with zero visible rectangular border, seam, blur halo, or feature-size jump.
2. CONSISTENT REAL-WORLD FEATURE SCALE: Maintain the EXACT physical plank width, wood grain density, tile grid size, grout thickness, stone veining sweep, and weave pitch of the centered reference across the entire expanded canvas.
3. RICH ORGANIC CONTINUITY (NO CLONING): Synthesize fresh, natural architectural continuation—new wood planks, varied cathedral grain, unique mineral veins, and organic surface detail—never mirror, stamp, or copy-paste the centered patch.
4. FLAT STREAK-FREE ALBEDO & AXIS ALIGNMENT: Match the exact unlit pigment, contrast, and flat overcast studio illumination of the center tile across all four quadrants and edges—introduce zero light/shade streaks, vignetting, or perspective slant.
${seamlessDirectives}
${outputBlock}`;
  }

  if (mode === 'variation') {
    const areaHint = physicalScale
      ? ` Maintain the exact same real-world physical surface coverage (${formatScaleDualUnit(physicalScale)}) and feature scale as Image 1.`
      : '';

    return `You are a senior architectural visualization (ArchViz) PBR texture artist creating an authentic batch variation of an approved architectural material for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUT PROVIDED:
- Image 1: The approved reference diffuse/albedo texture map.

TASK:
Generate a brand-new, completely distinct physical variation from the EXACT SAME material batch (same wood species, stone quarry block, tile lot, or fabric dye lot) as Image 1.${areaHint}
${noteBlock}

STRICT VARIATION RULES:
1. IDENTICAL MATERIAL IDENTITY: Match Image 1's exact true unlit base pigment, color temperature, tonal contrast, surface finish, micro-texture sharpness, plank/tile dimensions, and joint width so both materials look 100% cohesive side-by-side in the same interior render.
2. COMPLETELY NEW ORGANIC LAYOUT (ZERO CLONING): Synthesize a fresh, independent arrangement of wood grain fibers, knots, plank sequence, stone veins, mineral flecks, or glaze variations. Do NOT copy, shift, mirror, or reuse specific knots, prominent veins, or recognizable landmarks from Image 1.
3. FLAT STREAK-FREE ALBEDO: Keep perfectly uniform, shadow-free overcast studio illumination across all four quadrants and edges—zero sunlight bands, dark edge shading, or baked reflections.
${coreQualityRules}

${outputBlock}`;
  }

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
    return `You are a senior architectural visualization (ArchViz) PBR texture artist editing and refining physically accurate Diffuse/Albedo maps for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1: The current active diffuse texture map to refine or structurally transform.
- Image 2 (if provided): Original full interior photo with the target surface marked at ${coordSummary} (use ONLY as species/pigment context to verify true unlit color and diagnose baked sunlight or room reflections—NEVER let Image 2 override structural or layout edits requested by the designer below).
- Image 3 (if provided): Close-up detail crop of the original surface (use for authentic material micro-grain and surface character only).

TASK:
Refine or transform Image 1 into a clean, physically accurate, orthographic, de-lit architectural diffuse texture map following the designer's request below while keeping the material's true underlying species, color accuracy, and uniform studio lighting intact.
${noteBlock}${scaleBlock}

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
- Image 2: Unobstructed close-up detail crop around the marked surface. Use Image 2 strictly to match fine grain, veining, weave, tile joint scale, and micro-texture—DO NOT blindly copy overexposed sunlight, perspective slant, or reflected floor/window tints from this crop.

TASK:
Synthesize a studio-grade, completely de-lit, reflection-free, axis-aligned orthographic PBR diffuse texture map faithfully representing the TRUE physical material of the marked surface.${redoHint}
${scaleBlock}${hexBlock}${noteBlock}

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
  axisMode?: 'cross' | 'horizontal' | 'vertical';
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

  const axisMode = opts.axisMode ?? 'cross';
  const rollDesc =
    axisMode === 'horizontal'
      ? 'toroidally rolled by 50% vertically so the original top and bottom borders now meet directly across the dead-center horizontal axis, forming a visible horizontal seam line (vertical plank/tile joints are already aligned—do NOT shift them)'
      : axisMode === 'vertical'
        ? 'toroidally rolled by 50% horizontally so the original left and right borders now meet directly down the dead-center vertical axis, forming a visible vertical seam line (horizontal plank/tile joints are already aligned—do NOT shift them)'
        : 'toroidally rolled by 50% horizontally and 50% vertically. Because of this offset, the original tile borders now meet directly through the dead-center vertical and horizontal axes, forming a visible "+" seam cross';

  const bandLabel =
    axisMode === 'horizontal'
      ? 'central horizontal seam band'
      : axisMode === 'vertical'
        ? 'central vertical seam band'
        : 'central "+" seam band';

  return `You are a senior architectural visualization (ArchViz) texture artist performing precision seamless tile healing for SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1 (BASE_IMAGE): A ${opts.width}×${opts.height} px orthographic diffuse/albedo texture (${materialSummary}) that has been lighting-balanced and ${rollDesc}.
- Image 2 (MASK): A strict binary mask matching Image 1's exact pixel dimensions. WHITE pixels mark the ${bandLabel} to heal. BLACK pixels mark the locked untouched regions outside the band.

TASK:
Inpaint ONLY inside the WHITE mask region to completely erase the seam discontinuity so the texture wraps invisibly across its edges when unrolled.

STRICT HEALING RULES:
1. HARD MASK BOUNDARY: Do NOT alter, shift, blur, recolor, or regenerate anything inside the BLACK locked outer regions. Match the boundary pixels where WHITE meets BLACK seamlessly so there is zero halo, color step, double-exposure blur, or transition line.
2. NATURAL STRUCTURAL CONTINUITY: Smoothly bridge and reconnect broken wood grain fibers, plank joints, stone/marble mineral veins, ceramic tile grout lines, and textile weave threads naturally across the entire WHITE band with authentic architectural rhythm.
3. IDENTICAL ALBEDO & ZERO LIGHT STREAKS: Match the exact surrounding pigment, micro-grain sharpness, contrast, and flat neutral diffuse lighting of the locked regions. Introduce zero lighting gradients, bright/dark streaks, shadows, or vignetting.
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
