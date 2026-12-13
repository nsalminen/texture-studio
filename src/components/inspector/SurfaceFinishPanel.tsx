import { useState } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  getDefaultReliefAmount,
  iorToEnscapeSpecularPercent,
  type ReliefSource,
  type RenderHints,
  type SurfaceFinishState,
} from '../../types/material';

interface SurfaceFinishPanelProps {
  value: SurfaceFinishState;
  defaultRoughness: number;
  defaultBumpStrength: RenderHints['bumpStrength'];
  notes?: string;
  pbrEnabled: boolean;
  hasNormalMap: boolean;
  hasRoughnessMap: boolean;
  hasHeightMap: boolean;
  hasMetalnessMap: boolean;
  onChange: (patch: Partial<SurfaceFinishState>) => void;
  onReset: () => void;
}

export function SurfaceFinishPanel({
  value,
  defaultRoughness,
  defaultBumpStrength,
  notes,
  pbrEnabled,
  hasNormalMap,
  hasRoughnessMap,
  hasHeightMap,
  hasMetalnessMap,
  onChange,
  onReset,
}: SurfaceFinishPanelProps) {
  const { t } = useI18n();
  const [tuningOpen, setTuningOpen] = useState(false);

  const defaultRelief = getDefaultReliefAmount(defaultBumpStrength);
  const usingRoughnessMap = pbrEnabled && hasRoughnessMap;
  const usingMetalnessMap = pbrEnabled && hasMetalnessMap;
  const hasReliefMap = hasNormalMap || hasHeightMap;
  const iorModified = Math.abs(value.ior - 1.5) > 0.005;
  const clearcoatModified = value.clearcoat > 0.005;
  const specularPercent = iorToEnscapeSpecularPercent(value.ior);

  const isModified =
    (!usingRoughnessMap && Math.abs(value.roughness - defaultRoughness) > 0.005) ||
    (!usingMetalnessMap && value.metalness > 0.005) ||
    (hasReliefMap && Math.abs(value.reliefAmount - defaultRelief) > 0.005) ||
    (hasNormalMap && hasHeightMap && value.reliefSource !== 'both') ||
    iorModified ||
    clearcoatModified;

  return (
    <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
          {t.surface.title}
        </p>
        {isModified && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#5c5c58] transition-colors hover:text-[#141414]"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.6} />
            {t.surface.resetBtn}
          </button>
        )}
      </div>

      {/* Primary Surface Controls */}
      <div className="mt-2.5 space-y-2.5">
        {/* Roughness */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="surface-roughness"
              onDoubleClick={() => {
                if (!usingRoughnessMap) onChange({ roughness: defaultRoughness });
              }}
              title={!usingRoughnessMap ? t.adjust.doubleClickReset : undefined}
              className={`select-none text-[11.5px] font-medium text-[#141414] ${
                usingRoughnessMap ? '' : 'cursor-pointer'
              }`}
            >
              {t.surface.roughnessLabel}
            </label>
            {usingRoughnessMap ? (
              <span className="rounded-full border border-[#eaeae7] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5c5c58]">
                {t.surface.fromRoughnessMap}
              </span>
            ) : (
              <span className="text-[11px] font-medium text-[#5c5c58] tabular-nums">
                {value.roughness.toFixed(2)}
              </span>
            )}
          </div>
          {!usingRoughnessMap && (
            <input
              id="surface-roughness"
              type="range"
              min={0.05}
              max={1.0}
              step={0.01}
              value={value.roughness}
              onChange={(e) => onChange({ roughness: Number(e.target.value) })}
              className="studio-slider"
              aria-label={t.surface.roughnessLabel}
            />
          )}
        </div>

        {/* Metallic */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="surface-metallic"
              onDoubleClick={() => {
                if (!usingMetalnessMap) onChange({ metalness: 0 });
              }}
              title={!usingMetalnessMap ? t.adjust.doubleClickReset : undefined}
              className={`select-none text-[11.5px] font-medium text-[#141414] ${
                usingMetalnessMap ? '' : 'cursor-pointer'
              }`}
            >
              {t.surface.metallicLabel}
            </label>
            {usingMetalnessMap ? (
              <span className="rounded-full border border-[#eaeae7] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5c5c58]">
                {t.surface.fromMetalnessMap}
              </span>
            ) : (
              <span className="text-[11px] font-medium text-[#5c5c58] tabular-nums">
                {Math.round(value.metalness * 100)}%
              </span>
            )}
          </div>
          {!usingMetalnessMap && (
            <input
              id="surface-metallic"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={value.metalness}
              onChange={(e) => onChange({ metalness: Number(e.target.value) })}
              className="studio-slider"
              aria-label={t.surface.metallicLabel}
            />
          )}
        </div>

        {/* Relief Strength & Source (shown when Normal or Height map is attached) */}
        {hasReliefMap && (
          <div className={`space-y-1.5 ${!pbrEnabled ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="surface-relief"
                onDoubleClick={() => {
                  if (pbrEnabled) onChange({ reliefAmount: defaultRelief });
                }}
                title={pbrEnabled ? t.adjust.doubleClickReset : undefined}
                className={`select-none text-[11.5px] font-medium text-[#141414] ${
                  pbrEnabled ? 'cursor-pointer' : ''
                }`}
              >
                {t.surface.reliefLabel}
              </label>
              <span className="text-[11px] font-medium text-[#5c5c58] tabular-nums">
                {value.reliefAmount.toFixed(2)}
              </span>
            </div>
            <input
              id="surface-relief"
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              disabled={!pbrEnabled}
              value={value.reliefAmount}
              onChange={(e) => onChange({ reliefAmount: Number(e.target.value) })}
              className="studio-slider disabled:cursor-not-allowed"
              aria-label={t.surface.reliefLabel}
            />

            {hasNormalMap && hasHeightMap && (
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#eaeae7] bg-white p-0.5">
                {(
                  [
                    {
                      id: 'normal' as ReliefSource,
                      label: t.inspector.reliefSourceNormal,
                      title: t.inspector.reliefSourceNormalTitle,
                    },
                    {
                      id: 'height' as ReliefSource,
                      label: t.inspector.reliefSourceHeight,
                      title: t.inspector.reliefSourceHeightTitle,
                    },
                    {
                      id: 'both' as ReliefSource,
                      label: t.inspector.reliefSourceBoth,
                      title: t.inspector.reliefSourceBothTitle,
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!pbrEnabled}
                    onClick={() => onChange({ reliefSource: opt.id })}
                    title={opt.title}
                    className={`rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors disabled:cursor-not-allowed ${
                      value.reliefSource === opt.id
                        ? 'bg-[#141414] text-white'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Finish Tuning (IOR / Specular & Clearcoat) */}
      <div className="mt-3 border-t border-[#eaeae7] pt-2.5">
        <button
          type="button"
          onClick={() => setTuningOpen((open) => !open)}
          aria-expanded={tuningOpen}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5c5c58] hover:text-[#141414]">
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform ${tuningOpen ? 'rotate-90' : ''}`}
              strokeWidth={1.6}
            />
            {t.surface.finishTuningTitle}
          </span>
          {(iorModified || clearcoatModified) && (
            <span className="flex items-center gap-1">
              {iorModified && (
                <span className="rounded-full border border-[#eaeae7] bg-white px-1.5 py-0.5 text-[9.5px] font-medium text-[#141414] tabular-nums">
                  IOR {value.ior.toFixed(2)}
                </span>
              )}
              {clearcoatModified && (
                <span className="rounded-full border border-[#eaeae7] bg-white px-1.5 py-0.5 text-[9.5px] font-medium text-[#141414] tabular-nums">
                  {t.surface.coatBadge(Math.round(value.clearcoat * 100))}
                </span>
              )}
            </span>
          )}
        </button>

        {tuningOpen && (
          <div className="mt-2.5 space-y-2.5">
            {/* IOR / Specular */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="surface-ior"
                  onDoubleClick={() => onChange({ ior: 1.5 })}
                  title={t.adjust.doubleClickReset}
                  className="cursor-pointer select-none text-[11.5px] font-medium text-[#141414]"
                >
                  {t.surface.iorLabel}
                </label>
                <span className="text-[11px] font-medium text-[#5c5c58] tabular-nums">
                  {value.ior.toFixed(2)} · {specularPercent}%
                </span>
              </div>
              <input
                id="surface-ior"
                type="range"
                min={1.1}
                max={2.0}
                step={0.01}
                value={value.ior}
                onChange={(e) => onChange({ ior: Number(e.target.value) })}
                className="studio-slider"
                aria-label={t.surface.iorLabel}
              />
              <p className="text-[10px] leading-snug text-[#8a8a84]">{t.surface.iorHint}</p>
            </div>

            {/* Clearcoat */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="surface-clearcoat"
                  onDoubleClick={() => onChange({ clearcoat: 0 })}
                  title={t.adjust.doubleClickReset}
                  className="cursor-pointer select-none text-[11.5px] font-medium text-[#141414]"
                >
                  {t.surface.clearcoatLabel}
                </label>
                <span className="text-[11px] font-medium text-[#5c5c58] tabular-nums">
                  {Math.round(value.clearcoat * 100)}%
                </span>
              </div>
              <input
                id="surface-clearcoat"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={value.clearcoat}
                onChange={(e) => onChange({ clearcoat: Number(e.target.value) })}
                className="studio-slider"
                aria-label={t.surface.clearcoatLabel}
              />
              <p className="text-[10px] leading-snug text-[#8a8a84]">{t.surface.clearcoatHint}</p>
            </div>
          </div>
        )}
      </div>

      {/* Optional AI Render Note */}
      {notes && (
        <p className="mt-2.5 border-t border-[#eaeae7] pt-2 text-[11px] leading-relaxed text-[#5c5c58]">
          {notes}
        </p>
      )}
    </div>
  );
}
