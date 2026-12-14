import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CopyPlus,
  GitBranchPlus,
  Layers,
  Maximize2,
  Palette,
  RefreshCw,
  Shuffle,
  Wand2,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { rotatePhysicalScale } from '../../lib/pbrTransform';
import { normalizeHexColor } from '../../lib/promptBuilder';
import { formatPhysicalScale } from '../../lib/units';
import {
  getPbrMapBlobIds,
  type MaterialRecord,
  type MaterialVersionRecord,
  type SourceImageRecord,
  type TextureRotation,
} from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';

type AiToolTab = 'refine' | 'expand' | 'variation' | 'recolor' | 'upscale';

const EXPAND_FACTORS = [1.5, 2, 3] as const;

interface AiEditPanelProps {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  sourceImage: SourceImageRecord | null;
  preferredUnit: MeasurementUnit;
  activeRotation: TextureRotation;
  hasApiKey: boolean;
  isIterating: boolean;
  iterationStatus: string;
  iterationError: string | null;
  onIterate: (opts: { mode: 'redo' | 'refine'; supplementalRequest: string }) => void;
  onExpand: (opts: { factor: 1.5 | 2 | 3; supplementalRequest?: string }) => void;
  onGenerateVariation: (opts: {
    saveAs: 'version' | 'material';
    variationNote?: string;
  }) => void;
  onRecolorHex: (targetHex: string) => void;
  onUpscale: (targetLongEdge: 2048 | 4096) => void;
  onOpenSettings: () => void;
}

