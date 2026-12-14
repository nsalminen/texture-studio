import { Check, GitBranchPlus, RotateCcw, RotateCw } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  DEFAULT_ADJUSTMENTS,
  areAdjustmentsDefault,
  areAdjustmentsEqual,
  normalizeTextureRotation,
  type ImageAdjustments,
} from '../../types/material';

type NumericSliderKey =
  | 'hue'
  | 'saturation'
  | 'brightness'
  | 'contrast'
  | 'warmth'
  | 'exposure'
  | 'evenLighting';

interface AdjustmentPanelProps {
  draft: ImageAdjustments;
  saved: ImageAdjustments;
  onChange: (next: ImageAdjustments) => void;
  onSaveNewVersion: () => void;
  onUpdateCurrentVersion: () => void;
  isSaving?: boolean;
}

export function AdjustmentPanel({
  draft,
  saved,
  onChange,
  onSaveNewVersion,
  onUpdateCurrentVersion,
  isSaving,
}: AdjustmentPanelProps) {
  const { t } = useI18n();
  const isDirty = !areAdjustmentsEqual(draft, saved);
  const isDefault = areAdjustmentsDefault(draft);
  const rotation = normalizeTextureRotation(draft.rotation);

  const rotateBy = (delta: number) => {
    const next = normalizeTextureRotation(rotation + delta);
    onChange({ ...draft, rotation: next });
  };

  const sliders: Array<{
    key: NumericSliderKey;
    label: string;
    min: number;
    max: number;
    suffix?: string;
    unsigned?: boolean;
    hintLeft?: string;
    hintRight?: string;
  }> = [
    { key: 'hue', label: t.adjust.hue, min: -180, max: 180, suffix: '°' },
    { key: 'saturation', label: t.adjust.saturation, min: -100, max: 100 },
    { key: 'brightness', label: t.adjust.brightness, min: -50, max: 50 },
    { key: 'contrast', label: t.adjust.contrast, min: -50, max: 50 },
    {
      key: 'warmth',
      label: t.adjust.warmth,
      min: -50,
      max: 50,
      hintLeft: t.adjust.cool,
      hintRight: t.adjust.warm,
    },
    { key: 'exposure', label: t.adjust.exposure, min: -50, max: 50 },
    {
      key: 'evenLighting',
      label: t.adjust.evenLighting,
      min: 0,
      max: 100,
      suffix: '%',
      unsigned: true,
    },
  ];

  const presets: Array<{ label: string; patch: Partial<ImageAdjustments> }> = [
    { label: t.adjust.presetWarmer, patch: { warmth: 14, saturation: 4 } },
    { label: t.adjust.presetCooler, patch: { warmth: -14, saturation: -4 } },
    { label: t.adjust.presetLift, patch: { brightness: 10, exposure: 8, contrast: -6 } },
    { label: t.adjust.presetMuted, patch: { saturation: -18, contrast: -10 } },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] leading-snug text-[#8a8a84]">{t.adjust.description}</p>
        {!isDefault && (
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_ADJUSTMENTS })}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#5c5c58] hover:text-[#141414]"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.6} />
            {t.adjust.resetAll}
          </button>
        )}
      </div>

      {/* Quick Interior Presets */}
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() =>
              onChange({
                ...DEFAULT_ADJUSTMENTS,
                evenLighting: draft.evenLighting ?? 0,
                rotation,
                ...preset.patch,
              })
            }
            className="rounded-full border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-0.5 text-[11px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Lossless 90° Rotation (Diffuse + PBR maps & normal vectors) */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11.5px] font-medium text-[#141414]">{t.adjust.rotateLabel}</span>
          {rotation !== 0 && (
            <button
              type="button"
              onClick={() => onChange({ ...draft, rotation: 0 })}
              title={t.adjust.clickReset}
              className="rounded bg-[#141414] px-1.5 py-0.25 text-[10px] font-medium text-white tabular-nums transition-opacity hover:opacity-80"
            >
              {rotation}°
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => rotateBy(-90)}
            title={t.adjust.rotateCcwTitle}
            className="inline-flex items-center gap-1 rounded-md border border-[#eaeae7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] tabular-nums transition-colors hover:border-[#141414]"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.6} />
            90°
          </button>
          <button
            type="button"
            onClick={() => rotateBy(90)}
            title={t.adjust.rotateCwTitle}
            className="inline-flex items-center gap-1 rounded-md border border-[#eaeae7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] tabular-nums transition-colors hover:border-[#141414]"
          >
            <RotateCw className="h-3 w-3" strokeWidth={1.6} />
            90°
          </button>
          <button
            type="button"
            onClick={() => rotateBy(180)}
            title={t.adjust.rotate180Title}
            className="inline-flex items-center rounded-md border border-[#eaeae7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] tabular-nums transition-colors hover:border-[#141414]"
          >
            180°
          </button>
        </div>
      </div>

      {/* Sliders */}
      <div className="space-y-2">
        {sliders.map((s) => {
          const val = draft[s.key] ?? 0;
          return (
            <div key={s.key} className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`adj-${s.key}`}
                  onDoubleClick={() => onChange({ ...draft, [s.key]: 0 })}
                  title={t.adjust.doubleClickReset}
                  className="cursor-pointer select-none text-[12px] font-medium text-[#141414]"
                >
                  {s.label}
                </label>
                <button
                  type="button"
                  onDoubleClick={() => onChange({ ...draft, [s.key]: 0 })}
                  onClick={() => {
                    if (val !== 0) onChange({ ...draft, [s.key]: 0 });
                  }}
                  title={val !== 0 ? t.adjust.clickReset : undefined}
                  className={`text-[11.5px] font-medium tabular-nums ${
                    val !== 0
                      ? 'text-[#141414] underline decoration-[#d4d4d0] underline-offset-2'
                      : 'text-[#8a8a84]'
                  }`}
                >
                  {!s.unsigned && val > 0 ? `+${val}` : val}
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
      <div className="space-y-2 border-t border-[#eaeae7] pt-3">
        <button
          type="button"
          disabled={!isDirty || isSaving}
          onClick={onSaveNewVersion}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-2 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
        >
          <GitBranchPlus className="h-3.5 w-3.5" strokeWidth={1.6} />
          {t.adjust.saveNewVersion}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={onUpdateCurrentVersion}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.adjust.updateCurrent}
          </button>

          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={() => onChange({ ...saved })}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {t.adjust.revertUnsaved}
          </button>
        </div>
      </div>
    </div>
  );
}
