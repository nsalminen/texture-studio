import { describe, expect, it } from 'vitest';
import { DEFAULT_ADJUSTMENTS } from '../../types/material';
import { applyAdjustmentsToRgba } from '../imageAdjustments';

describe('Deterministic pixel-level image adjustments', () => {
  it('leaves RGBA data bit-identical when adjustments are default', () => {
    const src = new Uint8ClampedArray([180, 140, 100, 255, 42, 84, 126, 200]);
    const dst = new Uint8ClampedArray(src.length);
    applyAdjustmentsToRgba(src, dst, DEFAULT_ADJUSTMENTS);
    expect(Array.from(dst)).toEqual(Array.from(src));
  });

  it('brightens and clamps values cleanly within [0, 255] while preserving alpha', () => {
    const src = new Uint8ClampedArray([240, 120, 20, 180]);
    const dst = new Uint8ClampedArray(4);
    applyAdjustmentsToRgba(src, dst, { ...DEFAULT_ADJUSTMENTS, brightness: 40 });
    expect(dst[0]).toBe(255);
    expect(dst[1]).toBeGreaterThan(120);
    expect(dst[2]).toBeGreaterThan(20);
    expect(dst[3]).toBe(180);
  });

  it('shifts warm temperature toward red and cool temperature toward blue', () => {
    const src = new Uint8ClampedArray([140, 140, 140, 255]);
    const warmDst = new Uint8ClampedArray(4);
    const coolDst = new Uint8ClampedArray(4);

    applyAdjustmentsToRgba(src, warmDst, { ...DEFAULT_ADJUSTMENTS, warmth: 30 });
    applyAdjustmentsToRgba(src, coolDst, { ...DEFAULT_ADJUSTMENTS, warmth: -30 });

    expect(warmDst[0]).toBeGreaterThan(warmDst[2]);
    expect(coolDst[2]).toBeGreaterThan(coolDst[0]);
  });

  it('desaturates fully to perceptual grayscale at saturation -100', () => {
    const src = new Uint8ClampedArray([220, 110, 60, 255]);
    const dst = new Uint8ClampedArray(4);
    applyAdjustmentsToRgba(src, dst, { ...DEFAULT_ADJUSTMENTS, saturation: -100 });
    expect(dst[0]).toBe(dst[1]);
    expect(dst[1]).toBe(dst[2]);
  });

  it('preserves neutral grays under arbitrary hue rotation and shifts chromatic colors', () => {
    const graySrc = new Uint8ClampedArray([128, 128, 128, 255]);
    const grayDst = new Uint8ClampedArray(4);
    applyAdjustmentsToRgba(graySrc, grayDst, { ...DEFAULT_ADJUSTMENTS, hue: 120 });
    expect(Math.abs(grayDst[0] - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(grayDst[1] - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(grayDst[2] - 128)).toBeLessThanOrEqual(1);

    const redSrc = new Uint8ClampedArray([220, 40, 40, 255]);
    const rotatedDst = new Uint8ClampedArray(4);
    applyAdjustmentsToRgba(redSrc, rotatedDst, { ...DEFAULT_ADJUSTMENTS, hue: 120 });
    expect(rotatedDst[1]).toBeGreaterThan(rotatedDst[0]);
  });
});
