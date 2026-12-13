import { useState } from 'react';
import { Check, Eye, Layers } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  selectNanoBananaImageConfig,
  type PbrResolutionMode,
} from '../../lib/textureResampler';
import type { PbrMapRefs, PbrMapType } from '../../types/material';

interface PbrMapsSectionProps {
  pbrMaps?: PbrMapRefs;
  diffuseWidth: number;
  diffuseHeight: number;
  hasApiKey: boolean;
  isGenerating: boolean;
  mapStatuses: Partial<Record<PbrMapType, 'generating' | 'done' | 'error'>>;
  errorMessage: string | null;
  onGenerate: (mapTypes: PbrMapType[], resolutionMode: PbrResolutionMode) => void;
  onInspectChannel: (channel: PbrMapType) => void;
  onOpenSettings?: () => void;
}

export function PbrMapsSection({
  pbrMaps,
  diffuseWidth,
  diffuseHeight,
  hasApiKey,
  isGenerating,
  mapStatuses,
  errorMessage,
  onGenerate,
  onInspectChannel,
  onOpenSettings,
}: PbrMapsSectionProps) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Record<PbrMapType, boolean>>({
    normal: true,
    roughness: true,
    height: true,
  });
  const [resolutionMode, setResolutionMode] = useState<PbrResolutionMode>('1k');

  const diffuseTier = selectNanoBananaImageConfig(diffuseWidth, diffuseHeight).imageSize;
  const showResolutionSwitch = diffuseTier !== '1K';

  const rows: Array<{
    type: PbrMapType;
    label: string;
    desc: string;
    ready: boolean;
  }> = [
    {
      type: 'normal',
      label: t.pbr.normalLabel,
      desc: t.pbr.normalDesc,
      ready: Boolean(pbrMaps?.normalBlobId),
    },
    {
      type: 'roughness',
      label: t.pbr.roughnessLabel,
      desc: t.pbr.roughnessDesc,
      ready: Boolean(pbrMaps?.roughnessBlobId),
    },
    {
      type: 'height',
      label: t.pbr.heightLabel,
      desc: t.pbr.heightDesc,
      ready: Boolean(pbrMaps?.heightBlobId),
    },
  ];

  const selectedTypes = (['normal', 'roughness', 'height'] as PbrMapType[]).filter(
    (k) => selected[k]
  );
  const allSelectedReady =
    selectedTypes.length > 0 &&
    selectedTypes.every((k) => rows.find((r) => r.type === k)?.ready);
  const hasAnyReady = rows.some((r) => r.ready);

  return (
    <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            {t.pbr.title}
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-[#5c5c58]">{t.pbr.subtitle}</p>
        </div>
      </div>

      <div className="mt-2.5 space-y-1.5">
        {rows.map((row) => {
          const status = mapStatuses[row.type];
          return (
            <div
              key={row.type}
              className="flex items-center gap-2 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5"
            >
              <input
                type="checkbox"
                id={`pbr-check-${row.type}`}
                checked={selected[row.type]}
                disabled={isGenerating}
                onChange={(e) =>
                  setSelected((prev) => ({ ...prev, [row.type]: e.target.checked }))
                }
                className="h-3.5 w-3.5 shrink-0 accent-[#141414]"
              />
              <label
                htmlFor={`pbr-check-${row.type}`}
                className="min-w-0 flex-1 cursor-pointer select-none"
              >
                <p className="text-[11.5px] font-medium text-[#141414]">{row.label}</p>
                <p className="truncate text-[10px] text-[#8a8a84]">{row.desc}</p>
              </label>

              {status === 'generating' ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10px] font-medium text-[#5c5c58]">
                  <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-[#d4d4d0] border-t-[#141414]" />
                  {t.pbr.generatingBadge}
                </span>
              ) : row.ready ? (
                <button
                  type="button"
                  onClick={() => onInspectChannel(row.type)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
                  title={t.pbr.inspectChannelHint}
                >
                  <Check className="h-2.5 w-2.5" strokeWidth={2} />
                  {t.pbr.readyBadge}
                  <Eye className="ml-0.5 h-2.5 w-2.5 opacity-75" strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {showResolutionSwitch && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-[#5c5c58]">{t.pbr.resolutionLabel}</span>
          <div className="grid grid-cols-2 rounded-md border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
            {(
              [
                { mode: '1k', label: t.pbr.resolution1k },
                {
                  mode: 'match',
                  label: t.pbr.resolutionMatch(diffuseTier === '4K' ? '4K' : '2K'),
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                disabled={isGenerating}
                onClick={() => setResolutionMode(opt.mode)}
                className={`rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                  resolutionMode === opt.mode
                    ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {errorMessage && (
        <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
          {errorMessage}
        </p>
      )}

      <button
        type="button"
        disabled={!hasApiKey || isGenerating || selectedTypes.length === 0}
        onClick={() => onGenerate(selectedTypes, showResolutionSwitch ? resolutionMode : '1k')}
        className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#e6e6e3] disabled:text-[#8a8a84]"
      >
        {isGenerating ? (
          <>
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            <span>{t.pbr.generatingStatus}</span>
          </>
        ) : (
          <>
            <Layers className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>
              {allSelectedReady
                ? t.pbr.regenerateBtn(selectedTypes.length)
                : t.pbr.generateBtn(selectedTypes.length)}
            </span>
          </>
        )}
      </button>

      {!hasApiKey && onOpenSettings && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5">
          <span className="text-[10.5px] text-amber-900">{t.pbr.connectKeyHint}</span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="shrink-0 text-[10.5px] font-medium text-[#141414] underline underline-offset-2 hover:opacity-75"
          >
            {t.generate.openSettings}
          </button>
        </div>
      )}

      {hasAnyReady && (
        <p className="mt-1.5 text-center text-[10px] text-[#8a8a84]">
          {t.pbr.inspectChannelHint}
        </p>
      )}
    </div>
  );
}
