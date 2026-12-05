import {
  COLOR_FAMILIES,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
  type SamplePoint,
} from '../types/material';

export interface TexturePromptOptions {
  mode: 'initial' | 'redo' | 'refine';
  width: number;
  height: number;
  seamless: boolean;
  samplePoint: SamplePoint | null;
  supplementalRequest?: string;
}

const METADATA_JSON_INSTRUCTIONS = `
In your text response alongside the generated texture image, include a single valid JSON object inside a \`\`\`json code block describing the generated architectural material using this exact schema:
{
  "suggestedName": "Concise 2-5 word interior design material name (e.g. Honed Warm Beige Travertine, Rift-Cut Natural White Oak)",
  "category": "One of: ${MATERIAL_CATEGORIES.join(' | ')}",
  "subMaterial": "Specific material subtype (e.g. White Oak, Calacatta Marble, Boucle Linen, Zellige Ceramic)",
  "primaryColor": "Descriptive interior color name (e.g. Warm Oat Beige, Smoked Walnut, Chalk White)",
  "colorFamily": "One of: ${COLOR_FAMILIES.join(' | ')}",
  "finish": "One of: ${SURFACE_FINISHES.join(' | ')}",
  "pattern": "Short pattern descriptor (e.g. Straight Grain, Subtle Veining, Fine Basketweave, Herringbone, Terrazzo Speckle, Solid)",
  "physicalScale": { "widthCm": 60, "heightCm": 60 },
  "renderHints": {
    "roughness": 0.65,
    "reflectivity": "Low | Medium | High",
    "bumpStrength": "None | Subtle | Moderate | Strong",
    "notes": "Brief 1-sentence tip for V-Ray / Enscape setup"
  },
  "tags": ["4 to 8 concise lowercase semantic tags covering color, material, style, and interior application"],
  "description": "One concise sentence describing the surface material."
}`.trim();

export function buildTextureGenerationPrompt(options: TexturePromptOptions): string {
  const { mode, width, height, seamless, samplePoint, supplementalRequest } = options;

  const coordSummary = samplePoint
    ? samplePoint.region
      ? `the surface framed inside the vermilion rectangle centered around (${Math.round(
          samplePoint.x * 100
        )}% from left, ${Math.round(samplePoint.y * 100)}% from top)`
      : `the exact surface marked by the vermilion target reticle at (${Math.round(
          samplePoint.x * 100
        )}% from left, ${Math.round(samplePoint.y * 100)}% from top)`
    : 'the primary architectural material surface shown in the reference';

  const seamlessDirectives = seamless
    ? `- SEAMLESS TILING (CRITICAL): The texture MUST be strictly seamless and tileable edge-to-edge. The top edge must align seamlessly with the bottom edge, and the left edge must align seamlessly with the right edge, with zero visible seam lines, zero edge darkening, and balanced uniform density so it tiles cleanly in SketchUp, V-Ray, and Enscape without obvious repeating grid artifacts.`
    : `- FULL-BLEED SLAB: Generate a full-bleed edge-to-edge architectural material panel with natural continuous surface character and zero borders, margins, or framing.`;

  const coreQualityRules = `
TECHNICAL REQUIREMENTS FOR SKETCHUP / V-RAY / ENSCAPE DIFFUSE MAP:
- ORTHOGRAPHIC FLAT VIEW: Pure straight-on, 90-degree flat front/top-down surface capture. Zero perspective foreshortening, zero camera tilt, zero furniture edges, shadows of objects, or surrounding room elements.
- UNIFORM ALBEDO LIGHTING: Completely even, neutral, diffused studio illumination across the entire frame. Remove directional cast shadows, glossy glare hotspots, window reflections, and lens vignetting so the diffuse map renders accurately under V-Ray and Enscape lighting.
- MATERIAL FIDELITY: Faithfully match the exact hue, undertone, grain/vein/weave scale, grout/plank rhythm, and micro-texture of the reference material.
${seamlessDirectives}
- TARGET OUTPUT ASPECT & PROPORTION: Designed for a ${width}×${height} px diffuse texture map.
`.trim();

  const noteBlock = supplementalRequest?.trim()
    ? `\nDESIGNER SUPPLEMENTAL REQUEST:\n${supplementalRequest.trim()}\nPrioritize fulfilling this request while preserving architectural realism and flat diffuse lighting.`
    : '';

  if (mode === 'refine') {
    return `You are an expert architectural visualization (ArchViz) texture artist preparing a PBR Diffuse/Albedo map for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1: The current diffuse texture map to refine.
- Image 2 (if provided): Original interior reference photo with the target material marked at ${coordSummary}.
- Image 3 (if provided): Unobstructed close-up crop of the original reference material.

TASK:
Refine Image 1 into an improved, faithful architectural diffuse texture map according to the designer's supplemental request while remaining true to the original reference material.
${noteBlock}

${coreQualityRules}

${METADATA_JSON_INSTRUCTIONS}`;
  }

  const redoHint =
    mode === 'redo'
      ? '\nCreate a fresh, clean, high-fidelity variation of this exact surface material.'
      : '';

  return `You are an expert architectural visualization (ArchViz) texture artist preparing a PBR Diffuse/Albedo map for interior designers using SketchUp, V-Ray, and Enscape.

REFERENCE INPUTS PROVIDED:
- Image 1: Interior reference photo with ${coordSummary} marked by a vermilion reticle (ignore the reticle itself—never draw red lines or markers in the output).
- Image 2: Unobstructed close-up crop of that exact surface showing its true color, grain, weave, and micro-detail.

TASK:
Extract and synthesize a clean, high-resolution, studio-grade architectural diffuse texture image faithfully reproducing ONLY the marked surface material.${redoHint}
${noteBlock}

${coreQualityRules}

${METADATA_JSON_INSTRUCTIONS}`;
}

export function buildFallbackTaggingPrompt(): string {
  return `Analyze this architectural diffuse texture map for an interior designer using SketchUp, V-Ray, and Enscape.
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
