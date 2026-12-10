import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATERIAL_METADATA, type MaterialRecord } from '../../types/material';
import { buildPbrPackZipBlob } from '../exportTexture';
import { blobToArrayBuffer } from '../hash';
import {
  buildPbrMapPrompt,
  calibrateHeightRgba,
  calibrateRoughnessRgba,
  deriveNormalFromHeightRgba,
  normalizePbrRgba,
} from '../pbrPromptBuilder';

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
    expect(heightPrompt).toContain('AVOID OVER-INTENSE CONTRAST');
  });

  it('calibrates overly intense 0-255 height maps into smooth neutral-centered displacement bounds', () => {
    const w = 32;
    const h = 32;
    const intense = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Extreme binary 0 vs 255 stripes simulating harsh rustic cedar height spikes
        const v = x % 8 < 4 ? 0 : 255;
        const p = (y * w + x) * 4;
        intense[p] = v;
        intense[p + 1] = v;
        intense[p + 2] = v;
        intense[p + 3] = 255;
      }
    }

    calibrateHeightRgba(intense, w, h, 'Strong', true);

    let min = 255;
    let max = 0;
    for (let i = 0; i < w * h; i++) {
      const v = intense[i * 4];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    // Extreme 0 and 255 spikes must be tamed into clean displacement headroom
    expect(min).toBeGreaterThanOrEqual(18);
    expect(max).toBeLessThanOrEqual(238);
    expect(max - min).toBeLessThan(210);
    expect(max - min).toBeGreaterThan(80);
  });

  it('derives mathematically exact OpenGL (+Y green up) normal maps directly from height domes', () => {
    const w = 32;
    const h = 32;
    const heightMap = new Uint8ClampedArray(w * h * 4);
    const cx = 16;
    const cy = 16;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const elev = Math.max(0, 1 - d / 10);
        const v = Math.round(100 + elev * 110);
        const p = (y * w + x) * 4;
        heightMap[p] = v;
        heightMap[p + 1] = v;
        heightMap[p + 2] = v;
        heightMap[p + 3] = 255;
      }
    }

    const normalMap = deriveNormalFromHeightRgba(heightMap, w, h, 'Moderate', true);

    // Top slope of raised dome faces UP (+Y => Green > 128)
    const topP = ((cy - 5) * w + cx) * 4;
    expect(normalMap[topP + 1]).toBeGreaterThan(140);

    // Bottom slope faces DOWN (-Y => Green < 128)
    const botP = ((cy + 5) * w + cx) * 4;
    expect(normalMap[botP + 1]).toBeLessThan(116);

    // Right slope faces RIGHT (+X => Red > 128)
    const rightP = (cy * w + (cx + 5)) * 4;
    expect(normalMap[rightP]).toBeGreaterThan(140);

    // Left slope faces LEFT (-X => Red < 128)
    const leftP = (cy * w + (cx - 5)) * 4;
    expect(normalMap[leftP]).toBeLessThan(116);

    // Every pixel must have healthy positive Z (no black grazing-angle cliffs)
    for (let i = 0; i < w * h; i++) {
      expect(normalMap[i * 4 + 2]).toBeGreaterThanOrEqual(195);
    }
  });

  it('lifts spurious mirror-gloss zeros on matte/textured materials in roughness maps', () => {
    const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    calibrateRoughnessRgba(data, 'Textured', 0.82);
    // Matte rustic wood must never contain 0 (wet mirror gloss)
    expect(data[0]).toBeGreaterThanOrEqual(120);
    expect(data[4]).toBeGreaterThan(data[0]);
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
