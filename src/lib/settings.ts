import { DEFAULT_STUDIO_SETTINGS, type StudioSettings } from '../types/settings';

const SETTINGS_STORAGE_KEY = 'surface-studio.settings.v1';

export function loadSettings(): StudioSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    return {
      ...DEFAULT_STUDIO_SETTINGS,
      ...parsed,
      language: parsed.language === 'ko' ? 'ko' : 'en',
      defaultSize:
        typeof parsed.defaultSize === 'number' && parsed.defaultSize >= 256 && parsed.defaultSize <= 4096
          ? parsed.defaultSize
          : DEFAULT_STUDIO_SETTINGS.defaultSize,
    };
  } catch {
    return { ...DEFAULT_STUDIO_SETTINGS };
  }
}

export function saveSettings(settings: StudioSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors for settings
  }
}

export async function fetchServerConfig(): Promise<{ hasServerApiKey: boolean }> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return { hasServerApiKey: false };
    const data = (await res.json()) as { hasServerApiKey?: boolean };
    return { hasServerApiKey: Boolean(data.hasServerApiKey) };
  } catch {
    return { hasServerApiKey: false };
  }
}
