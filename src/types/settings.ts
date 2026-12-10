export type MeasurementUnit = 'in' | 'cm' | 'mm';
export type Locale = 'en' | 'ko';
export type StudioThinkingLevel = 'minimal' | 'medium' | 'high';

export interface ResolutionTier {
  label: '1K' | '2K' | '3K' | '4K';
  px: 1024 | 2048 | 3072 | 4096;
}

export const RESOLUTION_TIERS: readonly ResolutionTier[] = [
  { label: '1K', px: 1024 },
  { label: '2K', px: 2048 },
  { label: '3K', px: 3072 },
  { label: '4K', px: 4096 },
] as const;

export function snapToResolutionTierPx(size: number): 1024 | 2048 | 3072 | 4096 {
  if (size > 3584) return 4096;
  if (size > 2560) return 3072;
  if (size > 1536) return 2048;
  return 1024;
}

export function supportsThinkingConfig(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.includes('nano-banana-3') || lower.includes('nano-banana-2.1');
}

export interface NanoBananaModelOption {
  id: string;
  label: string;
  description: string;
}

export const NANO_BANANA_MODELS: NanoBananaModelOption[] = [
  {
    id: 'gemini-nano-banana-3',
    label: 'Nano Banana 3',
    description: 'Latest flagship · highest material fidelity & 1K–4K output',
  },
  {
    id: 'gemini-nano-banana-2.1',
    label: 'Nano Banana 2.1',
    description: 'Previous flagship · 1K–4K & multi-cue reference',
  },
  {
    id: 'gemini-3.1-flash-image',
    label: 'Nano Banana 2',
    description: 'Fast workhorse for rapid iteration',
  },
  {
    id: 'gemini-3-pro-image-preview',
    label: 'Nano Banana Pro',
    description: 'High reasoning for complex weaves & tiles',
  },
];

export interface StudioSettings {
  apiKey: string;
  model: string;
  customModel: string;
  useCustomModel: boolean;
  defaultSize: number;
  defaultSeamless: boolean;
  preferredUnit: MeasurementUnit;
  language: Locale;
  thinkingLevel: StudioThinkingLevel;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  apiKey: '',
  model: 'gemini-nano-banana-3',
  customModel: '',
  useCustomModel: false,
  defaultSize: 1024,
  defaultSeamless: true,
  preferredUnit: 'in',
  language: 'en',
  thinkingLevel: 'high',
};

export function getActiveModelId(settings: StudioSettings): string {
  if (settings.useCustomModel && settings.customModel.trim().length > 0) {
    return settings.customModel.trim();
  }
  return settings.model || DEFAULT_STUDIO_SETTINGS.model;
}
