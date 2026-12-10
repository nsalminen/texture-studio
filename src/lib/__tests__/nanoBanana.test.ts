import { describe, expect, it } from 'vitest';
import { parseMaterialMetadata } from '../metadataParser';
import {
  buildHeroUpscalePrompt,
  buildSeamHealPrompt,
  buildTextureGenerationPrompt,
  computeUpscaledDimensions,
  normalizeHexColor,
} from '../promptBuilder';
import { quantizeRgbSamplesToHexes, selectNanoBananaImageConfig } from '../textureResampler';

describe('Nano Banana prompt builder, resampler & metadata parser', () => {
  it('maps requested texture pixel sizes to optimal Nano Banana imageConfig', () => {
    expect(selectNanoBananaImageConfig(1000, 1000)).toEqual({
      aspectRatio: '1:1',
      imageSize: '1K',
    });
    expect(selectNanoBananaImageConfig(2048, 2048)).toEqual({
      aspectRatio: '1:1',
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
  });

  it('computes proportional 2K/3K/4K upscale dimensions and builds layout-preserving upscale prompts', () => {
    expect(computeUpscaledDimensions(1000, 1000, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(computeUpscaledDimensions(1024, 1024, 3072)).toEqual({ width: 3072, height: 3072 });
    expect(computeUpscaledDimensions(1000, 1000, 4096)).toEqual({ width: 4096, height: 4096 });
    expect(computeUpscaledDimensions(1000, 500, 2048)).toEqual({ width: 2048, height: 1024 });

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
    expect(prompt).toContain('Refine Image 1');
    expect(prompt).toContain('Soften marble veining');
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
