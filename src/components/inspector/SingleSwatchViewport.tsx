import { useEffect, useRef, useState } from 'react';
import { SplitSquareHorizontal } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { areAdjustmentsDefault, type ImageAdjustments } from '../../types/material';

interface SingleSwatchViewportProps {
  originalCanvas: HTMLCanvasElement | null;
  adjustedCanvas: HTMLCanvasElement | null;
  adjustments: ImageAdjustments;
  widthPx: number;
  heightPx: number;
  seamless: boolean;
  renderTick: number;
}

export function SingleSwatchViewport({
  originalCanvas,
  adjustedCanvas,
  adjustments,
  widthPx,
  heightPx,
  seamless,
  renderTick,
}: SingleSwatchViewportProps) {
  const { t } = useI18n();
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [compareSplit, setCompareSplit] = useState(false);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const draggingRef = useRef(false);
  const frameRef = useRef<HTMLDivElement | null>(null);

  const hasChanges = !areAdjustmentsDefault(adjustments);

  useEffect(() => {
    if (!hasChanges) setCompareSplit(false);
  }, [hasChanges]);

  useEffect(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !adjustedCanvas) return;

    canvas.width = adjustedCanvas.width;
    canvas.height = adjustedCanvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (compareSplit && originalCanvas) {
      const splitX = Math.round(canvas.width * splitRatio);
      // Left half: Original untoned diffuse map
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvas.height);
      ctx.clip();
      ctx.drawImage(originalCanvas, 0, 0);
      ctx.restore();

      // Right half: Adjusted diffuse map
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, canvas.width - splitX, canvas.height);
      ctx.clip();
      ctx.drawImage(adjustedCanvas, 0, 0);
      ctx.restore();
    } else {
      ctx.drawImage(adjustedCanvas, 0, 0);
    }
  }, [originalCanvas, adjustedCanvas, compareSplit, splitRatio, renderTick]);

  const updateSplitFromClientX = (clientX: number) => {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const ratio = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
    setSplitRatio(ratio);
  };

  return (
    <div className="studio-stage-grid relative flex h-full min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-4">
      <div
        ref={frameRef}
        onPointerDown={(e) => {
          if (!compareSplit) return;
          draggingRef.current = true;
          updateSplitFromClientX(e.clientX);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateSplitFromClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        className={`relative flex min-h-0 max-w-full flex-1 items-center justify-center overflow-hidden ${
          compareSplit ? 'cursor-ew-resize select-none' : ''
        }`}
      >
        <div className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-[#eaeae7] bg-white shadow-[0_6px_24px_rgba(0,0,0,0.06)]">
          <canvas
            ref={displayCanvasRef}
            className="block max-h-[calc(100vh-225px)] max-w-full object-contain"
          />

          {compareSplit && (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-white shadow-[0_0_6px_rgba(0,0,0,0.45)]"
                style={{ left: `${splitRatio * 100}%` }}
              >
                <div className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#e6e6e3] bg-white text-[#141414] shadow-md">
                  <SplitSquareHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} />
                </div>
              </div>
              <span className="pointer-events-none absolute top-2.5 left-2.5 rounded bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-xs">
                {t.inspector.originalLabel}
              </span>
              <span className="pointer-events-none absolute top-2.5 right-2.5 rounded bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-xs">
                {t.inspector.adjustedLabel}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Bottom Floating Bar */}
      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-full border border-[#eaeae7] bg-white/95 px-3.5 py-1 text-[11.5px] text-[#5c5c58] shadow-xs backdrop-blur-xs">
        <span className="font-medium text-[#141414] tabular-nums">
          {widthPx} × {heightPx} px
        </span>
        <span className="text-[#d4d4d0]">·</span>
        <span>
          {seamless ? t.inspector.seamlessDiffuseLabel : t.inspector.slabDiffuseLabel}
        </span>
        {hasChanges && (
          <>
            <span className="text-[#d4d4d0]">·</span>
            <button
              type="button"
              onClick={() => setCompareSplit((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                compareSplit
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#f4f4f2] text-[#141414] hover:bg-[#e6e6e3]'
              }`}
            >
              <SplitSquareHorizontal className="h-3 w-3" strokeWidth={1.6} />
              {compareSplit ? t.inspector.comparingSplit : t.inspector.compareSplit}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
