import { describe, expect, it } from 'vitest';
import { buildSeamHealPrompt, buildTextureGenerationPrompt } from '../promptBuilder';
import {
  blendHealedBandLaplacianRgba,
  detectTextureStructure,
  makeSeamlessQuickRgba,
} from '../quickSeamless';
import { analyzeSeamContinuity } from '../seamlessMath';

function clampByte(v: number): number {
  const n = Math.round(v);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

/** Synthesizes vertical wood planks with optional unmatched partial outer slivers and per-plank Y drift. */
function makeSyntheticVerticalPlanks(opts: {
  width: number;
  height: number;
  joints: number[];
  unmatchedSlivers?: boolean;
}): Uint8ClampedArray {
  const { width, height, joints, unmatchedSlivers = true } = opts;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const bounds = [0, ...joints, width];
  const plankBases: Array<[number, number, number]> = [
    [118, 74, 44],
    [134, 86, 52],
    [126, 82, 50],
    [140, 92, 58],
    [124, 79, 48],
    [146, 98, 64],
  ];

  for (let pIdx = 0; pIdx < bounds.length - 1; pIdx++) {
    const x0 = bounds[pIdx];
    const x1 = bounds[pIdx + 1];
    // If matching wrapped outer halves, give last half identical base & phase as first half
    const effectiveIdx = !unmatchedSlivers && pIdx === bounds.length - 2 ? 0 : pIdx;
    const [br, bg, bb] = plankBases[effectiveIdx % plankBases.length];
    const yDrift = unmatchedSlivers ? (pIdx % 2 === 0 ? -12 : 11) : 0;

    for (let y = 0; y < height; y++) {
      const yf = y / Math.max(1, height - 1) - 0.5;
      for (let x = x0; x < x1; x++) {
        // Sharp 2px dark plank groove on each joint
        const isJoint = joints.some((j) => x === j || x === j - 1);
        const grain =
          Math.sin((x - x0) * 0.45 + Math.sin(y * 0.08 + effectiveIdx) * 1.6) * 7 +
          Math.cos(y * 0.14 + effectiveIdx * 2.1) * 4;
        const idx = (y * width + x) * 4;
        if (isJoint) {
          rgba[idx] = 52;
          rgba[idx + 1] = 32;
          rgba[idx + 2] = 18;
          rgba[idx + 3] = 255;
        } else {
          rgba[idx] = clampByte(br + grain + yf * yDrift);
          rgba[idx + 1] = clampByte(bg + grain * 0.8 + yf * yDrift * 0.8);
          rgba[idx + 2] = clampByte(bb + grain * 0.6 + yf * yDrift * 0.6);
          rgba[idx + 3] = 255;
        }
      }
    }
  }
  return rgba;
}

/** Synthesizes a 2D ceramic tile grid with unmatched outer partial tiles. */
function makeSyntheticTileGrid(width: number, height: number, jointsX: number[], jointsY: number[]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const isGroutY = jointsY.some((j) => Math.abs(y - j) <= 1);
    for (let x = 0; x < width; x++) {
      const isGroutX = jointsX.some((j) => Math.abs(x - j) <= 1);
      const p = (y * width + x) * 4;
      if (isGroutX || isGroutY) {
        rgba[p] = 95;
        rgba[p + 1] = 92;
        rgba[p + 2] = 88;
        rgba[p + 3] = 255;
      } else {
        const subtle = Math.sin(x * 0.17) * 3 + Math.cos(y * 0.19) * 3;
        rgba[p] = clampByte(206 + subtle);
        rgba[p + 1] = clampByte(202 + subtle);
        rgba[p + 2] = clampByte(194 + subtle);
        rgba[p + 3] = 255;
      }
    }
  }
  return rgba;
}

