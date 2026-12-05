export type MeasurementUnit = 'in' | 'cm' | 'mm';

export interface NanoBananaModelOption {
  id: string;
  label: string;
  description: string;
}

export const NANO_BANANA_MODELS: NanoBananaModelOption[] = [
  {
    id: 'gemini-nano-banana-2.1',
    label: 'Nano Banana 2.1',
    description: 'Latest flagship (1K–4K, high material fidelity & multi-cue reference)',
  },
  {
    id: 'gemini-3.1-flash-image',
    label: 'Nano Banana 2',
    description: 'Fast workhorse model for rapid material iteration',
  },
  {
    id: 'gemini-3-pro-image-preview',
    label: 'Nano Banana Pro',
    description: 'High-reasoning model for intricate weaves, veins & geometric tile patterns',
  },
  {
    id: 'gemini-2.5-flash-image',
    label: 'Nano Banana Classic',
    description: 'Lightweight legacy Flash image model',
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
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  apiKey: '',
  model: 'gemini-nano-banana-2.1',
  customModel: '',
  useCustomModel: false,
  defaultSize: 1000,
  defaultSeamless: true,
  preferredUnit: 'in',
};

export function getActiveModelId(settings: StudioSettings): string {
  if (settings.useCustomModel && settings.customModel.trim().length > 0) {
    return settings.customModel.trim();
  }
  return settings.model || DEFAULT_STUDIO_SETTINGS.model;
}
