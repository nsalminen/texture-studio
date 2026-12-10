import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATERIAL_METADATA, type MaterialRecord } from '../../types/material';
import { buildPbrPackZipBlob } from '../exportTexture';
import { blobToArrayBuffer } from '../hash';
import { buildPbrMapPrompt, normalizePbrRgba } from '../pbrPromptBuilder';

const SAMPLE_MATERIAL: MaterialRecord = {
  id: 'mat-1',
  name: 'Glazed Sage Ceramic Tile',
  sourceImageId: null,
  samplePoint: null,
  activeVersionId: 'ver-1',
  metadata: {
    ...DEFAULT_MATERIAL_METADATA,
    category: 'Tile & Ceramic',
    subMaterial: 'Glazed Zellige',
    finish: 'Glossy',
    pattern: 'Stacked Grid',
  },
  favorite: false,
  createdAt: 0,
  updatedAt: 0,
};

describe('PBR map suite prompting, pixel normalization & zip packing', () => {
  it('builds OpenGL normal, linear roughness, and height prompts aligned to the approved diffuse map', () => {
    const normalPrompt = buildPbrMapPrompt({
      mapType: 'normal',
      width: 1000,
      height: 1000,
      seamless: true,
      material: SAMPLE_MATERIAL,
    });
    expect(normalPrompt).toContain('OpenGL tangent-space Normal Map');
    expect(normalPrompt).toContain('#8080FF');
    expect(normalPrompt).toContain('pixel-for-pixel');

    const roughPrompt = buildPbrMapPrompt({
      mapType: 'roughness',
      width: 1000,
      height: 1000,
      seamless: true,
      material: SAMPLE_MATERIAL,
    });
    expect(roughPrompt).toContain('Grayscale Roughness Map');
    expect(roughPrompt).toContain('matte mortar grout');

    const heightPrompt = buildPbrMapPrompt({
      mapType: 'height',
      width: 1000,
      height: 1000,
      seamless: false,
      material: SAMPLE_MATERIAL,
    });
    expect(heightPrompt).toContain('Grayscale Height / Displacement Map');
  });

  it('enforces strict monochrome grayscale on roughness and height maps', () => {
    const data = new Uint8ClampedArray([200, 100, 50, 180, 40, 220, 80, 255]);
    normalizePbrRgba(data, 'roughness');
    expect(data[0]).toBe(data[1]);
    expect(data[1]).toBe(data[2]);
    expect(data[3]).toBe(255);
    expect(data[4]).toBe(data[5]);
    expect(data[5]).toBe(data[6]);
  });

  it('re-normalizes OpenGL tangent-space normal vectors to unit length with positive Z', () => {
    const data = new Uint8ClampedArray([255, 255, 10, 255, 128, 128, 255, 255]);
    normalizePbrRgba(data, 'normal');

    // Pixel 0 had corrupted Z=10 (negative normal); must be clamped positive & normalized
    const nx0 = (data[0] / 255) * 2 - 1;
    const ny0 = (data[1] / 255) * 2 - 1;
    const nz0 = (data[2] / 255) * 2 - 1;
    expect(nz0).toBeGreaterThan(0);
    expect(Math.hypot(nx0, ny0, nz0)).toBeCloseTo(1, 1);

    // Pixel 1 was flat neutral (128, 128, 255); remains ~flat neutral
    expect(Math.abs(data[4] - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(data[5] - 128)).toBeLessThanOrEqual(1);
    expect(data[6]).toBe(255);
  });

  it('packs Albedo + generated PBR maps into a valid V-Ray / Enscape zip archive', async () => {
    const zipBlob = await buildPbrPackZipBlob({
      materialName: 'Glazed Sage Ceramic Tile',
      albedoBlob: new Blob(['albedo'], { type: 'image/png' }),
      normalBlob: new Blob(['normal'], { type: 'image/png' }),
      roughnessBlob: new Blob(['roughness'], { type: 'image/png' }),
      heightBlob: new Blob(['height'], { type: 'image/png' }),
    });

    const bytes = new Uint8Array(await blobToArrayBuffer(zipBlob));
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      'glazed_sage_ceramic_tile_albedo.png',
      'glazed_sage_ceramic_tile_height.png',
      'glazed_sage_ceramic_tile_normal.png',
      'glazed_sage_ceramic_tile_roughness.png',
    ]);
  });
});
