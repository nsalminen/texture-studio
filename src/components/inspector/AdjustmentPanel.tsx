import { Check, GitBranchPlus, RotateCcw } from 'lucide-react';
import {
  DEFAULT_ADJUSTMENTS,
  areAdjustmentsDefault,
  areAdjustmentsEqual,
  type ImageAdjustments,
} from '../../types/material';

interface AdjustmentPanelProps {
  draft: ImageAdjustments;
  saved: ImageAdjustments;
  onChange: (next: ImageAdjustments) => void;
  onSaveNewVersion: () => void;
  onUpdateCurrentVersion: () => void;
  isSaving?: boolean;
}

interface SliderSpec {
  key: keyof ImageAdjustments;
  label: string;
  min: number;
  max: number;
  suffix?: string;
  hintLeft?: string;
  hintRight?: string;
}

const SLIDERS: SliderSpec[] = [
  { key: 'hue', label: 'Hue', min: -180, max: 180, suffix: '°' },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'brightness', label: 'Brightness', min: -50, max: 50 },
  { key: 'contrast', label: 'Contrast', min: -50, max: 50 },
  {
    key: 'warmth',
    label: 'Warmth / Temp',
    min: -50,
    max: 50,
    hintLeft: 'Cool',
    hintRight: 'Warm',
  },
  { key: 'exposure', label: 'Exposure', min: -50, max: 50 },
];

const STUDIO_TONE_PRESETS: Array<{ label: string; patch: Partial<ImageAdjustments> }> = [
  { label: 'Warmer', patch: { warmth: 14, saturation: 4 } },
  { label: 'Cooler', patch: { warmth: -14, saturation: -4 } },
  { label: 'Lift Tone', patch: { brightness: 10, exposure: 8, contrast: -6 } },
  { label: 'Muted Matte', patch: { saturation: -18, contrast: -10 } },
];

export function AdjustmentPanel({
  draft,
  saved,
  onChange,
  onSaveNewVersion,
  onUpdateCurrentVersion,
  isSaving,
}: AdjustmentPanelProps) {
  const isDirty = !areAdjustmentsEqual(draft, saved);
  const isDefault = areAdjustmentsDefault(draft);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            Non-Destructive Tone
          </p>
          {!isDefault && (
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_ADJUSTMENTS })}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5c5c58] hover:text-[#141414]"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.6} />
              Reset All
            </button>
          )}
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[#8a8a84]">
          Live-synced across 2D swatch, tiled seam check, 3D cube, and baked exports. Double-click
          any label to reset.
        </p>
      </div>

      {/* Quick Interior Presets */}
      <div className="flex flex-wrap gap-1.5">
        {STUDIO_TONE_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange({ ...DEFAULT_ADJUSTMENTS, ...preset.patch })}
            className="rounded-full border border-[#e6e6e3] bg-[#fafaf9] px-2.5 py-1 text-[11.5px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Sliders */}
      <div className="space-y-4">
        {SLIDERS.map((s) => {
          const val = draft[s.key];
          return (
            <div key={s.key} className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`adj-${s.key}`}
                  onDoubleClick={() => onChange({ ...draft, [s.key]: 0 })}
                  title="Double-click to reset to 0"
                  className="cursor-pointer select-none text-[12.5px] font-medium text-[#141414]"
                >
                  {s.label}
                </label>
                <button
                  type="button"
                  onDoubleClick={() => onChange({ ...draft, [s.key]: 0 })}
                  onClick={() => {
                    if (val !== 0) onChange({ ...draft, [s.key]: 0 });
                  }}
                  title={val !== 0 ? 'Click to reset to 0' : undefined}
                  className={`text-[12px] font-medium tabular-nums ${
                    val !== 0 ? 'text-[#141414] underline decoration-[#d4d4d0] underline-offset-2' : 'text-[#8a8a84]'
                  }`}
                >
                  {val > 0 ? `+${val}` : val}
                  {s.suffix ?? ''}
                </button>
              </div>
              <input
                id={`adj-${s.key}`}
                type="range"
                min={s.min}
                max={s.max}
                step={1}
                value={val}
                onChange={(e) => onChange({ ...draft, [s.key]: Number(e.target.value) })}
                className="studio-slider"
              />
              {s.hintLeft && s.hintRight && (
                <div className="flex justify-between text-[10px] text-[#8a8a84]">
                  <span>{s.hintLeft}</span>
                  <span>{s.hintRight}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Save / Versioning Actions */}
      <div className="space-y-2 border-t border-[#e6e6e3] pt-4">
        <button
          type="button"
          disabled={!isDirty || isSaving}
          onClick={onSaveNewVersion}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#e6e6e3] disabled:text-[#8a8a84]"
        >
          <GitBranchPlus className="h-3.5 w-3.5" strokeWidth={1.6} />
          Save as New Version (0 KB extra)
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={onUpdateCurrentVersion}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.6} />
            Update Current
          </button>

          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={() => onChange({ ...saved })}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Revert Unsaved
          </button>
        </div>
      </div>
    </div>
  );
}