export function AiEditPanel({
  material,
  activeVersion,
  sourceImage,
  preferredUnit,
  activeRotation,
  hasApiKey,
  isIterating,
  iterationStatus,
  iterationError,
  onIterate,
  onExpand,
  onGenerateVariation,
  onRecolorHex,
  onUpscale,
  onOpenSettings,
}: AiEditPanelProps) {
  const { t } = useI18n();
  const [aiTool, setAiTool] = useState<AiToolTab>('refine');
  const [supplemental, setSupplemental] = useState('');
  const [expandFactor, setExpandFactor] = useState<1.5 | 2 | 3>(2);
  const [expandNote, setExpandNote] = useState('');
  const [variationNote, setVariationNote] = useState('');
  const [variationSaveAs, setVariationSaveAs] = useState<'version' | 'material'>('version');
  const [recolorHex, setRecolorHex] = useState(
    material.metadata.dominantHexes[0] ?? '#D8CFC2'
  );

  useEffect(() => {
    setRecolorHex(material.metadata.dominantHexes[0] ?? '#D8CFC2');
  }, [material.id, material.metadata.dominantHexes]);

  const handleSubmitRefine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplemental.trim() || isIterating) return;
    onIterate({ mode: 'refine', supplementalRequest: supplemental.trim() });
    setSupplemental('');
  };

  const handleSubmitExpand = (e: React.FormEvent) => {
    e.preventDefault();
    if (isIterating) return;
    onExpand({
      factor: expandFactor,
      supplementalRequest: expandNote.trim() || undefined,
    });
    setExpandNote('');
  };

  const handleSubmitVariation = (e: React.FormEvent) => {
    e.preventDefault();
    if (isIterating) return;
    onGenerateVariation({
      saveAs: variationSaveAs,
      variationNote: variationNote.trim() || undefined,
    });
    setVariationNote('');
  };

  const curMax = Math.max(
    activeVersion.generationParams.width,
    activeVersion.generationParams.height
  );
  const can2k = curMax < 2048;
  const can4k = curMax < 4096;
  const hasPbrMaps = getPbrMapBlobIds(activeVersion.pbrMaps).length > 0;

  const displayScale = rotatePhysicalScale(material.metadata.physicalScale, activeRotation);
  const expandedScale = {
    widthCm: Math.max(5, Math.round(displayScale.widthCm * expandFactor)),
    heightCm: Math.max(5, Math.round(displayScale.heightCm * expandFactor)),
  };

  const primaryRowTools = [
    { id: 'refine', label: t.versions.toolRefine, icon: Wand2 },
    { id: 'expand', label: t.adjust.toolExpand, icon: Maximize2 },
    { id: 'variation', label: t.adjust.toolVariation, icon: Shuffle },
  ] as const;

  const secondaryRowTools = [
    { id: 'recolor', label: t.versions.toolRecolor, icon: Palette },
    { id: 'upscale', label: t.versions.toolUpscale, icon: ArrowUpRight },
  ] as const;

  const keepsPbr = aiTool === 'recolor' || aiTool === 'upscale';

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
        {/* Clean 2-Row Mode Switcher */}
        <div className="space-y-1">
          <div className="grid grid-cols-3 rounded-lg border border-[#eaeae7] bg-white p-0.5">
            {primaryRowTools.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setAiTool(id)}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                  aiTool === id
                    ? 'bg-[#141414] text-white'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 rounded-lg border border-[#eaeae7] bg-white p-0.5">
            {secondaryRowTools.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setAiTool(id)}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                  aiTool === id
                    ? 'bg-[#141414] text-white'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3">
          {aiTool === 'refine' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1">
                {t.adjust.refineQuickChips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() =>
                      setSupplemental((prev) => (prev ? `${prev}. ${chip.prompt}` : chip.prompt))
                    }
                    className="rounded-full border border-[#eaeae7] bg-white px-2 py-0.5 text-[10px] text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmitRefine} className="space-y-2">
                <textarea
                  rows={2}
                  value={supplemental}
                  onChange={(e) => setSupplemental(e.target.value)}
                  placeholder={t.versions.supplementalPlaceholder}
                  disabled={isIterating}
                  className="w-full resize-none rounded-lg border border-[#eaeae7] bg-white px-2.5 py-2 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:outline-none"
                />

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="submit"
                    disabled={!hasApiKey || isIterating || !supplemental.trim()}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#141414] px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
                  >
                    <Wand2 className="h-3 w-3" strokeWidth={1.6} />
                    {t.versions.refineBtn(activeVersion.versionNumber)}
                  </button>
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !sourceImage}
                    onClick={() => onIterate({ mode: 'redo', supplementalRequest: '' })}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#141414] hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RefreshCw className="h-3 w-3" strokeWidth={1.6} />
                    {t.versions.redoFromSource}
                  </button>
                </div>
              </form>
            </div>
          ) : aiTool === 'expand' ? (
            <form onSubmit={handleSubmitExpand} className="space-y-2.5">
              <p className="text-[11px] leading-snug text-[#5c5c58]">{t.adjust.expandHint}</p>

              <div className="grid grid-cols-3 gap-1.5">
                {EXPAND_FACTORS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={isIterating}
                    onClick={() => setExpandFactor(f)}
                    className={`rounded-lg border py-1.5 text-[12px] font-medium tabular-nums transition-colors ${
                      expandFactor === f
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
                    }`}
                  >
                    {f}×
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11px] tabular-nums">
                <span className="text-[#5c5c58]">
                  {formatPhysicalScale(displayScale.widthCm, displayScale.heightCm, preferredUnit)}
                </span>
                <ArrowRight className="h-3 w-3 shrink-0 text-[#8a8a84]" strokeWidth={1.7} />
                <span className="font-medium text-[#141414]">
                  {formatPhysicalScale(
                    expandedScale.widthCm,
                    expandedScale.heightCm,
                    preferredUnit
                  )}
                </span>
              </div>

              <input
                type="text"
                value={expandNote}
                onChange={(e) => setExpandNote(e.target.value)}
                disabled={isIterating}
                placeholder={t.adjust.expandNotePlaceholder}
                className="w-full rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:outline-none"
              />

              <button
                type="submit"
                disabled={!hasApiKey || isIterating}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
              >
                <Maximize2 className="h-3 w-3" strokeWidth={1.6} />
                {t.adjust.expandBtn(expandFactor)}
              </button>
            </form>
          ) : aiTool === 'variation' ? (
            <form onSubmit={handleSubmitVariation} className="space-y-2.5">
              <p className="text-[11px] leading-snug text-[#5c5c58]">{t.adjust.variationHint}</p>

              <input
                type="text"
                value={variationNote}
                onChange={(e) => setVariationNote(e.target.value)}
                disabled={isIterating}
                placeholder={t.adjust.variationNotePlaceholder}
                className="w-full rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:outline-none"
              />

              <div>
                <p className="mb-1 text-[10.5px] font-medium text-[#8a8a84]">
                  {t.adjust.variationSaveAsLabel}
                </p>
                <div className="grid grid-cols-2 rounded-lg border border-[#eaeae7] bg-white p-0.5">
                  <button
                    type="button"
                    disabled={isIterating}
                    onClick={() => setVariationSaveAs('version')}
                    className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                      variationSaveAs === 'version'
                        ? 'bg-[#141414] text-white'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    <GitBranchPlus className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    <span className="truncate">{t.adjust.variationSaveVersion}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isIterating}
                    onClick={() => setVariationSaveAs('material')}
                    className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                      variationSaveAs === 'material'
                        ? 'bg-[#141414] text-white'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    <CopyPlus className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    <span className="truncate">{t.adjust.variationSaveMaterial}</span>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={!hasApiKey || isIterating}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
              >
                <Shuffle className="h-3 w-3" strokeWidth={1.6} />
                {t.adjust.variationBtn}
              </button>
            </form>
          ) : aiTool === 'recolor' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const valid = normalizeHexColor(recolorHex);
                if (valid && !isIterating) onRecolorHex(valid);
              }}
              className="space-y-2.5"
            >
              <p className="text-[11px] leading-snug text-[#5c5c58]">{t.versions.recolorHint}</p>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={normalizeHexColor(recolorHex) ?? '#D8CFC2'}
                  onChange={(e) => setRecolorHex(e.target.value.toUpperCase())}
                  disabled={isIterating}
                  className="h-7 w-8 shrink-0 cursor-pointer rounded border border-[#eaeae7] bg-white p-0.5"
                  aria-label={t.versions.recolorTitle}
                />
                <input
                  type="text"
                  value={recolorHex}
                  onChange={(e) => setRecolorHex(e.target.value.toUpperCase())}
                  disabled={isIterating}
                  maxLength={7}
                  placeholder="#D8CFC2"
                  className="min-w-0 flex-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1 font-mono text-[12px] text-[#141414] focus:border-[#141414] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!hasApiKey || isIterating || !normalizeHexColor(recolorHex)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#141414] px-3 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
                >
                  <Palette className="h-3 w-3" strokeWidth={1.6} />
                  {t.versions.recolorBtn}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] leading-snug text-[#5c5c58]">{t.versions.upscaleHint}</p>
                <span className="shrink-0 text-[10.5px] text-[#8a8a84] tabular-nums">
                  {activeVersion.generationParams.width}×{activeVersion.generationParams.height}
                </span>
              </div>
              {can4k ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !can2k}
                    onClick={() => onUpscale(2048)}
                    title="2048 × 2048 px"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    {t.versions.upscale2kBtn}
                  </button>
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !can4k}
                    onClick={() => onUpscale(4096)}
                    title="4096 × 4096 px"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#141414] px-2.5 py-1.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    {t.versions.upscale4kBtn}
                  </button>
                </div>
              ) : (
                <p className="rounded-md bg-white px-2.5 py-1.5 text-center text-[11px] font-medium text-[#5c5c58]">
                  {t.versions.alreadyMaxRes}
                </p>
              )}
            </div>
          )}

          {hasPbrMaps && (
            <p className="mt-2.5 flex items-start gap-1.5 border-t border-[#eaeae7] pt-2 text-[10.5px] leading-snug text-[#5c5c58]">
              <Layers className="mt-0.5 h-3 w-3 shrink-0 text-[#8a8a84]" strokeWidth={1.6} />
              <span>{keepsPbr ? t.adjust.pbrKeepNote : t.adjust.pbrResetNote}</span>
            </p>
          )}

          {!hasApiKey && (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5">
              <span className="text-[10.5px] text-amber-900">{t.versions.connectKeyHint}</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="shrink-0 text-[10.5px] font-medium text-[#141414] underline underline-offset-2 hover:opacity-75"
              >
                {t.generate.openSettings}
              </button>
            </div>
          )}

          {isIterating && (
            <div className="mt-2.5 flex items-center gap-2 text-[11.5px] text-[#5c5c58]">
              <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
              <span>{iterationStatus || t.inspector.generatingNext}</span>
            </div>
          )}

          {iterationError && (
            <p className="mt-2.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
              {iterationError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
