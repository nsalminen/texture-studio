import { describe, expect, it } from 'vitest';
import {
  getDefaultReliefAmount,
  iorToEnscapeSpecularPercent,
  resolveSurfaceFinish,
} from '../../types/material';
import { heightByteToCreviceAoByte } from '../creviceAo';

describe('crevice-only height AO and physical surface finish helpers', () => {
  it('keeps neutral and raised heights at pure white (255) and maps recesses smoothly into [153, 255)', () => {
    expect(heightByteToCreviceAoByte(255)).toBe(255);
    expect(heightByteToCreviceAoByte(200)).toBe(255);
    expect(heightByteToCreviceAoByte(128)).toBe(255);

    expect(heightByteToCreviceAoByte(127)).toBe(254);
    expect(heightByteToCreviceAoByte(64)).toBe(204);
    expect(heightByteToCreviceAoByte(0)).toBe(153);

    // Clamps out-of-range inputs safely
    expect(heightByteToCreviceAoByte(-20)).toBe(153);
    expect(heightByteToCreviceAoByte(310)).toBe(255);

    // Strictly monotonic across recessed range
    let prev = heightByteToCreviceAoByte(0);
    for (let h = 1; h <= 128; h++) {
      const next = heightByteToCreviceAoByte(h);
      expect(next).toBeGreaterThanOrEqual(prev);
      prev = next;
    }
  });

  it('converts dielectric IOR accurately into Enscape Specular percent', () => {
    expect(iorToEnscapeSpecularPercent(1.5)).toBe(50);
    expect(iorToEnscapeSpecularPercent(1.0)).toBe(0);
    expect(iorToEnscapeSpecularPercent(1.3)).toBe(21);
    expect(iorToEnscapeSpecularPercent(1.6)).toBe(67);
    expect(iorToEnscapeSpecularPercent(1.8)).toBe(100);
  });

  it('maps bumpStrength categories to expected default relief amounts and resolves legacy renderHints safely', () => {
    expect(getDefaultReliefAmount('None')).toBe(0.25);
    expect(getDefaultReliefAmount('Subtle')).toBe(0.45);
    expect(getDefaultReliefAmount('Moderate')).toBe(0.65);
    expect(getDefaultReliefAmount('Strong')).toBe(0.9);

    const legacyResolved = resolveSurfaceFinish({
      roughness: 0.72,
      reflectivity: 'Low',
      bumpStrength: 'Strong',
    });
    expect(legacyResolved).toEqual({
      roughness: 0.72,
      metalness: 0,
      reliefAmount: 0.9,
      reliefSource: 'both',
      ior: 1.5,
      clearcoat: 0,
    });

    const tunedResolved = resolveSurfaceFinish({
      roughness: 0.28,
      reflectivity: 'High',
      bumpStrength: 'Subtle',
      metalness: 0.85,
      reliefAmount: 1.15,
      reliefSource: 'normal',
      ior: 1.6,
      clearcoat: 0.4,
    });
    expect(tunedResolved).toEqual({
      roughness: 0.28,
      metalness: 0.85,
      reliefAmount: 1.15,
      reliefSource: 'normal',
      ior: 1.6,
      clearcoat: 0.4,
    });
  });
});
