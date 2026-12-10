import { useEffect, useState } from 'react';
import { ArrowUpRight, Copy, Palette, Pipette, RefreshCw, Trash2, Wand2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { getImageBlob } from '../../lib/db';
import { adjustmentsToPreviewCssFilter } from '../../lib/imageAdjustments';
import { normalizeHexColor } from '../../lib/promptBuilder';
import type {
  ImageBlobRecord,
  MaterialRecord,
  MaterialVersionRecord,
  SourceImageRecord,
} from '../../types/material';

type AiToolTab = 'refine' | 'recolor' | 'upscale';

interface VersionsSourcePanelProps {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  versions: MaterialVersionRecord[];
  sourceImage: SourceImageRecord | null;
  hasApiKey: boolean;
  isIterating: boolean;
  iterationStatus: string;
  iterationError: string | null;
  onSelectVersion: (versionId: string) => void;
  onDuplicateFromVersion: (versionId: string) => void;
  onDeleteVersion: (versionId: string) => void;
  onIterate: (opts: { mode: 'redo' | 'refine'; supplementalRequest: string }) => void;
  onRecolorHex: (targetHex: string) => void;
  onUpscale: (targetLongEdge: 2048 | 3072 | 4096) => void;
  onContinueInSurfacePicker: () => void;
  onOpenSettings: () => void;
}

function formatTimestamp(ts: number, locale: 'en' | 'ko'): string {
  const date = new Date(ts);
  return date.toLocaleString(locale === 'ko' ? 'ko-KR' : undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function VersionsSourcePanel({
  material,
  activeVersion,
  versions,
  sourceImage,
  hasApiKey,
  isIterating,
  iterationStatus,
  iterationError,
  onSelectVersion,
  onDuplicateFromVersion,
  onDeleteVersion,
  onIterate,
  onRecolorHex,
  onUpscale,
  onContinueInSurfacePicker,
  onOpenSettings,
}: VersionsSourcePanelProps) {
  const { t, locale } = useI18n();
  const [aiTool, setAiTool] = useState<AiToolTab>('refine');
  const [supplemental, setSupplemental] = useState('');
  const [recolorHex, setRecolorHex] = useState(
    material.metadata.dominantHexes[0] ?? '#D8CFC2'
  );
  const [blobMap, setBlobMap] = useState<Map<string, ImageBlobRecord>>(new Map());

  useEffect(() => {
    setRecolorHex(material.metadata.dominantHexes[0] ?? '#D8CFC2');
  }, [material.id, material.metadata.dominantHexes]);

  useEffect(() => {
    const uniqueIds = Array.from(new Set(versions.map((v) => v.baseBlobId)));
    let cancelled = false;
    void Promise.all(uniqueIds.map((id) => getImageBlob(id))).then((records) => {
      if (cancelled) return;
      const next = new Map<string, ImageBlobRecord>();
      for (const r of records) {
        if (r) next.set(r.id, r);
      }
      setBlobMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [versions]);

  const sourceThumbUrl = sourceImage
    ? getOrCreateBlobUrl(`src-thumb-${sourceImage.id}`, sourceImage.thumbnailBlob)
    : null;

  const handleSubmitRefine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplemental.trim() || isIterating) return;
    onIterate({ mode: 'refine', supplementalRequest: supplemental.trim() });
    setSupplemental('');
  };

  const curMax = Math.max(
    activeVersion.generationParams.width,
    activeVersion.generationParams.height
  );
  const can2k = curMax < 2048;
  const can3k = curMax < 3072;
  const can4k = curMax < 4096;

  return (
    <div className="space-y-4">
      {/* Compact Attached Reference Photo Row */}
      {sourceImage && sourceThumbUrl && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-2">
          <div className="relative h-10 w-14 shrink-0 overflow-hidden rounded-md border border-[#eaeae7] bg-white">
            <img
              src={sourceThumbUrl}
              alt={sourceImage.label}
              className="h-full w-full object-cover"
            />
            {material.samplePoint && (
              <span
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_rgba(20,20,20,0.5)]"
                style={{
                  left: `${material.samplePoint.x * 100}%`,
                  top: `${material.samplePoint.y * 100}%`,
                  backgroundColor: material.samplePoint.sampledHex ?? '#141414',
                }}
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium tracking-[0.05em] text-[#8a8a84] uppercase">
              {t.versions.attachedPhoto}
            </p>
            <p className="truncate text-[11.5px] font-medium text-[#141414]">{sourceImage.label}</p>
          </div>
          <button
            type="button"
            onClick={onContinueInSurfacePicker}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#eaeae7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] transition-colors hover:border-[#141414]"
          >
            <Pipette className="h-3 w-3" strokeWidth={1.6} />
            {t.versions.openInPicker}
          </button>
        </div>
      )}

      {/* Compact Segmented AI Tools Card (Refine | Match HEX | Upscale) */}
      <div className="rounded-xl border border-[#eaeae7] bg-white p-2.5">
        <div className="grid grid-cols-3 rounded-lg bg-[#f7f7f5] p-0.5">
          {(
            [
              { id: 'refine', label: t.versions.toolRefine, icon: Wand2 },
              { id: 'recolor', label: t.versions.toolRecolor, icon: Palette },
              { id: 'upscale', label: t.versions.toolUpscale, icon: ArrowUpRight },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setAiTool(id)}
              className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                aiTool === id
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        <div className="mt-2.5">
          {aiTool === 'refine' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1">
                {t.generate.quickChips.slice(0, 3).map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() =>
                      setSupplemental((prev) => (prev ? `${prev}. ${chip.prompt}` : chip.prompt))
                    }
                    className="rounded-full border border-[#eaeae7] bg-[#fafaf9] px-2 py-0.5 text-[10px] text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmitRefine} className="space-y-2">
                <input
                  type="text"
                  value={supplemental}
                  onChange={(e) => setSupplemental(e.target.value)}
                  placeholder={t.versions.supplementalPlaceholder}
                  disabled={isIterating}
                  className="w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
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
          ) : aiTool === 'recolor' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const valid = normalizeHexColor(recolorHex);
                if (valid && !isIterating) onRecolorHex(valid);
              }}
              className="space-y-2"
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
                  className="min-w-0 flex-1 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1 font-mono text-[12px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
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
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] leading-snug text-[#5c5c58]">{t.versions.upscaleHint}</p>
                <span className="shrink-0 text-[10.5px] text-[#8a8a84] tabular-nums">
                  {activeVersion.generationParams.width}×{activeVersion.generationParams.height}
                </span>
              </div>
              {can4k ? (
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !can2k}
                    onClick={() => onUpscale(2048)}
                    title="2048 × 2048 px"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    2K
                  </button>
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !can3k}
                    onClick={() => onUpscale(3072)}
                    title="3072 × 3072 px"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    3K
                  </button>
                  <button
                    type="button"
                    disabled={!hasApiKey || isIterating || !can4k}
                    onClick={() => onUpscale(4096)}
                    title="4096 × 4096 px"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#141414] px-2 py-1.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#eaeae7] disabled:text-[#8a8a84]"
                  >
                    <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    4K
                  </button>
                </div>
              ) : (
                <p className="rounded-md bg-[#fafaf9] px-2.5 py-1.5 text-center text-[11px] font-medium text-[#5c5c58]">
                  {t.versions.alreadyMaxRes}
                </p>
              )}
            </div>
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
            <div className="mt-2 flex items-center gap-2 text-[11.5px] text-[#5c5c58]">
              <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
              <span>{iterationStatus || t.inspector.generatingNext}</span>
            </div>
          )}

          {iterationError && (
            <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
              {iterationError}
            </p>
          )}
        </div>
      </div>

      {/* Version History Timeline (immediately visible above the fold) */}
      <div>
        <div className="flex items-center justify-between">
          <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            {t.versions.historyTitle(versions.length)}
          </p>
          <span className="text-[10.5px] text-[#8a8a84]">{t.versions.clickToSwitch}</span>
        </div>

        <div className="mt-2 space-y-1.5">
          {versions.map((ver) => {
            const isActive = ver.id === activeVersion.id;
            const blobRec = blobMap.get(ver.baseBlobId);
            const thumbUrl = blobRec
              ? getOrCreateBlobUrl(`blob-thumb-${blobRec.id}`, blobRec.thumbnailBlob)
              : null;

            return (
              <div
                key={ver.id}
                onClick={() => {
                  if (!isActive) onSelectVersion(ver.id);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isActive) {
                    e.preventDefault();
                    onSelectVersion(ver.id);
                  }
                }}
                className={`group flex items-start gap-2.5 rounded-xl border p-2 transition-colors ${
                  isActive
                    ? 'border-[#141414] bg-[#fafaf9]'
                    : 'cursor-pointer border-[#eaeae7] bg-white hover:border-[#8a8a84]'
                }`}
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-[#eaeae7] bg-[#f4f4f2]">
                  {thumbUrl && (
                    <img
                      src={thumbUrl}
                      alt={`v${ver.versionNumber}`}
                      style={{ filter: adjustmentsToPreviewCssFilter(ver.adjustments) }}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.25 text-[10px] font-medium tabular-nums ${
                        isActive ? 'bg-[#141414] text-white' : 'bg-[#efefec] text-[#141414]'
                      }`}
                    >
                      v{ver.versionNumber}
                    </span>
                    <span className="text-[11.5px] font-medium text-[#141414]">
                      {t.enums.versionKinds[ver.kind]}
                    </span>
                    <span className="ml-auto text-[10px] text-[#8a8a84]">
                      {formatTimestamp(ver.createdAt, locale)}
                    </span>
                  </div>

                  {ver.note && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5c5c58]">
                      {ver.note}
                    </p>
                  )}

                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#8a8a84] tabular-nums">
                    <span>
                      {ver.generationParams.width}×{ver.generationParams.height}
                      {ver.generationParams.seamless ? ` · ${t.generate.seamlessBadge}` : ''}
                    </span>

                    <div
                      className="flex items-center gap-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onDuplicateFromVersion(ver.id)}
                        title={t.versions.branchTooltip(ver.versionNumber)}
                        className="rounded p-1 text-[#8a8a84] hover:bg-[#efefec] hover:text-[#141414]"
                      >
                        <Copy className="h-3 w-3" strokeWidth={1.6} />
                      </button>
                      {versions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteVersion(ver.id)}
                          title={t.versions.deleteTooltip(ver.versionNumber)}
                          className="rounded p-1 text-[#8a8a84] hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3 w-3" strokeWidth={1.6} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
