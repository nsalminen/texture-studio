import {
  DEFAULT_STUDIO_SETTINGS,
  snapToResolutionTierPx,
  type StudioSettings,
} from '../types/settings';

const SETTINGS_STORAGE_KEY = 'surface-studio.settings.v1';
const NB3_MIGRATION_KEY = 'texture-studio.migrated-nb3';
const METRIC_MIGRATION_KEY = 'texture-studio.migrated-metric-cm';

export function loadSettings(): StudioSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;

    // One-time migration: upgrade prior default (2.1) to Nano Banana 3 automatically
    let model = parsed.model || DEFAULT_STUDIO_SETTINGS.model;
    if (!window.localStorage.getItem(NB3_MIGRATION_KEY)) {
      if (model === 'gemini-nano-banana-2.1' && !parsed.useCustomModel) {
        model = 'gemini-nano-banana-3';
      }
      window.localStorage.setItem(NB3_MIGRATION_KEY, '1');
    }

    // One-time migration: switch prior imperial default ('in') to metric ('cm')
    let preferredUnit =
      parsed.preferredUnit === 'cm' ||
      parsed.preferredUnit === 'mm' ||
      parsed.preferredUnit === 'in'
        ? parsed.preferredUnit
        : DEFAULT_STUDIO_SETTINGS.preferredUnit;
    if (!window.localStorage.getItem(METRIC_MIGRATION_KEY)) {
      if (preferredUnit === 'in') {
        preferredUnit = 'cm';
      }
      window.localStorage.setItem(METRIC_MIGRATION_KEY, '1');
    }

    const thinkingLevel =
      parsed.thinkingLevel === 'minimal' ||
      parsed.thinkingLevel === 'medium' ||
      parsed.thinkingLevel === 'high'
        ? parsed.thinkingLevel
        : DEFAULT_STUDIO_SETTINGS.thinkingLevel;

    return {
      ...DEFAULT_STUDIO_SETTINGS,
      ...parsed,
      model,
      preferredUnit,
      thinkingLevel,
      language: parsed.language === 'ko' ? 'ko' : 'en',
      defaultSize:
        typeof parsed.defaultSize === 'number' && parsed.defaultSize >= 256 && parsed.defaultSize <= 4096
          ? snapToResolutionTierPx(parsed.defaultSize)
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
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalServer =
    import.meta.env.DEV || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (!isLocalServer) {
    return { hasServerApiKey: false };
  }

  try {
    const res = await fetch('/api/config');
    if (!res.ok) return { hasServerApiKey: false };
    const data = (await res.json()) as { hasServerApiKey?: boolean };
    return { hasServerApiKey: Boolean(data.hasServerApiKey) };
  } catch {
    return { hasServerApiKey: false };
  }
}
