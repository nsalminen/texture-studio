import { describe, expect, it } from 'vitest';
import { parseMaterialMetadata } from '../metadataParser';
import {
  buildHeroUpscalePrompt,
  buildSeamHealPrompt,
  buildTextureGenerationPrompt,
  computeUpscaledDimensions,
  normalizeHexColor,
} from '../promptBuilder';
import {
  classifyHexToColorFamily,
  computePbrDimensions,
  quantizeRgbSamplesToHexes,
  selectNanoBananaImageConfig,
} from '../textureResampler';
import {
  DEFAULT_STUDIO_SETTINGS,
  RESOLUTION_TIERS,
  snapToResolutionTierPx,
} from '../../types/settings';

describe('Nano Banana prompt builder, resampler & metadata parser', () => {
  it('maps requested texture pixel sizes to cost-optimal Nano Banana imageConfig using guarded megapixel buckets', () => {
    expect(selectNanoBananaImageConfig(1000, 1000)).toEqual({
      aspectRatio: '1:1',
      imageSize: '1K',
    });
    expect(selectNanoBananaImageConfig(1024, 1024)).toEqual({
      aspectRatio: '1:1',
      imageSize: '1K',
    });
    // Non-square ~1 MP sizes stay in the 1K tier instead of jumping to 2K
    expect(selectNanoBananaImageConfig(1344, 768)).toEqual({
      aspectRatio: '16:9',
      imageSize: '1K',
    });
    expect(selectNanoBananaImageConfig(1152, 864)).toEqual({
      aspectRatio: '4:3',
      imageSize: '1K',
    });
    // Extreme strips >1600px long edge still upgrade to 2K to avoid stretching
    expect(selectNanoBananaImageConfig(2048, 512)).toEqual({
      aspectRatio: '21:9',
      imageSize: '2K',
    });
    expect(selectNanoBananaImageConfig(2048, 2048)).toEqual({
      aspectRatio: '1:1',
      imageSize: '2K',
    });
    expect(selectNanoBananaImageConfig(2304, 1728)).toEqual({
      aspectRatio: '4:3',
      imageSize: '2K',
    });
    expect(selectNanoBananaImageConfig(3072, 3072)).toEqual({
      aspectRatio: '1:1',
      imageSize: '4K',
    });
    expect(selectNanoBananaImageConfig(4096, 4096)).toEqual({
      aspectRatio: '1:1',
      imageSize: '4K',
    });
    expect(selectNanoBananaImageConfig(1600, 900)).toEqual({
      aspectRatio: '16:9',
      imageSize: '2K',
    });
    expect(selectNanoBananaImageConfig(800, 1000)).toEqual({
      aspectRatio: '4:5',
      imageSize: '1K',
    });
  });

  it('exposes native 1K/2K/4K resolution tiers and Balanced default thinking depth', () => {
    expect(RESOLUTION_TIERS.map((t) => t.label)).toEqual(['1K', '2K', '4K']);
    expect(snapToResolutionTierPx(1000)).toBe(1024);
    expect(snapToResolutionTierPx(3072)).toBe(2048);
    expect(snapToResolutionTierPx(4096)).toBe(4096);
    expect(DEFAULT_STUDIO_SETTINGS.thinkingLevel).toBe('medium');
    expect(DEFAULT_STUDIO_SETTINGS.preferredUnit).toBe('cm');
  });

  it('builds de-lit intrinsic albedo prompts with reflection removal and blue circular marker', () => {
    const prompt = buildTextureGenerationPrompt({
      mode: 'initial',
      width: 1000,
      height: 1000,
      seamless: true,
      samplePoint: { x: 0.42, y: 0.73 },
      supplementalRequest: 'Warmer oak undertone with tighter grain',
    });

    expect(prompt).toContain('SEAMLESS TILING');
    expect(prompt).toContain('ORTHOGRAPHIC FLAT VIEW');
    expect(prompt).toContain('PHYSICAL DE-LIGHTING & REFLECTION REMOVAL');
    expect(prompt).toContain('RECOVER TRUE UNLIT COLOR VALUE');
    expect(prompt).toContain('COMPLETELY STRIP ENVIRONMENTAL REFLECTIONS');
    expect(prompt).toContain('blue circular marker');
    expect(prompt).not.toContain('reticle');
    expect(prompt).toContain('42% from left, 73% from top');
    expect(prompt).toContain('Warmer oak undertone with tighter grain');
    expect(prompt).toContain('```json');
  });

  it('requests natural Korean descriptive metadata when locale is ko while preserving canonical enums', () => {
    const prompt = buildTextureGenerationPrompt({
      mode: 'initial',
      width: 1000,
      height: 1000,
      seamless: true,
      samplePoint: { x: 0.5, y: 0.5 },
      locale: 'ko',
    });

    expect(prompt).toContain('natural Korean interior-design terminology');
    expect(prompt).toContain('exact English enum values');
  });

  it('normalizes HEX color inputs and injects exact HEX pigment targeting into prompts', () => {
    expect(normalizeHexColor('d8cfc2')).toBe('#D8CFC2');
    expect(normalizeHexColor('#abc')).toBe('#AABBCC');
    expect(normalizeHexColor('not-a-hex')).toBeNull();

    const initialWithHex = buildTextureGenerationPrompt({
      mode: 'initial',
      width: 1000,
      height: 1000,
      seamless: true,
      samplePoint: { x: 0.5, y: 0.5 },
      targetHex: '#c8b496',
    });
    expect(initialWithHex).toContain('EXACT HEX PIGMENT TARGET (#C8B496)');

    const recolorPrompt = buildTextureGenerationPrompt({
      mode: 'recolor',
      width: 1000,
      height: 1000,
      seamless: true,
      samplePoint: null,
      targetHex: '#6B7D6E',
    });
    expect(recolorPrompt).toContain('Re-pigment Image 1');
    expect(recolorPrompt).toContain('#6B7D6E');
    // Iterations (recolor / refine / redo) default to image-only without JSON schema overhead
    expect(recolorPrompt).not.toContain('```json');
  });

  it('classifies HEX pigments deterministically into interior design color families', () => {
    expect(classifyHexToColorFamily('#F5F2EB')).toBe('Whites & Creams');
    expect(classifyHexToColorFamily('#2B2B2D')).toBe('Blacks & Charcoals');
    expect(classifyHexToColorFamily('#2F4838')).toBe('Greens');
    expect(classifyHexToColorFamily('#3D5A80')).toBe('Blues');
    expect(classifyHexToColorFamily('#8B6244')).toBe('Browns & Woods');
    expect(classifyHexToColorFamily('#B6634D')).toBe('Terracotta & Reds');
    expect(classifyHexToColorFamily('#9DA3A8')).toBe('Cool Grays');
    expect(classifyHexToColorFamily('#D6C7B2')).toBe('Warm Neutrals');
  });

  it('computes proportional 2K/4K upscale dimensions and aspect-preserving 1K PBR map dimensions', () => {
    expect(computeUpscaledDimensions(1000, 1000, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(computeUpscaledDimensions(1000, 1000, 4096)).toEqual({ width: 4096, height: 4096 });
    expect(computeUpscaledDimensions(1000, 500, 2048)).toEqual({ width: 2048, height: 1024 });

    expect(computePbrDimensions(4096, 4096, '1k')).toEqual({ width: 1024, height: 1024 });
    expect(computePbrDimensions(2048, 2048, '1k')).toEqual({ width: 1024, height: 1024 });
    expect(computePbrDimensions(4096, 4096, 'match')).toEqual({ width: 4096, height: 4096 });
    const widePbr = computePbrDimensions(4096, 2048, '1k');
    expect(widePbr.width / widePbr.height).toBeCloseTo(2, 1);
    expect(selectNanoBananaImageConfig(widePbr.width, widePbr.height).imageSize).toBe('1K');

    const prompt = buildHeroUpscalePrompt({
      targetWidth: 4096,
      targetHeight: 4096,
      seamless: true,
      materialName: 'Honed Travertine',
    });
    expect(prompt).toContain('4096×4096');
    expect(prompt).toContain('PRESERVE EXACT LAYOUT');
    expect(prompt).toContain('PRESERVE SEAMLESS TILING');
  });

  it('builds hard-mask Roll-and-Heal seam inpainting prompts for toroidal + cross seams', () => {
    const prompt = buildSeamHealPrompt({
      width: 1000,
      height: 1000,
      materialName: 'White Oak Flooring',
      category: 'Wood',
      subMaterial: 'White Oak',
      finish: 'Matte',
      pattern: 'Straight Grain',
    });

    expect(prompt).toContain('BASE_IMAGE');
    expect(prompt).toContain('MASK');
    expect(prompt).toContain('toroidally rolled by 50%');
    expect(prompt).toContain('HARD MASK BOUNDARY');
    expect(prompt).toContain('1000×1000');
  });

  it('switches cleanly to slab prompt when seamless is false and refine mode when iterating', () => {
    const prompt = buildTextureGenerationPrompt({
      mode: 'refine',
      width: 2048,
      height: 1024,
      seamless: false,
      samplePoint: { x: 0.5, y: 0.5 },
      supplementalRequest: 'Soften marble veining',
    });

    expect(prompt).toContain('FULL-BLEED SLAB');
    expect(prompt).not.toContain('SEAMLESS TILING (CRITICAL)');
    expect(prompt).toContain('Refine or transform Image 1');
    expect(prompt).toContain('STRUCTURAL & LAYOUT ADAPTATION');
    expect(prompt).toContain('Soften marble veining');
    expect(prompt).not.toContain('```json');
  });

  it('injects real-world physical surface area, orthographic rectification, anti-streak, expand, and variation prompts', () => {
    const withArea = buildTextureGenerationPrompt({
      mode: 'initial',
      width: 1024,
      height: 1024,
      seamless: true,
      samplePoint: { x: 0.3, y: 0.4 },
      physicalScale: { widthCm: 240, heightCm: 240 },
    });
    expect(withArea).toContain('PHYSICAL SURFACE COVERAGE');
    expect(withArea).toContain('240 × 240 cm');
    expect(withArea).toContain('PERSPECTIVE RECTIFICATION');
    expect(withArea).toContain('ZERO BAKED GRADIENTS OR LIGHT/SHADE STREAKS');

    const expandPrompt = buildTextureGenerationPrompt({
      mode: 'expand',
      width: 1024,
      height: 1024,
      seamless: true,
      samplePoint: null,
      physicalScale: { widthCm: 120, heightCm: 120 },
      expandFactor: 2,
    });
    expect(expandPrompt).toContain('BASE_IMAGE');
    expect(expandPrompt).toContain('MASK');
    expect(expandPrompt).toContain('2× wider');
    expect(expandPrompt).toContain('120 × 120 cm');
    expect(expandPrompt).not.toContain('```json');

    const variationPrompt = buildTextureGenerationPrompt({
      mode: 'variation',
      width: 1024,
      height: 1024,
      seamless: true,
      samplePoint: null,
      physicalScale: { widthCm: 60, heightCm: 60 },
      supplementalRequest: 'Fewer knots, calmer straight grain',
    });
    expect(variationPrompt).toContain('EXACT SAME material batch');
    expect(variationPrompt).toContain('COMPLETELY NEW ORGANIC LAYOUT');
    expect(variationPrompt).toContain('Fewer knots, calmer straight grain');
    expect(variationPrompt).not.toContain('```json');
  });

  it('parses fenced JSON metadata and normalizes taxonomy cleanly', () => {
    const raw = `Here is your diffuse map!

\`\`\`json
{
  "suggestedName": "Honed Warm Beige Travertine",
  "category": "limestone & travertine",
  "subMaterial": "Roman Travertine",
  "primaryColor": "Warm Sand Beige",
  "colorFamily": "beige neutral",
  "finish": "honed matte",
  "pattern": "Linear Veined",
  "physicalScale": { "widthCm": 60, "heightCm": 60 },
  "renderHints": {
    "roughness": 0.48,
    "reflectivity": "Medium",
    "bumpStrength": "Subtle",
    "notes": "Use subtle bump for porous pockets."
  },
  "tags": ["travertine", "Natural Stone", "Warm", "Bathroom"],
  "description": "Honed Roman travertine stone with gentle linear veining."
}
\`\`\``;

    const result = parseMaterialMetadata(raw, ['#D8CCB8', '#C4B69F']);
    expect(result.hadStructuredJson).toBe(true);
    expect(result.suggestedName).toBe('Honed Warm Beige Travertine');
    expect(result.metadata.category).toBe('Stone & Marble');
    expect(result.metadata.colorFamily).toBe('Warm Neutrals');
    expect(result.metadata.finish).toBe('Honed');
    expect(result.metadata.dominantHexes).toEqual(['#D8CCB8', '#C4B69F']);
    expect(result.metadata.renderHints.roughness).toBe(0.48);
    expect(result.metadata.tags).toEqual(['travertine', 'natural stone', 'warm', 'bathroom']);
  });

  it('gracefully handles missing JSON metadata and preserves extracted hex palette', () => {
    const result = parseMaterialMetadata('Generated texture image without JSON.', ['#9A8B7A']);
    expect(result.hadStructuredJson).toBe(false);
    expect(result.suggestedName).toBeNull();
    expect(result.metadata.dominantHexes).toEqual(['#9A8B7A']);
  });

  it('quantizes RGB pixel samples into distinct dominant hex swatches', () => {
    const samples: Array<[number, number, number]> = [
      ...Array.from({ length: 40 }, () => [212, 198, 178] as [number, number, number]),
      ...Array.from({ length: 20 }, () => [120, 95, 72] as [number, number, number]),
      ...Array.from({ length: 10 }, () => [58, 52, 46] as [number, number, number]),
    ];
    const hexes = quantizeRgbSamplesToHexes(samples, 3);
    expect(hexes).toEqual(['#D4C6B2', '#785F48', '#3A342E']);
  });
});
