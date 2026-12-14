import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Grid3X3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { getImageBlob } from '../../lib/db';
import { normalizeHexColor } from '../../lib/promptBuilder';
import { selectNanoBananaImageConfig } from '../../lib/textureResampler';
import { formatPhysicalScale, unitToCm } from '../../lib/units';
import type {
  ImageBlobRecord,
  MaterialRecord,
  MaterialVersionRecord,
  PhysicalScale,
  SamplePoint,
} from '../../types/material';
import { RESOLUTION_TIERS, type MeasurementUnit, type StudioSettings } from '../../types/settings';

interface SurfaceAreaPreset {
  id: string;
  label: string;
  cm: number;
}

function getSurfaceAreaPresets(unit: MeasurementUnit): SurfaceAreaPreset[] {
  switch (unit) {
    case 'in':
      return [
        { id: '24in', label: '24"', cm: Math.round(24 * 2.54) },
        { id: '48in', label: '48"', cm: Math.round(48 * 2.54) },
        { id: '96in', label: '96"', cm: Math.round(96 * 2.54) },
      ];
    case 'mm':
      return [
        { id: '600mm', label: '600 mm', cm: 60 },
        { id: '1200mm', label: '1200 mm', cm: 120 },
        { id: '2400mm', label: '2400 mm', cm: 240 },
      ];
    case 'cm':
    default:
      return [
        { id: '60cm', label: '60 cm', cm: 60 },
        { id: '120cm', label: '120 cm', cm: 120 },
        { id: '240cm', label: '240 cm', cm: 240 },
      ];
  }
}

interface GenerationPanelProps {
  samplePoint: SamplePoint | null;
  settings: StudioSettings;
  hasApiKey: boolean;
  isGenerating: boolean;
  statusMessage: string;
  errorMessage: string | null;
  activeMaterial: MaterialRecord | null;
  activeVersion: MaterialVersionRecord | null;
  onGenerate: (opts: {
    width: number;
    height: number;
    seamless: boolean;
    physicalScale?: PhysicalScale;
    supplementalRequest: string;
    targetHex?: string;
  }) => void;
  onIterate: (opts: {
    mode: 'redo' | 'refine';
    width: number;
    height: number;
    seamless: boolean;
    supplementalRequest: string;
  }) => void;
  onResetToNewSample: () => void;
  onOpenInspector: (materialId: string) => void;
  onOpenSettings: () => void;
}

