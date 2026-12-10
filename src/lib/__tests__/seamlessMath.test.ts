import { describe, expect, it } from 'vitest';
import {
  analyzeSeamContinuity,
  buildSeamCrossMask,
  compositeHealedCrossRgba,
  rollRgba,
  stitchSeamlessPbrRgba,
} from '../seamlessMath';

function makePeriodicTexture(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tx = (2 * Math.PI * x) / w;
      const ty = (2 * Math.PI * y) / h;
      const v = Math.round(150 + 30 * Math.sin(tx * 4) + 20 * Math.cos(ty * 3));
      const p = (y * w + x) * 4;
      data[p] = v;
      data[p + 1] = v - 10;
      data[p + 2] = v - 25;
      data[p + 3] = 255;
    }
  }
  return data;
}

describe('Toroidal seamless math, seam diagnostics & PBR edge stitching', () => {
  it('rolls RGBA pixels toroidally and reverses bit-identically', () => {
    const w = 32;
    const h = 24;
    const orig = makePeriodicTexture(w, h);
    const rolled = rollRgba(orig, w, h, w / 2, h / 2);
    expect(Array.from(rolled)).not.toEqual(Array.from(orig));

    const restored = rollRgba(rolled, w, h, -(w / 2), -(h / 2));
    expect(Array.from(restored)).toEqual(Array.from(orig));
  });

  it('builds a centered binary + cross mask and locks outer corners bit-identical during composite', () => {
    const w = 100;
    const h = 100;
    const { binaryMaskRgba } = buildSeamCrossMask(w, h, 0.05, 0.03);

    // Center pixel must be editable white (255)
    const centerP = (50 * w + 50) * 4;
    expect(binaryMaskRgba[centerP]).toBe(255);

    // Outer corner pixels must be locked black (0)
    expect(binaryMaskRgba[0]).toBe(0);
    expect(binaryMaskRgba[(99 * w + 99) * 4]).toBe(0);

    // Composite must lock outer corners 100% to originalRolled while adopting healed center
    const orig = new Uint8ClampedArray(w * h * 4).fill(80);
    const healed = new Uint8ClampedArray(w * h * 4).fill(210);
    for (let i = 3; i < orig.length; i += 4) {
      orig[i] = 255;
      healed[i] = 255;
    }

    const comp = compositeHealedCrossRgba(orig, healed, w, h, 0.05, 0.03);
    expect(comp[0]).toBe(80);
    expect(comp[(99 * w + 99) * 4]).toBe(80);
    expect(comp[centerP]).toBe(210);
  });

  it('rates periodic textures as good and flags hard edge discontinuities & lighting ramps', () => {
    const w = 64;
    const h = 64;
    const seamless = makePeriodicTexture(w, h);
    const diagGood = analyzeSeamContinuity(seamless, w, h);
    expect(diagGood.rating).toBe('good');
    expect(diagGood.lightingEven).toBe(true);

    // Create a linear horizontal brightness ramp (severe seam + uneven lighting)
    const ramp = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = Math.round(90 + (x / (w - 1)) * 120);
        const p = (y * w + x) * 4;
        ramp[p] = v;
        ramp[p + 1] = v;
        ramp[p + 2] = v;
        ramp[p + 3] = 255;
      }
    }
    const diagBad = analyzeSeamContinuity(ramp, w, h);
    expect(diagBad.rating).toBe('visible');
    expect(diagBad.lightingEven).toBe(false);
    expect(diagBad.maxEdgeStripDelta).toBeGreaterThan(25);

    // Even-lighting pattern with mismatched wrap phase (non-integer frequency 3.5 cycles)
    const mismatched = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = Math.round(145 + 45 * Math.cos((2 * Math.PI * 3.5 * x) / w));
        const p = (y * w + x) * 4;
        mismatched[p] = v;
        mismatched[p + 1] = v;
        mismatched[p + 2] = v;
        mismatched[p + 3] = 255;
      }
    }
    const diagPhase = analyzeSeamContinuity(mismatched, w, h);
    expect(diagPhase.rating).toBe('visible');
    expect(diagPhase.lightingEven).toBe(true);
  });

  it('stitches outermost 3px on seamless PBR maps while preserving unit-length normals', () => {
    const w = 32;
    const h = 32;
    const normalData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        normalData[p] = x < w / 2 ? 90 : 170;
        normalData[p + 1] = 128;
        normalData[p + 2] = 240;
        normalData[p + 3] = 255;
      }
    }

    stitchSeamlessPbrRgba(normalData, w, h, 'normal', 3);

    // Leftmost (x=0) and rightmost (x=w-1) pixels must now match identically
    const left = (16 * w + 0) * 4;
    const right = (16 * w + (w - 1)) * 4;
    expect(normalData[left]).toBe(normalData[right]);
    expect(normalData[left + 1]).toBe(normalData[right + 1]);
    expect(normalData[left + 2]).toBe(normalData[right + 2]);

    // And the stitched normal vector must still be valid unit-length with nz > 0
    const nx = (normalData[left] / 255) * 2 - 1;
    const ny = (normalData[left + 1] / 255) * 2 - 1;
    const nz = (normalData[left + 2] / 255) * 2 - 1;
    expect(nz).toBeGreaterThan(0);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 1);
  });
});