describe('Structure-aware Quick Seamless, joint detection & Laplacian AI Heal composite', () => {
  it('detects vertical wood planks with unmatched edge slivers, snaps whole planks, and achieves seamless continuity', () => {
    const w = 256;
    const h = 256;
    // 20px dark left sliver + 4 full 54px planks + 20px light right sliver
    const joints = [20, 74, 128, 182, 236];
    const oak = makeSyntheticVerticalPlanks({ width: w, height: h, joints, unmatchedSlivers: true });

    const det = detectTextureStructure(oak, w, h);
    expect(det.recommendedMode).toBe('planks-v');
    expect(det.vertical.hasRegularGrooves).toBe(true);
    expect(det.vertical.outerAlreadyWraps).toBe(false);

    const beforeDiag = analyzeSeamContinuity(oak, w, h);
    expect(beforeDiag.rating).not.toBe('good');

    const res = makeSeamlessQuickRgba(oak, w, h, 'planks-v');
    expect(res.usedMode).toBe('planks-v');
    expect(res.usedFallbackToOrganic).toBe(false);
    expect(res.croppedX).toBe(true);

    const afterDiag = analyzeSeamContinuity(res.data, res.width, res.height);
    expect(afterDiag.rating).toBe('good');
    expect(afterDiag.verticalRatio).toBeLessThan(1.45);
  });

  it('does NOT crop outer edges when half-planks already wrap cleanly as one full board', () => {
    const w = 256;
    const h = 256;
    // 32px left half + 3 full 64px planks + 32px matching right half (32+32=64)
    const joints = [32, 96, 160, 224];
    const wrapped = makeSyntheticVerticalPlanks({
      width: w,
      height: h,
      joints,
      unmatchedSlivers: false,
    });

    const det = detectTextureStructure(wrapped, w, h);
    expect(det.recommendedMode).toBe('planks-v');
    expect(det.vertical.outerAlreadyWraps).toBe(true);

    const res = makeSeamlessQuickRgba(wrapped, w, h, 'planks-v');
    expect(res.croppedX).toBe(false);
    expect(res.usedMode).toBe('planks-v');
  });

  it('detects 2D tile grids and snaps both axes onto whole tile grout lines', () => {
    const w = 256;
    const h = 256;
    const jointsX = [18, 73, 128, 183, 238];
    const jointsY = [18, 73, 128, 183, 238];
    const tiles = makeSyntheticTileGrid(w, h, jointsX, jointsY);

    const det = detectTextureStructure(tiles, w, h);
    expect(det.recommendedMode).toBe('tile-grid');

    const res = makeSeamlessQuickRgba(tiles, w, h, 'tile-grid');
    expect(res.usedMode).toBe('tile-grid');
    expect(res.croppedX).toBe(true);
    expect(res.croppedY).toBe(true);

    const afterDiag = analyzeSeamContinuity(res.data, res.width, res.height);
    expect(afterDiag.rating).toBe('good');
  });

  it('avoids false tile/plank detection on woven checkered plaid and quilts organic textures seamlessly', () => {
    const w = 192;
    const h = 192;
    const plaid = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // High-frequency crisp textile weave + soft broad plaid bands
        const weave = ((x + y) % 2 === 0 ? 18 : -18) + (x % 3 === 0 ? 8 : -4);
        const stripeX = Math.exp(-(((x % 48) - 24) ** 2) / 36) * -30;
        const stripeY = Math.exp(-(((y % 48) - 24) ** 2) / 36) * -30;
        const p = (y * w + x) * 4;
        plaid[p] = clampByte(170 + weave + stripeX + stripeY);
        plaid[p + 1] = clampByte(175 + weave + stripeX * 0.4 + stripeY * 0.4);
        plaid[p + 2] = clampByte(165 + weave + stripeX + stripeY);
        plaid[p + 3] = 255;
      }
    }

    const det = detectTextureStructure(plaid, w, h);
    expect(det.recommendedMode).toBe('organic');

    // Non-periodic organic stone/wood ramp with sharp border steps
    const organic = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ramp = (x / w) * 38 + (y / h) * 32;
        const vein = Math.sin(x * 0.13 + y * 0.07) * 14 + Math.cos(x * 0.21 - y * 0.19) * 8;
        const p = (y * w + x) * 4;
        organic[p] = clampByte(130 + ramp + vein);
        organic[p + 1] = clampByte(120 + ramp * 0.9 + vein * 0.9);
        organic[p + 2] = clampByte(108 + ramp * 0.8 + vein * 0.8);
        organic[p + 3] = 255;
      }
    }

    const before = analyzeSeamContinuity(organic, w, h);
    expect(before.rating).toBe('visible');

    const res = makeSeamlessQuickRgba(organic, w, h, 'organic');
    const after = analyzeSeamContinuity(res.data, res.width, res.height);
    expect(after.rating).toBe('good');
    expect(after.horizontalRatio).toBeLessThan(1.4);
    expect(after.verticalRatio).toBeLessThan(1.4);
  });

  it('composites AI-healed seam bands with Laplacian color-bias alignment while keeping outer corners bit-identical', () => {
    const w = 160;
    const h = 160;
    const orig = new Uint8ClampedArray(w * h * 4);
    const healed = new Uint8ClampedArray(w * h * 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const grain = Math.sin(x * 0.35) * 9 + Math.cos(y * 0.25) * 6;
        const p = (y * w + x) * 4;
        orig[p] = clampByte(150 + grain);
        orig[p + 1] = clampByte(120 + grain * 0.8);
        orig[p + 2] = clampByte(90 + grain * 0.6);
        orig[p + 3] = 255;

        // Simulate slight AI global brightness drift (+8) and 2px grain shift inside healed result
        const shiftGrain = Math.sin((x + 2) * 0.35) * 9 + Math.cos((y + 1) * 0.25) * 6;
        healed[p] = clampByte(158 + shiftGrain);
        healed[p + 1] = clampByte(128 + shiftGrain * 0.8);
        healed[p + 2] = clampByte(98 + shiftGrain * 0.6);
        healed[p + 3] = 255;
      }
    }

    const comp = blendHealedBandLaplacianRgba(orig, healed, w, h, 'horizontal', 0.08);

    // Outer corners (y = 0 and y = h - 1) MUST remain 100% bit-identical to originalRolled
    for (let x = 0; x < w; x++) {
      const topP = x * 4;
      const botP = ((h - 1) * w + x) * 4;
      expect(comp[topP]).toBe(orig[topP]);
      expect(comp[topP + 1]).toBe(orig[topP + 1]);
      expect(comp[botP]).toBe(orig[botP]);
      expect(comp[botP + 1]).toBe(orig[botP + 1]);
    }

    // Center row (y = 80) should have had the +8 brightness bias compensated back close to original mean (~150)
    let centerR = 0;
    for (let x = 0; x < w; x++) centerR += comp[(80 * w + x) * 4];
    centerR /= w;
    expect(Math.abs(centerR - 150)).toBeLessThan(3);
  });

  it('includes whole-unit edge alignment in seamless prompts and 1D band descriptions in seam heal prompts', () => {
    const genPrompt = buildTextureGenerationPrompt({
      mode: 'initial',
      width: 1024,
      height: 1024,
      seamless: true,
      samplePoint: { x: 0.5, y: 0.5 },
    });
    expect(genPrompt).toContain('WHOLE-UNIT EDGE ALIGNMENT');
    expect(genPrompt).toContain('EXACT INTEGER number of complete full-width planks');

    const heal1D = buildSeamHealPrompt({
      width: 1024,
      height: 1024,
      materialName: 'Medium Oak Flooring',
      axisMode: 'horizontal',
    });
    expect(heal1D).toContain('50% vertically');
    expect(heal1D).toContain('central horizontal seam band');
  });
});