export function GenerationPanel({
  samplePoint,
  settings,
  hasApiKey,
  isGenerating,
  statusMessage,
  errorMessage,
  activeMaterial,
  activeVersion,
  onGenerate,
  onIterate,
  onResetToNewSample,
  onOpenInspector,
  onOpenSettings,
}: GenerationPanelProps) {
  const { t } = useI18n();
  const [width, setWidth] = useState(settings.defaultSize);
  const [height, setHeight] = useState(settings.defaultSize);
  const [customDims, setCustomDims] = useState(false);
  const [surfaceAreaCm, setSurfaceAreaCm] = useState<number | null>(null);
  const [customAreaMode, setCustomAreaMode] = useState(false);
  const [customAreaInput, setCustomAreaInput] = useState<string>(() =>
    settings.preferredUnit === 'in' ? '48' : settings.preferredUnit === 'mm' ? '1200' : '120'
  );
  const [seamless, setSeamless] = useState(settings.defaultSeamless);
  const [useTargetHex, setUseTargetHex] = useState(false);
  const [targetHex, setTargetHex] = useState('#D8CFC2');
  const [initialNote, setInitialNote] = useState('');
  const [supplementalNote, setSupplementalNote] = useState('');
  const [refineFromCurrent, setRefineFromCurrent] = useState(true);
  const [previewMode, setPreviewMode] = useState<'single' | 'tile'>('single');
  const [activeBlob, setActiveBlob] = useState<ImageBlobRecord | null>(null);

  useEffect(() => {
    setWidth(settings.defaultSize);
    setHeight(settings.defaultSize);
  }, [settings.defaultSize]);

  useEffect(() => {
    if (!customAreaMode) {
      setCustomAreaInput(
        settings.preferredUnit === 'in' ? '48' : settings.preferredUnit === 'mm' ? '1200' : '120'
      );
    }
  }, [settings.preferredUnit, customAreaMode]);

  useEffect(() => {
    if (!activeVersion) {
      setActiveBlob(null);
      return;
    }
    let cancelled = false;
    void getImageBlob(activeVersion.baseBlobId).then((blob) => {
      if (!cancelled) setActiveBlob(blob);
    });
    return () => {
      cancelled = true;
    };
  }, [activeVersion]);

  const previewUrl = activeBlob
    ? getOrCreateBlobUrl(`blob-full-${activeBlob.id}`, activeBlob.blob)
    : null;

  const handleSelectPreset = (size: number) => {
    setWidth(size);
    setHeight(size);
    setCustomDims(false);
  };

  const clampDim = (val: number) => Math.max(256, Math.min(4096, Math.round(val) || 1024));

  const areaPresets = getSurfaceAreaPresets(settings.preferredUnit);

  const resolveSelectedPhysicalScale = (): PhysicalScale | undefined => {
    if (customAreaMode) {
      const parsed = Number(customAreaInput);
      if (Number.isFinite(parsed) && parsed > 0) {
        const cm = Math.max(5, Math.min(2000, Math.round(unitToCm(parsed, settings.preferredUnit))));
        return { widthCm: cm, heightCm: cm };
      }
      return undefined;
    }
    if (surfaceAreaCm && surfaceAreaCm > 0) {
      return { widthCm: surfaceAreaCm, heightCm: surfaceAreaCm };
    }
    return undefined;
  };

  const handleSubmitInitial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!samplePoint || isGenerating) return;
    const resolvedHex = useTargetHex ? normalizeHexColor(targetHex) ?? undefined : undefined;
    onGenerate({
      width: clampDim(width),
      height: clampDim(height),
      seamless,
      physicalScale: resolveSelectedPhysicalScale(),
      supplementalRequest: initialNote.trim(),
      targetHex: resolvedHex,
    });
  };

  const handleSubmitSupplemental = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaterial || !activeVersion || isGenerating || !supplementalNote.trim()) return;
    onIterate({
      mode: refineFromCurrent ? 'refine' : 'redo',
      width: clampDim(width),
      height: clampDim(height),
      seamless,
      supplementalRequest: supplementalNote.trim(),
    });
    setSupplementalNote('');
  };

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-[#eaeae7] bg-white">
      <div className="shrink-0 border-b border-[#eaeae7] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
              {t.generate.eyebrow}
            </p>
            <h2 className="mt-0.5 truncate text-[14.5px] font-medium text-[#141414]">
              {activeMaterial ? activeMaterial.name : t.generate.defaultTitle}
            </h2>
          </div>
          {activeMaterial && (
            <button
              type="button"
              onClick={onResetToNewSample}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#eaeae7] px-2 py-1 text-[11px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
              title={t.generate.newSurfaceTitle}
            >
              <Plus className="h-3 w-3" strokeWidth={1.6} />
              {t.generate.newSurface}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4">
        {/* Missing API Key Banner */}
        {!hasApiKey && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
            <p className="text-[12px] font-medium text-amber-900">{t.generate.missingKeyTitle}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/90">
              {t.generate.missingKeyBody}
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-[#141414] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-[#2a2a28]"
            >
              <SlidersHorizontal className="h-3 w-3" strokeWidth={1.6} />
              {t.generate.openSettings}
            </button>
          </div>
        )}

        {/* Resolution Selector */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.generate.sizeLabel}
              </label>
              {customDims && (
                <span className="rounded-full border border-[#eaeae7] bg-[#fafaf9] px-1.5 py-0.5 text-[10px] font-medium text-[#5c5c58] tabular-nums">
                  {t.generate.customTierBadge(
                    selectNanoBananaImageConfig(clampDim(width), clampDim(height)).imageSize
                  )}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCustomDims((c) => !c)}
              className="text-[11px] font-medium text-[#5c5c58] underline decoration-[#d4d4d0] underline-offset-2 hover:text-[#141414]"
            >
              {customDims ? t.generate.usePresets : t.generate.customSize}
            </button>
          </div>

          {!customDims ? (
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {RESOLUTION_TIERS.map((tier) => {
                const selected = width === tier.px && height === tier.px;
                return (
                  <button
                    key={tier.label}
                    type="button"
                    onClick={() => handleSelectPreset(tier.px)}
                    title={`${tier.px} × ${tier.px} px`}
                    className={`rounded-lg border py-1.5 text-[12px] font-medium tabular-nums transition-colors ${
                      selected
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#eaeae7] bg-[#fafaf9] text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
                    }`}
                  >
                    {tier.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <div className="flex items-center rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 focus-within:border-[#141414] focus-within:bg-white">
                <span className="text-[11px] font-medium text-[#8a8a84]">W</span>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  className="w-full bg-transparent text-right text-[12.5px] font-medium text-[#141414] tabular-nums focus:outline-none"
                />
                <span className="ml-1 text-[10.5px] text-[#8a8a84]">px</span>
              </div>
              <div className="flex items-center rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 focus-within:border-[#141414] focus-within:bg-white">
                <span className="text-[11px] font-medium text-[#8a8a84]">H</span>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value))}
                  className="w-full bg-transparent text-right text-[12.5px] font-medium text-[#141414] tabular-nums focus:outline-none"
                />
                <span className="ml-1 text-[10.5px] text-[#8a8a84]">px</span>
              </div>
            </div>
          )}
        </div>

        {/* Surface Area Selector (Initial Generation) */}
        {!activeMaterial && (
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.generate.surfaceAreaLabel}
              </label>
              <button
                type="button"
                onClick={() => {
                  setCustomAreaMode((prev) => {
                    const next = !prev;
                    if (!next && surfaceAreaCm === null) {
                      setSurfaceAreaCm(null);
                    }
                    return next;
                  });
                }}
                className="text-[11px] font-medium text-[#5c5c58] underline decoration-[#d4d4d0] underline-offset-2 hover:text-[#141414]"
              >
                {customAreaMode ? t.generate.usePresets : t.generate.customSize}
              </button>
            </div>

            {!customAreaMode ? (
              <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSurfaceAreaCm(null)}
                  className={`rounded-lg border py-1.5 text-[11.5px] font-medium transition-colors ${
                    surfaceAreaCm === null
                      ? 'border-[#141414] bg-[#141414] text-white'
                      : 'border-[#eaeae7] bg-[#fafaf9] text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
                  }`}
                >
                  {t.generate.surfaceAreaAuto}
                </button>
                {areaPresets.map((preset) => {
                  const selected = surfaceAreaCm === preset.cm;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSurfaceAreaCm(preset.cm)}
                      title={`${preset.label} × ${preset.label}`}
                      className={`rounded-lg border py-1.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                        selected
                          ? 'border-[#141414] bg-[#141414] text-white'
                          : 'border-[#eaeae7] bg-[#fafaf9] text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex flex-1 items-center rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 focus-within:border-[#141414] focus-within:bg-white">
                  <span className="text-[11px] font-medium text-[#8a8a84]">
                    {t.generate.surfaceAreaSquareLabel}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={20000}
                    step="any"
                    value={customAreaInput}
                    onChange={(e) => setCustomAreaInput(e.target.value)}
                    className="w-full bg-transparent text-right text-[12.5px] font-medium text-[#141414] tabular-nums focus:outline-none"
                  />
                  <span className="ml-1 text-[10.5px] text-[#8a8a84]">
                    {settings.preferredUnit}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] text-[#8a8a84] tabular-nums">
                  {(() => {
                    const resolved = resolveSelectedPhysicalScale();
                    return resolved
                      ? formatPhysicalScale(
                          resolved.widthCm,
                          resolved.heightCm,
                          settings.preferredUnit
                        )
                      : '—';
                  })()}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Seamless Toggle */}
        <div className="flex items-center justify-between rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-2">
          <div>
            <p className="text-[12px] font-medium text-[#141414]">{t.generate.seamlessTitle}</p>
            <p className="text-[10.5px] text-[#8a8a84]">{t.generate.seamlessDesc}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={seamless}
            onClick={() => setSeamless((s) => !s)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              seamless ? 'bg-[#141414]' : 'bg-[#d4d4d0]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                seamless ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Optional Exact HEX Pigment Lock (Nano Banana 3) */}
        {!activeMaterial && (
          <div className="rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-[#141414]">{t.generate.hexLockTitle}</p>
                <p className="text-[10.5px] text-[#8a8a84]">{t.generate.hexLockDesc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={useTargetHex}
                onClick={() => {
                  if (!useTargetHex && samplePoint?.sampledHex) {
                    setTargetHex(samplePoint.sampledHex);
                  }
                  setUseTargetHex((v) => !v);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  useTargetHex ? 'bg-[#141414]' : 'bg-[#d4d4d0]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                    useTargetHex ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {useTargetHex && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="color"
                  value={normalizeHexColor(targetHex) ?? '#D8CFC2'}
                  onChange={(e) => setTargetHex(e.target.value.toUpperCase())}
                  className="h-7 w-9 shrink-0 cursor-pointer rounded border border-[#eaeae7] bg-white p-0.5"
                  aria-label={t.generate.hexLockTitle}
                />
                <input
                  type="text"
                  value={targetHex}
                  onChange={(e) => setTargetHex(e.target.value.toUpperCase())}
                  placeholder={t.generate.hexPlaceholder}
                  maxLength={7}
                  className="min-w-0 flex-1 rounded-md border border-[#eaeae7] bg-white px-2.5 py-1 font-mono text-[12px] text-[#141414] focus:border-[#141414] focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        {/* Initial Generate Form */}
        {!activeMaterial && (
          <form onSubmit={handleSubmitInitial} className="space-y-3">
            <div>
              <label htmlFor="initial-note" className="text-[11.5px] font-medium text-[#141414]">
                {t.generate.directionLabel}{' '}
                <span className="font-normal text-[#8a8a84]">({t.generate.optional})</span>
              </label>
              <textarea
                id="initial-note"
                rows={2}
                value={initialNote}
                onChange={(e) => setInitialNote(e.target.value)}
                placeholder={t.generate.directionPlaceholder}
                className="mt-1.5 w-full resize-none rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-2 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={!samplePoint || isGenerating || !hasApiKey}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#141414] px-3.5 py-2.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#e6e6e3] disabled:text-[#8a8a84]"
            >
              {isGenerating ? (
                <>
                  <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  <span>{statusMessage || t.generate.generatingFallback}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>
                    {samplePoint ? t.generate.generateCta(width, height) : t.generate.clickFirstCta}
                  </span>
                </>
              )}
            </button>
          </form>
        )}

        {/* Error Display */}
        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] leading-relaxed text-red-700"
          >
            {errorMessage}
          </div>
        )}

        {/* Live Result & Iteration Controls */}
        {activeMaterial && activeVersion && (
          <div className="space-y-3.5 border-t border-[#eaeae7] pt-3.5">
            <div className="overflow-hidden rounded-xl border border-[#eaeae7] bg-[#fafaf9]">
              <div className="flex items-center justify-between border-b border-[#eaeae7] bg-white px-2.5 py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-[#141414] px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums">
                    v{activeVersion.versionNumber}
                  </span>
                  <span className="text-[11px] text-[#5c5c58] tabular-nums">
                    {activeVersion.generationParams.width}×{activeVersion.generationParams.height}
                  </span>
                  {activeVersion.generationParams.seamless && (
                    <span className="rounded-full bg-[#f4f4f2] px-1.5 py-0.5 text-[10px] font-medium text-[#5c5c58]">
                      {t.generate.seamlessBadge}
                    </span>
                  )}
                </div>

                <div className="flex items-center rounded-md border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('single')}
                    className={`rounded p-1 transition-colors ${
                      previewMode === 'single'
                        ? 'bg-white text-[#141414] shadow-2xs'
                        : 'text-[#8a8a84] hover:text-[#141414]'
                    }`}
                    title={t.generate.singleSwatchTitle}
                  >
                    <Square className="h-3 w-3" strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('tile')}
                    className={`rounded p-1 transition-colors ${
                      previewMode === 'tile'
                        ? 'bg-white text-[#141414] shadow-2xs'
                        : 'text-[#8a8a84] hover:text-[#141414]'
                    }`}
                    title={t.generate.tilePreviewTitle}
                  >
                    <Grid3X3 className="h-3 w-3" strokeWidth={1.6} />
                  </button>
                </div>
              </div>

              <div className="relative aspect-square w-full overflow-hidden bg-[#f4f4f2]">
                {previewUrl ? (
                  previewMode === 'single' ? (
                    <img
                      src={previewUrl}
                      alt={activeMaterial.name}
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div
                      className="h-full w-full"
                      style={{
                        backgroundImage: `url(${previewUrl})`,
                        backgroundRepeat: 'repeat',
                        backgroundSize: '33.333% 33.333%',
                      }}
                    />
                  )
                ) : (
                  <div className="flex h-full items-center justify-center text-[11.5px] text-[#8a8a84]">
                    {t.generate.loadingSwatch}
                  </div>
                )}

                {isGenerating && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/85 backdrop-blur-[2px]">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
                    <p className="mt-2 text-[11.5px] font-medium text-[#141414]">
                      {statusMessage || t.generate.updatingTexture}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Auto Semantic Tags & Physical Scale Summary */}
            <div className="space-y-2 rounded-lg border border-[#eaeae7] bg-[#fafaf9] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {activeMaterial.metadata.dominantHexes.slice(0, 4).map((hex) => (
                    <span
                      key={hex}
                      title={hex}
                      className="h-3 w-3 rounded-full border border-black/10"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <span className="ml-0.5 text-[11.5px] font-medium text-[#141414]">
                    {activeMaterial.metadata.primaryColor}
                  </span>
                </div>
                <span className="text-[10.5px] text-[#8a8a84] tabular-nums">
                  {formatPhysicalScale(
                    activeMaterial.metadata.physicalScale.widthCm,
                    activeMaterial.metadata.physicalScale.heightCm,
                    settings.preferredUnit
                  )}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                <span className="rounded-md border border-[#eaeae7] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#141414]">
                  {t.enums.categories[activeMaterial.metadata.category]}
                </span>
                <span className="rounded-md border border-[#eaeae7] bg-white px-2 py-0.5 text-[10.5px] text-[#5c5c58]">
                  {t.enums.finishes[activeMaterial.metadata.finish]}
                </span>
                {activeMaterial.metadata.tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[#efefec] px-1.5 py-0.5 text-[10px] text-[#5c5c58]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            {/* Redo & Open in Inspector */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isGenerating || !hasApiKey}
                onClick={() =>
                  onIterate({
                    mode: 'redo',
                    width: clampDim(width),
                    height: clampDim(height),
                    seamless,
                    supplementalRequest: '',
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9] disabled:opacity-45"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.generate.redoVariation}
              </button>
              <button
                type="button"
                onClick={() => onOpenInspector(activeMaterial.id)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-2.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
              >
                <span>{t.generate.inspectAnd3d}</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            </div>

            {/* Supplemental Request Box with De-lighting Quick Chips */}
            <form
              onSubmit={handleSubmitSupplemental}
              className="space-y-2 border-t border-[#eaeae7] pt-3"
            >
              <div className="flex items-center justify-between">
                <label
                  htmlFor="supplemental-note"
                  className="text-[11.5px] font-medium text-[#141414]"
                >
                  {t.generate.supplementalLabel}
                </label>
                <button
                  type="button"
                  onClick={() => setRefineFromCurrent((v) => !v)}
                  className="text-[10.5px] text-[#5c5c58] hover:text-[#141414]"
                  title={t.generate.modeTitle}
                >
                  {t.generate.modePrefix}:{' '}
                  <span className="font-medium text-[#141414]">
                    {refineFromCurrent
                      ? t.generate.modeRefine(activeVersion.versionNumber)
                      : t.generate.modeFresh}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {t.generate.quickChips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() =>
                      setSupplementalNote((prev) =>
                        prev ? `${prev}. ${chip.prompt}` : chip.prompt
                      )
                    }
                    className="rounded-full border border-[#eaeae7] bg-[#fafaf9] px-2 py-0.5 text-[10.5px] text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                <input
                  id="supplemental-note"
                  type="text"
                  value={supplementalNote}
                  onChange={(e) => setSupplementalNote(e.target.value)}
                  placeholder={t.generate.supplementalPlaceholder}
                  className="min-w-0 flex-1 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isGenerating || !supplementalNote.trim() || !hasApiKey}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#141414] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:bg-[#141414] hover:text-white disabled:cursor-not-allowed disabled:border-[#eaeae7] disabled:text-[#8a8a84]"
                >
                  <Wand2 className="h-3 w-3" strokeWidth={1.6} />
                  {t.generate.apply}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </aside>
  );
}
