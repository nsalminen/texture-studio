import { useEffect, useMemo, useRef, useState } from 'react';
import { Blend, Check, Eye, Grid2X2, Move, Sun, Wand2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  detectTextureStructure,
  makeSeamlessQuickRgba,
  type SeamlessStructureMode,
} from '../../lib/quickSeamless';
import { analyzeCanvasSeamContinuity } from '../../lib/seamlessMath';

interface TileCheckViewportProps {
  adjustedCanvas: HTMLCanvasElement | null;
  seamless: boolean;
  hasPbrMaps?: boolean;
  renderTick: number;
  evenLighting?: number;
  canUseAi?: boolean;
  onApplyQuickSeamless?: (mode: SeamlessStructureMode) => Promise<void>;
  onFixSeams?: () => void;
  onAutoEvenLighting?: () => void;
  onFlattenLighting?: () => void;
  isIterating?: boolean;
}

const REPEAT_OPTIONS = [2, 3, 4, 6] as const;

export function TileCheckViewport({
  adjustedCanvas,
  seamless,
  hasPbrMaps = false,
  renderTick,
  evenLighting = 0,
  canUseAi = true,
  onApplyQuickSeamless,
  onFixSeams,
  onAutoEvenLighting,
  onFlattenLighting,
  isIterating,
}: TileCheckViewportProps) {
  const { t } = useI18n();
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [repeats, setRepeats] = useState<(typeof REPEAT_OPTIONS)[number]>(3);
  const [offsetHalf, setOffsetHalf] = useState(false);
  const [showGuides, setShowGuides] = useState(false);

  const [quickPreviewOpen, setQuickPreviewOpen] = useState(false);
  const [manualModeOverride, setManualModeOverride] = useState<SeamlessStructureMode | null>(null);
  const [showOriginalPeek, setShowOriginalPeek] = useState(false);
  const [isApplyingQuick, setIsApplyingQuick] = useState(false);

  // Extract preview raster pixels only while Quick Seamless preview is open
  const sourceSnapshot = useMemo(() => {
    void renderTick;
    if (!quickPreviewOpen || !adjustedCanvas) return null;
    const ctx = adjustedCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || adjustedCanvas.width < 48 || adjustedCanvas.height < 48) return null;
    const imgData = ctx.getImageData(0, 0, adjustedCanvas.width, adjustedCanvas.height);
    const detection = detectTextureStructure(
      imgData.data,
      adjustedCanvas.width,
      adjustedCanvas.height
    );
    return {
      data: imgData.data,
      width: adjustedCanvas.width,
      height: adjustedCanvas.height,
      detectedMode: detection.recommendedMode,
    };
  }, [quickPreviewOpen, adjustedCanvas, renderTick]);

  // Reset manual override whenever auto-detected orientation changes or panel re-opens
  useEffect(() => {
    setManualModeOverride(null);
    setShowOriginalPeek(false);
  }, [sourceSnapshot?.detectedMode, quickPreviewOpen]);

  const selectedMode: SeamlessStructureMode =
    manualModeOverride ?? sourceSnapshot?.detectedMode ?? 'organic';

  // Compute live Quick Seamless preview canvas (<35ms at 768px)
  const quickPreview = useMemo(() => {
    if (!sourceSnapshot) return null;
    const res = makeSeamlessQuickRgba(
      sourceSnapshot.data,
      sourceSnapshot.width,
      sourceSnapshot.height,
      selectedMode
    );
    const canvas = document.createElement('canvas');
    canvas.width = res.width;
    canvas.height = res.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const out = ctx.createImageData(res.width, res.height);
      out.data.set(res.data);
      ctx.putImageData(out, 0, 0);
    }
    return { canvas, usedFallbackToOrganic: res.usedFallbackToOrganic };
  }, [sourceSnapshot, selectedMode]);

  const activeCanvas =
    quickPreviewOpen && !showOriginalPeek && quickPreview ? quickPreview.canvas : adjustedCanvas;

  const diagnostics = useMemo(() => {
    void renderTick;
    return activeCanvas ? analyzeCanvasSeamContinuity(activeCanvas) : null;
  }, [activeCanvas, renderTick]);

  useEffect(() => {
    const outCanvas = stageCanvasRef.current;
    if (!outCanvas || !activeCanvas) return;

    const stageSize = 900;
    const aspect = activeCanvas.width / Math.max(1, activeCanvas.height);
    const outW = aspect >= 1 ? stageSize : Math.round(stageSize * aspect);
    const outH = aspect >= 1 ? Math.round(stageSize / aspect) : stageSize;

    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return;

    const tileW = outW / repeats;
    const tileH = outH / repeats;
    const shiftX = offsetHalf ? tileW / 2 : 0;
    const shiftY = offsetHalf ? tileH / 2 : 0;

    ctx.clearRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Draw extra tile row/col on both sides so 50% seam offset fills edge-to-edge cleanly
    for (let row = -1; row <= repeats; row++) {
      for (let col = -1; col <= repeats; col++) {
        const dx = Math.floor(col * tileW + shiftX);
        const dy = Math.floor(row * tileH + shiftY);
        const nextDx = Math.floor((col + 1) * tileW + shiftX);
        const nextDy = Math.floor((row + 1) * tileH + shiftY);
        ctx.drawImage(activeCanvas, dx, dy, nextDx - dx, nextDy - dy);
      }
    }

    // Optional architectural hairline seam guides right along the tile edges
    if (showGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.72)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 4]);

      for (let col = 0; col <= repeats; col++) {
        const x = Math.round(col * tileW + shiftX) + 0.5;
        if (x > 0 && x < outW) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, outH);
          ctx.stroke();
        }
      }
      for (let row = 0; row <= repeats; row++) {
        const y = Math.round(row * tileH + shiftY) + 0.5;
        if (y > 0 && y < outH) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(outW, y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }, [activeCanvas, repeats, offsetHalf, showGuides, renderTick]);

  const handleApplyQuick = async () => {
    if (!onApplyQuickSeamless || isApplyingQuick) return;
    setIsApplyingQuick(true);
    try {
      await onApplyQuickSeamless(selectedMode);
      setQuickPreviewOpen(false);
      setShowOriginalPeek(false);
    } finally {
      setIsApplyingQuick(false);
    }
  };

  const seamStatusDot =
    diagnostics?.rating === 'good'
      ? 'bg-emerald-500'
      : diagnostics?.rating === 'minor'
        ? 'bg-amber-500'
        : 'bg-rose-500';

  const seamStatusLabel =
    diagnostics?.rating === 'good'
      ? t.inspector.seamGood
      : diagnostics?.rating === 'minor'
        ? t.inspector.seamMinor
        : t.inspector.seamVisible;

  const emphasizeQuick = !seamless || (diagnostics !== null && diagnostics.rating !== 'good');

  const structureOptions: Array<{ id: SeamlessStructureMode; label: string }> = [
    { id: 'planks-v', label: t.inspector.quickSeamlessPlanksV },
    { id: 'planks-h', label: t.inspector.quickSeamlessPlanksH },
    { id: 'tile-grid', label: t.inspector.quickSeamlessTileGrid },
    { id: 'organic', label: t.inspector.quickSeamlessOrganic },
  ];

  return (
    <div className="studio-stage-grid relative flex h-full min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-4">
      {/* Live Objective Seam & Lighting Diagnostics Badge */}
      {diagnostics && (
        <div className="pointer-events-auto absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex items-center gap-1.5 rounded-full border border-[#eaeae7] bg-white/95 px-2.5 py-1 text-[11px] font-medium text-[#141414] shadow-xs backdrop-blur-xs"
            title={`H ${diagnostics.horizontalRatio}× · V ${diagnostics.verticalRatio}× · ΔEdge ${diagnostics.maxEdgeStripDelta}`}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${seamStatusDot}`} />
            <span>{seamStatusLabel}</span>
          </div>

          {!diagnostics.lightingEven && (
            <div
              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/95 px-2.5 py-1 text-[11px] font-medium text-amber-800 shadow-xs backdrop-blur-xs"
              title={`ΔLuma ${diagnostics.quadrantLumaSpread}`}
            >
              <Sun className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>{t.inspector.lightingUneven}</span>
            </div>
          )}
        </div>
      )}

      {/* Tiled Surface Canvas */}
      <div className="flex min-h-0 max-w-full flex-1 items-center justify-center">
        <div className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-[#eaeae7] bg-white shadow-[0_6px_24px_rgba(0,0,0,0.06)]">
          <canvas
            ref={stageCanvasRef}
            className={`block max-w-full object-contain ${
              quickPreviewOpen ? 'max-h-[calc(100vh-314px)]' : 'max-h-[calc(100vh-232px)]'
            }`}
          />
          {offsetHalf && (
            <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded bg-[#141414]/80 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
              {t.inspector.offsetActiveNotice}
            </span>
          )}
        </div>
      </div>

      {/* Compact Quick Seamless Live-Preview Bar (shown on demand above toolbar) */}
      {quickPreviewOpen && onApplyQuickSeamless && (
        <div className="mt-2.5 flex shrink-0 flex-col items-center gap-1.5 rounded-xl border border-[#141414]/15 bg-white/98 px-3 py-2 shadow-sm backdrop-blur-xs">
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <div className="flex items-center rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
              {structureOptions.map((opt) => {
                const isSelected = selectedMode === opt.id;
                const isAuto = sourceSnapshot?.detectedMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isApplyingQuick}
                    onClick={() => {
                      setManualModeOverride(opt.id);
                      setShowOriginalPeek(false);
                    }}
                    title={isAuto ? t.inspector.quickSeamlessAutoTooltip : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      isSelected
                        ? 'bg-[#141414] text-white'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {isAuto && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isSelected ? 'bg-emerald-400' : 'bg-emerald-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <span className="h-4 w-[1px] bg-[#eaeae7]" />

            <button
              type="button"
              disabled={isApplyingQuick}
              onClick={() => setShowOriginalPeek((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                showOriginalPeek
                  ? 'border-[#141414] bg-[#141414] text-white'
                  : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
              }`}
            >
              <Eye className="h-3 w-3" strokeWidth={1.6} />
              {t.inspector.quickSeamlessOriginal}
            </button>

            <button
              type="button"
              disabled={isApplyingQuick}
              onClick={() => {
                setQuickPreviewOpen(false);
                setShowOriginalPeek(false);
              }}
              className="rounded-md border border-[#eaeae7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414] disabled:opacity-45"
            >
              {t.inspector.quickSeamlessCancel}
            </button>

            <button
              type="button"
              disabled={isApplyingQuick}
              onClick={() => void handleApplyQuick()}
              className="inline-flex items-center gap-1 rounded-md bg-[#141414] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:opacity-45"
            >
              <Check className="h-3 w-3" strokeWidth={2} />
              {isApplyingQuick ? t.inspector.quickSeamlessApplying : t.inspector.quickSeamlessApply}
            </button>
          </div>

          {quickPreview?.usedFallbackToOrganic && (
            <p className="text-[10.5px] text-amber-800">{t.inspector.quickSeamlessNoGroovesHint}</p>
          )}
          {hasPbrMaps && !quickPreview?.usedFallbackToOrganic && (
            <p className="text-[10.5px] text-[#8a8a84]">{t.inspector.quickSeamlessPbrHint}</p>
          )}
        </div>
      )}

      {/* Tile Verification Studio Toolbar */}
      <div className="mt-2.5 flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-xl border border-[#eaeae7] bg-white/95 px-3 py-1.5 shadow-xs backdrop-blur-xs">
        <div className="flex items-center gap-1">
          <span className="mr-1 text-[11px] font-medium text-[#8a8a84]">
            {t.inspector.repeatLabel}
          </span>
          {REPEAT_OPTIONS.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRepeats(n)}
              className={`rounded-md px-2 py-1 text-[11.5px] font-medium tabular-nums transition-colors ${
                repeats === n
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              {n}×{n}
            </button>
          ))}
        </div>

        <span className="h-4 w-[1px] bg-[#eaeae7]" />

        <button
          type="button"
          onClick={() => setOffsetHalf((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
            offsetHalf
              ? 'border-[#141414] bg-[#141414] text-white'
              : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
          }`}
          title={t.inspector.seamOffsetTitle}
        >
          <Move className="h-3.5 w-3.5" strokeWidth={1.6} />
          {t.inspector.seamOffsetBtn}
        </button>

        <button
          type="button"
          onClick={() => setShowGuides((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
            showGuides
              ? 'border-blue-600 bg-blue-50 text-blue-700'
              : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
          }`}
          title={t.inspector.seamLinesTitle}
        >
          <Grid2X2 className="h-3.5 w-3.5" strokeWidth={1.6} />
          {t.inspector.seamLinesBtn}
        </button>

        {(onApplyQuickSeamless ||
          onFixSeams ||
          (diagnostics &&
            !diagnostics.lightingEven &&
            (onAutoEvenLighting || onFlattenLighting))) && (
          <>
            <span className="h-4 w-[1px] bg-[#eaeae7]" />
            {diagnostics &&
              !diagnostics.lightingEven &&
              evenLighting < 50 &&
              !quickPreviewOpen &&
              onAutoEvenLighting && (
                <button
                  type="button"
                  disabled={isIterating || isApplyingQuick}
                  onClick={onAutoEvenLighting}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11.5px] font-medium text-amber-900 transition-colors hover:border-amber-400 hover:bg-amber-50 disabled:opacity-45"
                  title={t.inspector.autoEvenLightingTitle}
                >
                  <Sun className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {t.inspector.autoEvenLightingBtn}
                </button>
              )}
            {diagnostics &&
              !diagnostics.lightingEven &&
              evenLighting >= 50 &&
              !quickPreviewOpen &&
              onFlattenLighting && (
                <button
                  type="button"
                  disabled={!canUseAi || isIterating || isApplyingQuick}
                  onClick={onFlattenLighting}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11.5px] font-medium text-amber-900 transition-colors hover:border-amber-400 hover:bg-amber-50 disabled:opacity-45"
                  title={canUseAi ? t.inspector.flattenLightingTitle : t.nav.apiRequired}
                >
                  <Sun className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {t.inspector.flattenLightingBtn}
                </button>
              )}
            {onApplyQuickSeamless && (
              <button
                type="button"
                disabled={isIterating || isApplyingQuick}
                onClick={() => setQuickPreviewOpen((open) => !open)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-45 ${
                  quickPreviewOpen || emphasizeQuick
                    ? 'border-[#141414] bg-[#141414] text-white hover:bg-[#2a2a28]'
                    : 'border-[#eaeae7] bg-[#fafaf9] text-[#141414] hover:border-[#141414] hover:bg-white'
                }`}
                title={t.inspector.quickSeamlessTitle}
              >
                <Blend className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.inspector.quickSeamlessBtn}
              </button>
            )}
            {onFixSeams && (
              <button
                type="button"
                disabled={!canUseAi || isIterating || isApplyingQuick}
                onClick={() => {
                  setQuickPreviewOpen(false);
                  onFixSeams();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#eaeae7] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9] disabled:opacity-45"
                title={canUseAi ? t.inspector.fixSeamsTitle : t.nav.apiRequired}
              >
                <Wand2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                {seamless ? t.inspector.fixSeamsBtn : t.inspector.makeSeamlessBtn}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
