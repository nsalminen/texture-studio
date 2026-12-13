import { useEffect, useState } from 'react';
import { ArrowUpRight, Layers, Palette, RefreshCw, Wand2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { normalizeHexColor } from '../../lib/promptBuilder';
import {
  getPbrMapBlobIds,
  type MaterialRecord,
  type MaterialVersionRecord,
  type SourceImageRecord,
} from '../../types/material';

type AiToolTab = 'refine' | 'recolor' | 'upscale';

interface AiEditPanelProps {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  sourceImage: SourceImageRecord | null;
  hasApiKey: boolean;
  isIterating: boolean;
  iterationStatus: string;
  iterationError: string | null;
  onIterate: (opts: { mode: 'redo' | 'refine'; supplementalRequest: string }) => void;
  onRecolorHex: (targetHex: string) => void;
  onUpscale: (targetLongEdge: 2048 | 4096) => void;
  onOpenSettings: () => void;
}

export function AiEditPanel({
  material,
  activeVersion,
  sourceImage,
  hasApiKey,
  isIterating,
  iterationStatus,
  iterationError,
  onIterate,
  onRecolorHex,
  onUpscale,
  onOpenSettings,
}: AiEditPanelProps) {
  const { t } = useI18n();
  const [aiTool, setAiTool] = useState<AiToolTab>('refine');
  const [supplemental, setSupplemental] = useState('');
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

  const curMax = Math.max(
    activeVersion.generationParams.width,
    activeVersion.generationParams.height
  );
  const can2k = curMax < 2048;
  const can4k = curMax < 4096;
  const hasPbrMaps = getPbrMapBlobIds(activeVersion.pbrMaps).length > 0;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
        <div className="grid grid-cols-3 rounded-lg border border-[#eaeae7] bg-white p-0.5">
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
                  ? 'bg-[#141414] text-white'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        <div className="mt-3">
          {aiTool === 'refine' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1">
                {t.generate.quickChips.slice(0, 3).map((chip) => (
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
              <span>
                {aiTool === 'refine' ? t.adjust.pbrResetNote : t.adjust.pbrKeepNote}
              </span>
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
