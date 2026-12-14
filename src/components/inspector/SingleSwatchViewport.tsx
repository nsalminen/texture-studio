import { useEffect, useRef, useState } from 'react';
import { SplitSquareHorizontal } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  areAdjustmentsDefault,
  type ImageAdjustments,
  type PbrMapType,
} from '../../types/material';

export type SwatchChannel = 'diffuse' | PbrMapType;

export interface PbrCanvasSet {
  normal?: HTMLCanvasElement | null;
  roughness?: HTMLCanvasElement | null;
  height?: HTMLCanvasElement | null;
  metalness?: HTMLCanvasElement | null;
  ao?: HTMLCanvasElement | null;
  opacity?: HTMLCanvasElement | null;
}

interface SingleSwatchViewportProps {
  originalCanvas: HTMLCanvasElement | null;
  adjustedCanvas: HTMLCanvasElement | null;
  pbrCanvases?: PbrCanvasSet;
  activeChannel?: SwatchChannel;
  onChannelChange?: (channel: SwatchChannel) => void;
  adjustments: ImageAdjustments;
  widthPx: number;
  heightPx: number;
  seamless: boolean;
  renderTick: number;
}

export function SingleSwatchViewport({
  originalCanvas,
  adjustedCanvas,
  pbrCanvases,
  activeChannel = 'diffuse',
  onChannelChange,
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

  const isDiffuse = activeChannel === 'diffuse';
  const hasChanges = isDiffuse && !areAdjustmentsDefault(adjustments);

  const availableChannels: Array<{ id: SwatchChannel; label: string }> = [
    { id: 'diffuse', label: t.inspector.channelDiffuse },
    ...(pbrCanvases?.normal ? [{ id: 'normal' as const, label: t.inspector.channelNormal }] : []),
    ...(pbrCanvases?.roughness
      ? [{ id: 'roughness' as const, label: t.inspector.channelRoughness }]
      : []),
    ...(pbrCanvases?.height ? [{ id: 'height' as const, label: t.inspector.channelHeight }] : []),
    ...(pbrCanvases?.metalness
      ? [{ id: 'metalness' as const, label: t.inspector.channelMetalness }]
      : []),
    ...(pbrCanvases?.ao ? [{ id: 'ao' as const, label: t.inspector.channelAo }] : []),
    ...(pbrCanvases?.opacity
      ? [{ id: 'opacity' as const, label: t.inspector.channelOpacity }]
      : []),
  ];

  const activeCanvas =
    activeChannel === 'diffuse'
      ? adjustedCanvas
      : pbrCanvases?.[activeChannel] ?? adjustedCanvas;

  useEffect(() => {
    if (!hasChanges) setCompareSplit(false);
  }, [hasChanges]);

  useEffect(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !activeCanvas) return;

    canvas.width = activeCanvas.width;
    canvas.height = activeCanvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (isDiffuse && compareSplit && originalCanvas && adjustedCanvas) {
      const splitX = Math.round(canvas.width * splitRatio);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvas.height);
      ctx.clip();
      if (originalCanvas.width === canvas.width && originalCanvas.height === canvas.height) {
        ctx.drawImage(originalCanvas, 0, 0);
      } else {
        const scale = Math.min(
          canvas.width / Math.max(1, originalCanvas.width),
          canvas.height / Math.max(1, originalCanvas.height)
        );
        const drawW = originalCanvas.width * scale;
        const drawH = originalCanvas.height * scale;
        ctx.fillStyle = '#f4f4f2';
        ctx.fillRect(0, 0, splitX, canvas.height);
        ctx.drawImage(
          originalCanvas,
          (canvas.width - drawW) / 2,
          (canvas.height - drawH) / 2,
          drawW,
          drawH
        );
      }
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, canvas.width - splitX, canvas.height);
      ctx.clip();
      ctx.drawImage(adjustedCanvas, 0, 0);
      ctx.restore();
    } else {
      ctx.drawImage(activeCanvas, 0, 0);
    }
  }, [originalCanvas, adjustedCanvas, activeCanvas, isDiffuse, compareSplit, splitRatio, renderTick]);

  const updateSplitFromClientX = (clientX: number) => {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const ratio = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
    setSplitRatio(ratio);
  };

  return (
    <div className="studio-stage-grid relative flex h-full min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-4">
      {/* Map Channel Switcher (only shown when PBR companion maps exist) */}
      {availableChannels.length > 1 && onChannelChange && (
        <div className="mb-2.5 flex shrink-0 items-center rounded-lg border border-[#eaeae7] bg-white/95 p-0.5 shadow-2xs backdrop-blur-xs">
          {availableChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => onChannelChange(ch.id)}
              className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                activeChannel === ch.id
                  ? 'bg-[#141414] text-white'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>
      )}

      <div
        ref={frameRef}
        onPointerDown={(e) => {
          if (!compareSplit || !isDiffuse) return;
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
          compareSplit && isDiffuse ? 'cursor-ew-resize select-none' : ''
        }`}
      >
        <div className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-[#eaeae7] bg-white shadow-[0_6px_24px_rgba(0,0,0,0.06)]">
          <canvas
            ref={displayCanvasRef}
            className="block max-h-[calc(100vh-250px)] max-w-full object-contain"
          />

          {isDiffuse && compareSplit && (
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
