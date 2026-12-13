import { useEffect, useState } from 'react';
import { Check, Eye, Layers, Lock } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  selectNanoBananaImageConfig,
  type PbrResolutionMode,
} from '../../lib/textureResampler';
import type {
  AiPbrMapType,
  ExtraPbrMapType,
  PbrMapOrigins,
  PbrMapRefs,
  PbrMapType,
} from '../../types/material';

interface PbrMapsSectionProps {
  versionId: string;
  pbrMaps?: PbrMapRefs;
  pbrMapOrigins?: PbrMapOrigins;
  diffuseWidth: number;
  diffuseHeight: number;
  hasApiKey: boolean;
  isGenerating: boolean;
  mapStatuses: Partial<Record<AiPbrMapType, 'generating' | 'done' | 'error'>>;
  errorMessage: string | null;
  onGenerate: (mapTypes: AiPbrMapType[], resolutionMode: PbrResolutionMode) => void;
  onInspectChannel: (channel: PbrMapType) => void;
  onOpenSettings?: () => void;
}

export function PbrMapsSection({
  versionId,
  pbrMaps,
  pbrMapOrigins,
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
  const [allowOverwriteIncluded, setAllowOverwriteIncluded] = useState(false);
  const [selected, setSelected] = useState<Record<AiPbrMapType, boolean>>(() => ({
    normal: pbrMapOrigins?.normal !== 'imported',
    roughness: pbrMapOrigins?.roughness !== 'imported',
    height: pbrMapOrigins?.height !== 'imported',
  }));
  const [resolutionMode, setResolutionMode] = useState<PbrResolutionMode>('1k');

  // Re-sync default selection and re-lock predefined maps when switching materials/versions
  useEffect(() => {
    setAllowOverwriteIncluded(false);
    setSelected({
      normal: pbrMapOrigins?.normal !== 'imported',
      roughness: pbrMapOrigins?.roughness !== 'imported',
      height: pbrMapOrigins?.height !== 'imported',
    });
  }, [versionId, pbrMapOrigins?.normal, pbrMapOrigins?.roughness, pbrMapOrigins?.height]);

  // After a partial failure, uncheck channels that already succeeded so 1 click retries only failed maps
  useEffect(() => {
    if (isGenerating || !errorMessage) return;
    const hasError = Object.values(mapStatuses).some((s) => s === 'error');
    const hasDone = Object.values(mapStatuses).some((s) => s === 'done');
    if (!hasError || !hasDone) return;
    setSelected((prev) => ({
      normal: mapStatuses.normal === 'done' ? false : prev.normal,
      roughness: mapStatuses.roughness === 'done' ? false : prev.roughness,
      height: mapStatuses.height === 'done' ? false : prev.height,
    }));
  }, [isGenerating, errorMessage, mapStatuses]);

  const diffuseTier = selectNanoBananaImageConfig(diffuseWidth, diffuseHeight).imageSize;
  const showResolutionSwitch = diffuseTier !== '1K';

  const rows: Array<{
    type: AiPbrMapType;
    label: string;
    desc: string;
    ready: boolean;
    predefined: boolean;
  }> = [
    {
      type: 'normal',
      label: t.pbr.normalLabel,
      desc: t.pbr.normalDesc,
      ready: Boolean(pbrMaps?.normalBlobId),
      predefined: Boolean(pbrMaps?.normalBlobId && pbrMapOrigins?.normal === 'imported'),
    },
    {
      type: 'roughness',
      label: t.pbr.roughnessLabel,
      desc: t.pbr.roughnessDesc,
      ready: Boolean(pbrMaps?.roughnessBlobId),
      predefined: Boolean(pbrMaps?.roughnessBlobId && pbrMapOrigins?.roughness === 'imported'),
    },
    {
      type: 'height',
      label: t.pbr.heightLabel,
      desc: t.pbr.heightDesc,
      ready: Boolean(pbrMaps?.heightBlobId),
      predefined: Boolean(pbrMaps?.heightBlobId && pbrMapOrigins?.height === 'imported'),
    },
  ];

  const extraIncluded: Array<{ type: ExtraPbrMapType; label: string }> = [
    ...(pbrMaps?.metalnessBlobId
      ? [{ type: 'metalness' as const, label: t.inspector.channelMetalness }]
      : []),
    ...(pbrMaps?.aoBlobId ? [{ type: 'ao' as const, label: t.inspector.channelAo }] : []),
    ...(pbrMaps?.opacityBlobId
      ? [{ type: 'opacity' as const, label: t.inspector.channelOpacity }]
      : []),
  ];

  const hasAnyPredefinedAiMap = rows.some((r) => r.predefined);
  const selectedTypes = rows
    .filter((r) => (!r.predefined || allowOverwriteIncluded) && selected[r.type])
    .map((r) => r.type);

  const allSelectedReady =
    selectedTypes.length > 0 &&
    selectedTypes.every((k) => rows.find((r) => r.type === k)?.ready);
  const hasAnyReady = rows.some((r) => r.ready) || extraIncluded.length > 0;

  const handleToggleAllowOverwrite = (checked: boolean) => {
    setAllowOverwriteIncluded(checked);
    if (!checked) {
      setSelected((prev) => ({
        normal: pbrMapOrigins?.normal === 'imported' ? false : prev.normal,
        roughness: pbrMapOrigins?.roughness === 'imported' ? false : prev.roughness,
        height: pbrMapOrigins?.height === 'imported' ? false : prev.height,
      }));
    }
  };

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
          const isLocked = row.predefined && !allowOverwriteIncluded;
          const isChecked = !isLocked && selected[row.type];

          return (
            <div
              key={row.type}
              className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${
                isLocked
                  ? 'border-[#ededeb] bg-[#fcfcfb]'
                  : 'border-[#eaeae7] bg-white'
              }`}
            >
              <input
                type="checkbox"
                id={`pbr-check-${row.type}`}
                checked={isChecked}
                disabled={isGenerating || isLocked}
                onChange={(e) =>
                  setSelected((prev) => ({ ...prev, [row.type]: e.target.checked }))
                }
                className="h-3.5 w-3.5 shrink-0 accent-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
              />
              <label
                htmlFor={`pbr-check-${row.type}`}
                className={`min-w-0 flex-1 select-none ${
                  isLocked ? 'cursor-default' : 'cursor-pointer'
                }`}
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
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    row.predefined
                      ? 'bg-[#f0f0ed] text-[#454542] hover:bg-[#e5e5e1]'
                      : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  }`}
                  title={t.pbr.inspectChannelHint}
                >
                  {row.predefined && isLocked ? (
                    <Lock className="h-2.5 w-2.5 opacity-75" strokeWidth={1.8} />
                  ) : (
                    <Check className="h-2.5 w-2.5" strokeWidth={2} />
                  )}
                  {row.predefined ? t.pbr.includedBadge : t.pbr.readyBadge}
                  <Eye className="ml-0.5 h-2.5 w-2.5 opacity-75" strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Extra Predefined Channels from Imported Packs (Metalness, Ambient Occlusion, Opacity) */}
      {extraIncluded.length > 0 && (
        <div className="mt-2.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-2">
          <p className="text-[10px] font-medium tracking-[0.04em] text-[#8a8a84] uppercase">
            {t.pbr.extraIncludedTitle}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {extraIncluded.map((item) => (
              <button
                key={item.type}
                type="button"
                onClick={() => onInspectChannel(item.type)}
                title={t.pbr.inspectChannelHint}
                className="inline-flex items-center gap-1 rounded-full border border-[#e6e6e3] bg-[#fafaf9] px-2 py-0.5 text-[10.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-white"
              >
                {item.label}
                <Eye className="h-2.5 w-2.5 text-[#5c5c58]" strokeWidth={1.7} />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Opt-in Unlock for Predefined Imported PBR Maps (Disabled by Default) */}
      {hasAnyPredefinedAiMap && (
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 px-0.5 text-[11px] text-[#5c5c58] select-none hover:text-[#141414]">
          <input
            type="checkbox"
            checked={allowOverwriteIncluded}
            disabled={isGenerating}
            onChange={(e) => handleToggleAllowOverwrite(e.target.checked)}
            className="h-3 w-3 shrink-0 accent-[#141414]"
          />
          <span>{t.pbr.allowOverwriteIncluded}</span>
        </label>
      )}

      {showResolutionSwitch && selectedTypes.length > 0 && (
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

      {!hasApiKey && selectedTypes.length > 0 && onOpenSettings && (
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
          {hasAnyPredefinedAiMap && !allowOverwriteIncluded && selectedTypes.length === 0
            ? t.pbr.predefinedLockedHint
            : t.pbr.inspectChannelHint}
        </p>
      )}
    </div>
  );
}
