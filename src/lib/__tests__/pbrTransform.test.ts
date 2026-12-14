import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ADJUSTMENTS,
  areAdjustmentsDefault,
  areAdjustmentsEqual,
  normalizeTextureRotation,
  summarizeAdjustments,
  type ImageAdjustments,
} from '../../types/material';
import { buildExportFilename } from '../exportTexture';
import { deriveNormalFromHeightRgba } from '../pbrPromptBuilder';
import { rotatePhysicalScale, rotateRgbaQuarterTurn } from '../pbrTransform';
import {
  analyzeSeamContinuity,
  buildAnchoredExpandMaskRgba,
  equalizeTileLightingRgba,
} from '../seamlessMath';

describe('Lossless 90° PBR rotation, toroidal lighting equalization & expand masks', () => {
  it('rotates rectangular RGBA rasters by 90°/180°/270° cleanly and returns bit-identical data after 4 quarter-turns', () => {
    // 3x2 distinct pixels
    const src = new Uint8ClampedArray([
      10, 20, 30, 255,   40, 50, 60, 255,   70, 80, 90, 255,
      110, 120, 130, 255, 140, 150, 160, 255, 170, 180, 190, 255,
    ]);

    const r90 = rotateRgbaQuarterTurn(src, 3, 2, 90, false);
    expect(r90.width).toBe(2);
    expect(r90.height).toBe(3);
    // Top-left of 90° CW is bottom-left of source (110,120,130); top-right is top-left (10,20,30)
    expect(Array.from(r90.data.slice(0, 4))).toEqual([110, 120, 130, 255]);
    expect(Array.from(r90.data.slice(4, 8))).toEqual([10, 20, 30, 255]);

    const r180 = rotateRgbaQuarterTurn(r90.data, r90.width, r90.height, 90, false);
    const r270 = rotateRgbaQuarterTurn(r180.data, r180.width, r180.height, 90, false);
    const r360 = rotateRgbaQuarterTurn(r270.data, r270.width, r270.height, 90, false);
    expect(r360.width).toBe(3);
    expect(r360.height).toBe(2);
    expect(Array.from(r360.data)).toEqual(Array.from(src));
  });

  it('rotates OpenGL (+X right, +Y up) tangent-space normal vectors physically and matches rotated height-derived normals', () => {
    // Single-pixel vector sanity checks:
    // Upward slope (+Y => R=128, G=230, B=200) rotated 90° CW becomes right-facing (+X => R=230, G=127, B=200)
    const upSlope = new Uint8ClampedArray([128, 230, 200, 255]);
    const cw90 = rotateRgbaQuarterTurn(upSlope, 1, 1, 90, true);
    expect(cw90.data[0]).toBe(230); // +X
    expect(cw90.data[1]).toBe(127); // ~0 Y
    expect(cw90.data[2]).toBe(200); // Z preserved

    // Right-facing slope (+X => R=230, G=128, B=200) rotated 90° CW becomes downward-facing (-Y => R=128, G=25, B=200)
    const rightSlope = new Uint8ClampedArray([230, 128, 200, 255]);
    const rightCw90 = rotateRgbaQuarterTurn(rightSlope, 1, 1, 90, true);
    expect(rightCw90.data[0]).toBe(128);
    expect(rightCw90.data[1]).toBe(25);
    expect(rightCw90.data[2]).toBe(200);

    // 4× 90° CW normal rotations must return bit-identical RGB
    let cur: Uint8ClampedArray = rightSlope;
    for (let i = 0; i < 4; i++) {
      cur = rotateRgbaQuarterTurn(cur, 1, 1, 90, true).data;
    }
    expect(Array.from(cur)).toEqual(Array.from(rightSlope));

    // Ground-truth physical invariant: rotate(deriveNormal(height), 90°) === deriveNormal(rotate(height, 90°))
    const size = 24;
    const heightMap = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Asymmetric ridge so 90° rotation is unmistakable
        const d = Math.hypot((x - 9) * 1.4, y - 14);
        const v = Math.round(90 + Math.max(0, 1 - d / 8) * 130);
        const p = (y * size + x) * 4;
        heightMap[p] = v;
        heightMap[p + 1] = v;
        heightMap[p + 2] = v;
        heightMap[p + 3] = 255;
      }
    }

    const normalOriginal = deriveNormalFromHeightRgba(heightMap, size, size, 'Moderate', true);
    const rotatedNormal = rotateRgbaQuarterTurn(normalOriginal, size, size, 90, true);

    const rotatedHeight = rotateRgbaQuarterTurn(heightMap, size, size, 90, false);
    const normalOfRotatedHeight = deriveNormalFromHeightRgba(
      rotatedHeight.data,
      size,
      size,
      'Moderate',
      true
    );

    let maxDiff = 0;
    for (let i = 0; i < size * size * 4; i++) {
      const diff = Math.abs(rotatedNormal.data[i] - normalOfRotatedHeight[i]);
      if (diff > maxDiff) maxDiff = diff;
    }
    // Allow ±2 quantization rounding from 255 - v vs float Sobel derivative
    expect(maxDiff).toBeLessThanOrEqual(2);
  });

  it('swaps physicalScale dimensions on 90°/270° rotation and preserves on 0°/180°', () => {
    expect(rotatePhysicalScale({ widthCm: 120, heightCm: 60 }, 0)).toEqual({
      widthCm: 120,
      heightCm: 60,
    });
    expect(rotatePhysicalScale({ widthCm: 120, heightCm: 60 }, 90)).toEqual({
      widthCm: 60,
      heightCm: 120,
    });
    expect(rotatePhysicalScale({ widthCm: 120, heightCm: 60 }, 180)).toEqual({
      widthCm: 120,
      heightCm: 60,
    });
    expect(rotatePhysicalScale({ widthCm: 120, heightCm: 60 }, 270)).toEqual({
      widthCm: 60,
      heightCm: 120,
    });
    expect(normalizeTextureRotation(-90)).toBe(270);
    expect(normalizeTextureRotation(450)).toBe(90);
  });

  it('flattens light/shade streaks and uneven quadrant ramps via toroidal lighting equalization while preserving grain', () => {
    const w = 96;
    const h = 96;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // High-frequency wood-like warm grain + severe diagonal sun/shadow ramp
        const grain = Math.sin(x * 0.9) * 10 + Math.cos(y * 0.45) * 6;
        const lightingRamp = 0.72 + 0.52 * (x / (w - 1)) * 0.65 + 0.28 * (y / (h - 1));
        const p = (y * w + x) * 4;
        src[p] = Math.max(0, Math.min(255, Math.round((175 + grain) * lightingRamp)));
        src[p + 1] = Math.max(0, Math.min(255, Math.round((145 + grain * 0.8) * lightingRamp)));
        src[p + 2] = Math.max(0, Math.min(255, Math.round((110 + grain * 0.6) * lightingRamp)));
        src[p + 3] = 255;
      }
    }

    const before = analyzeSeamContinuity(src, w, h);
    expect(before.lightingEven).toBe(false);
    expect(before.quadrantLumaSpread).toBeGreaterThan(20);

    const out = new Uint8ClampedArray(src.length);
    equalizeTileLightingRgba(src, out, w, h, 0.85);

    const after = analyzeSeamContinuity(out, w, h);
    expect(after.lightingEven).toBe(true);
    expect(after.quadrantLumaSpread).toBeLessThan(before.quadrantLumaSpread * 0.25);
    expect(after.maxEdgeStripDelta).toBeLessThan(before.maxEdgeStripDelta * 0.25);
  });

  it('builds binary anchored expand masks with BLACK locked center and WHITE outer expansion frame', () => {
    const mask = buildAnchoredExpandMaskRgba(100, 100, 50, 50);
    // Corner (0, 0) must be WHITE (255 = outpaint)
    expect(mask[0]).toBe(255);
    expect(mask[1]).toBe(255);
    expect(mask[2]).toBe(255);
    expect(mask[3]).toBe(255);

    // Center (50, 50) must be BLACK (0 = locked reference core)
    const centerIdx = (50 * 100 + 50) * 4;
    expect(mask[centerIdx]).toBe(0);
    expect(mask[centerIdx + 1]).toBe(0);
    expect(mask[centerIdx + 2]).toBe(0);
    expect(mask[centerIdx + 3]).toBe(255);

    // Every pixel must be strictly binary (0 or 255)
    for (let i = 0; i < 100 * 100; i++) {
      const v = mask[i * 4];
      expect(v === 0 || v === 255).toBe(true);
    }
  });

  it('maintains 100% backwards compatibility with legacy 6-field ImageAdjustments and swaps rotated export filenames', () => {
    const legacy = {
      hue: 0,
      saturation: 0,
      brightness: 0,
      contrast: 0,
      warmth: 0,
      exposure: 0,
    } as ImageAdjustments;

    expect(areAdjustmentsDefault(legacy)).toBe(true);
    expect(areAdjustmentsEqual(legacy, DEFAULT_ADJUSTMENTS)).toBe(true);

    const rotatedAndEven: ImageAdjustments = {
      ...DEFAULT_ADJUSTMENTS,
      evenLighting: 75,
      rotation: 90,
    };
    expect(areAdjustmentsDefault(rotatedAndEven)).toBe(false);
    expect(summarizeAdjustments(rotatedAndEven)).toContain('Even 75%');
    expect(summarizeAdjustments(rotatedAndEven)).toContain('Rot 90°');

    const filename = buildExportFilename(
      {
        id: 'm1',
        name: 'Oak Plank',
        sourceImageId: null,
        samplePoint: null,
        activeVersionId: 'v1',
        metadata: {} as never,
        favorite: false,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'v1',
        materialId: 'm1',
        versionNumber: 2,
        parentVersionId: null,
        kind: 'initial',
        note: '',
        generationParams: { width: 2048, height: 1024, seamless: true, model: 'test' },
        baseBlobId: 'b1',
        adjustments: rotatedAndEven,
        createdAt: 0,
        updatedAt: 0,
      },
      'pbr-zip',
      rotatedAndEven
    );
    expect(filename).toBe('oak-plank_1024x2048_seamless_v2.zip');
  });
});
