import { useEffect, useMemo, useRef, useState } from 'react';
import { Grid2X2, Move, Sun, Wand2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { analyzeCanvasSeamContinuity } from '../../lib/seamlessMath';

interface TileCheckViewportProps {
  adjustedCanvas: HTMLCanvasElement | null;
  seamless: boolean;
  renderTick: number;
  evenLighting?: number;
  canUseAi?: boolean;
  onFixSeams?: () => void;
  onAutoEvenLighting?: () => void;
  onFlattenLighting?: () => void;
  isIterating?: boolean;
}

const REPEAT_OPTIONS = [2, 3, 4, 6] as const;

export function TileCheckViewport({
  adjustedCanvas,
  seamless,
  renderTick,
  evenLighting = 0,
  canUseAi = true,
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

  const diagnostics = useMemo(() => {
    void renderTick;
    return adjustedCanvas ? analyzeCanvasSeamContinuity(adjustedCanvas) : null;
  }, [adjustedCanvas, renderTick]);

  useEffect(() => {
    const outCanvas = stageCanvasRef.current;
    if (!outCanvas || !adjustedCanvas) return;

    const stageSize = 900;
    const aspect = adjustedCanvas.width / Math.max(1, adjustedCanvas.height);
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
        ctx.drawImage(adjustedCanvas, dx, dy, nextDx - dx, nextDy - dy);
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
  }, [adjustedCanvas, repeats, offsetHalf, showGuides, renderTick]);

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

  const emphasizeHeal = !seamless || (diagnostics !== null && diagnostics.rating !== 'good');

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
            className="block max-h-[calc(100vh-232px)] max-w-full object-contain"
          />
          {offsetHalf && (
            <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded bg-[#141414]/80 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
              {t.inspector.offsetActiveNotice}
            </span>
          )}
        </div>
      </div>

      {/* Tile Verification Studio Toolbar */}
      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-xl border border-[#eaeae7] bg-white/95 px-3 py-1.5 shadow-xs backdrop-blur-xs">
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

        {(onFixSeams ||
          (diagnostics &&
            !diagnostics.lightingEven &&
            (onAutoEvenLighting || onFlattenLighting))) && (
          <>
            <span className="h-4 w-[1px] bg-[#eaeae7]" />
            {diagnostics &&
              !diagnostics.lightingEven &&
              evenLighting < 50 &&
              onAutoEvenLighting && (
                <button
                  type="button"
                  disabled={isIterating}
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
              onFlattenLighting && (
                <button
                  type="button"
                  disabled={!canUseAi || isIterating}
                  onClick={onFlattenLighting}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11.5px] font-medium text-amber-900 transition-colors hover:border-amber-400 hover:bg-amber-50 disabled:opacity-45"
                  title={canUseAi ? t.inspector.flattenLightingTitle : t.nav.apiRequired}
                >
                  <Sun className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {t.inspector.flattenLightingBtn}
                </button>
              )}
            {onFixSeams && (
              <button
                type="button"
                disabled={!canUseAi || isIterating}
                onClick={onFixSeams}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-45 ${
                  emphasizeHeal
                    ? 'border-[#141414] bg-[#141414] text-white hover:bg-[#2a2a28]'
                    : 'border-[#eaeae7] bg-[#fafaf9] text-[#141414] hover:border-[#141414] hover:bg-white'
                }`}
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
