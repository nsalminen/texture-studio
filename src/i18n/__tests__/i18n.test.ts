import { describe, expect, it } from 'vitest';
import {
  COLOR_FAMILIES,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
} from '../../types/material';
import { getMessages } from '../I18nContext';

describe('English & Korean i18n dictionaries', () => {
  const en = getMessages('en');
  const ko = getMessages('ko');

  it('uses Texture Studio brand name cleanly in both locales', () => {
    expect(en.brandName).toBe('Texture Studio');
    expect(ko.brandName).toBe('Texture Studio');
  });

  it('provides localized labels for every category, color family, and surface finish', () => {
    for (const cat of MATERIAL_CATEGORIES) {
      expect(en.enums.categories[cat]).toBeTruthy();
      expect(ko.enums.categories[cat]).toBeTruthy();
    }
    for (const cf of COLOR_FAMILIES) {
      expect(en.enums.colorFamilies[cf]).toBeTruthy();
      expect(ko.enums.colorFamilies[cf]).toBeTruthy();
    }
    for (const fin of SURFACE_FINISHES) {
      expect(en.enums.finishes[fin]).toBeTruthy();
      expect(ko.enums.finishes[fin]).toBeTruthy();
    }
  });

  it('formats dynamic strings cleanly in both English and Korean', () => {
    expect(en.generate.generateCta(1000, 1000)).toBe('Generate 1000×1000 Texture');
    expect(ko.generate.generateCta(1000, 1000)).toBe('1000×1000 텍스처 생성');
    expect(ko.library.materialCount(3)).toBe('재질 3개');
  });
});
