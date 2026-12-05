import { useEffect, useRef, useState } from 'react';
import {
  Hand,
  ImagePlus,
  Maximize2,
  Pipette,
  SquareDashedMousePointer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { samplePixelHexFromImage } from '../../lib/surfaceCueBuilder';
import type {
  MaterialRecord,
  SamplePoint,
  SampleRegion,
  SourceImageRecord,
} from '../../types/material';

type InteractionTool = 'point' | 'region' | 'pan';

interface SurfacePickerCanvasProps {
  sourceImage: SourceImageRecord;
  samplePoint: SamplePoint | null;
  onSampleChange: (point: SamplePoint | null) => void;
  existingMaterials: MaterialRecord[];
  onInspectExistingMaterial?: (materialId: string) => void;
  onChangeSource: () => void;
  deduplicatedNotice?: boolean;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function SurfacePickerCanvas({
  sourceImage,
  samplePoint,
  onSampleChange,
  existingMaterials,
  onInspectExistingMaterial,
  onChangeSource,
  deduplicatedNotice,
}: SurfacePickerCanvasProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [tool, setTool] = useState<InteractionTool>('point');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const [dragRegionStart, setDragRegionStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRegion, setDraftRegion] = useState<SampleRegion | null>(null);

  const imageUrl = getOrCreateBlobUrl(`src-full-${sourceImage.id}`, sourceImage.blob);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDraftRegion(null);
    setDragRegionStart(null);
  }, [sourceImage.id]);

  const clientToNormalized = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const imgEl = imgRef.current;
    if (!imgEl) return null;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: clamp01(x), y: clamp01(y) };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (tool === 'pan' || e.button === 1 || e.altKey) {
      e.preventDefault();
      setIsPanning(true);
      panOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0) return;
    const norm = clientToNormalized(e.clientX, e.clientY);
    if (!norm) return;

    if (tool === 'point') {
      const hex = imgRef.current
        ? samplePixelHexFromImage(imgRef.current, norm.x, norm.y)
        : undefined;
      onSampleChange({ x: norm.x, y: norm.y, sampledHex: hex });
    } else if (tool === 'region') {
      setDragRegionStart(norm);
      setDraftRegion({ x: norm.x, y: norm.y, width: 0, height: 0 });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (isPanning && panOriginRef.current) {
      const dx = e.clientX - panOriginRef.current.x;
      const dy = e.clientY - panOriginRef.current.y;
      setPan({ x: panOriginRef.current.panX + dx, y: panOriginRef.current.panY + dy });
      return;
    }

    if (tool === 'region' && dragRegionStart) {
      const imgEl = imgRef.current;
      if (!imgEl) return;
      const rect = imgEl.getBoundingClientRect();
      const nx = clamp01((e.clientX - rect.left) / rect.width);
      const ny = clamp01((e.clientY - rect.top) / rect.height);
      const x = Math.min(dragRegionStart.x, nx);
      const y = Math.min(dragRegionStart.y, ny);
      const width = Math.abs(nx - dragRegionStart.x);
      const height = Math.abs(ny - dragRegionStart.y);
      setDraftRegion({ x, y, width, height });
    }
  };

  const handlePointerUp = () => {
    if (isPanning) {
      setIsPanning(false);
      panOriginRef.current = null;
      return;
    }

    if (tool === 'region' && dragRegionStart && draftRegion) {
      const centerX = draftRegion.x + draftRegion.width / 2;
      const centerY = draftRegion.y + draftRegion.height / 2;
      const hex = imgRef.current
        ? samplePixelHexFromImage(imgRef.current, centerX, centerY)
        : undefined;

      if (draftRegion.width > 0.015 && draftRegion.height > 0.015) {
        onSampleChange({
          x: centerX,
          y: centerY,
          region: draftRegion,
          sampledHex: hex,
        });
      } else {
        onSampleChange({ x: dragRegionStart.x, y: dragRegionStart.y, sampledHex: hex });
      }
      setDragRegionStart(null);
      setDraftRegion(null);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => {
      const next = Math.max(1, Math.min(4, Number((z * factor).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const activeRegion = draftRegion ?? samplePoint?.region ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-[#eaeae7] bg-white">
      {/* Slim Top Canvas Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#eaeae7] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onChangeSource}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#eaeae7] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#d4d4d0] hover:bg-[#fafaf9]"
          >
            <ImagePlus className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            {t.picker.changePhoto}
          </button>
          <span className="truncate text-[12px] font-medium text-[#141414]">
            {sourceImage.label}
          </span>
          <span className="hidden text-[11px] text-[#8a8a84] tabular-nums xl:inline">
            {sourceImage.width}×{sourceImage.height}
          </span>
          {deduplicatedNotice && (
            <span className="hidden rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10px] font-medium text-[#5c5c58] sm:inline">
              {t.picker.cachedReused}
            </span>
          )}
        </div>

        {/* Tool + Zoom Controls */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
            <button
              type="button"
              onClick={() => setTool('point')}
              title={t.picker.pointTitle}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                tool === 'point'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Pipette className="h-3 w-3" strokeWidth={1.6} />
              {t.picker.pointTool}
            </button>
            <button
              type="button"
              onClick={() => setTool('region')}
              title={t.picker.regionTitle}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                tool === 'region'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <SquareDashedMousePointer className="h-3 w-3" strokeWidth={1.6} />
              {t.picker.regionTool}
            </button>
            <button
              type="button"
              onClick={() => setTool('pan')}
              title={t.picker.panTitle}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                tool === 'pan'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Hand className="h-3 w-3" strokeWidth={1.6} />
              {t.picker.panTool}
            </button>
          </div>

          <div className="flex items-center rounded-lg border border-[#eaeae7] bg-white">
            <button
              type="button"
              onClick={() =>
                setZoom((z) => {
                  const next = Math.max(1, Number((z - 0.5).toFixed(2)));
                  if (next === 1) setPan({ x: 0, y: 0 });
                  return next;
                })
              }
              disabled={zoom <= 1}
              className="p-1 text-[#5c5c58] hover:text-[#141414] disabled:opacity-35"
              aria-label={t.picker.zoomOut}
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <span className="min-w-[38px] text-center text-[11px] font-medium text-[#5c5c58] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
              disabled={zoom >= 4}
              className="p-1 text-[#5c5c58] hover:text-[#141414] disabled:opacity-35"
              aria-label={t.picker.zoomIn}
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={resetView}
                className="border-l border-[#eaeae7] p-1 text-[#5c5c58] hover:text-[#141414]"
                title={t.picker.resetZoom}
                aria-label={t.picker.resetZoom}
              >
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Stage (bounded cleanly for laptop viewports) */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        className={`studio-stage-grid relative flex min-h-[340px] flex-1 select-none items-center justify-center overflow-hidden p-4 lg:min-h-0 ${
          tool === 'pan'
            ? isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : tool === 'region'
              ? 'cursor-crosshair'
              : 'cursor-pointer'
        }`}
      >
        <div
          className="relative flex max-h-full max-w-full items-center justify-center transition-transform duration-75 will-change-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <div className="relative inline-block max-h-full max-w-full">
            <img
              ref={imgRef}
              src={imageUrl}
              alt={sourceImage.label}
              draggable={false}
              className="block max-h-[calc(100vh-185px)] max-w-full rounded-md object-contain shadow-[0_2px_16px_rgba(0,0,0,0.06)]"
            />

            {/* Previously Extracted Material Pins */}
            {existingMaterials.map((mat, idx) => {
              if (!mat.samplePoint) return null;
              return (
                <button
                  key={mat.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectExistingMaterial?.(mat.id);
                  }}
                  title={`${mat.name} — ${t.picker.inspectTooltipSuffix}`}
                  style={{
                    left: `${mat.samplePoint.x * 100}%`,
                    top: `${mat.samplePoint.y * 100}%`,
                  }}
                  className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/95 bg-[#141414]/85 text-[10px] font-medium text-white shadow-sm transition-transform hover:scale-110"
                >
                  {idx + 1}
                </button>
              );
            })}

            {/* Minimal Architectural Region Marquee */}
            {activeRegion && activeRegion.width > 0.005 && activeRegion.height > 0.005 && (
              <div
                className="pointer-events-none absolute rounded-[2px] border-[1.5px] border-white bg-white/10 shadow-[0_0_0_1px_rgba(20,20,20,0.65),inset_0_0_0_1px_rgba(20,20,20,0.3)]"
                style={{
                  left: `${activeRegion.x * 100}%`,
                  top: `${activeRegion.y * 100}%`,
                  width: `${activeRegion.width * 100}%`,
                  height: `${activeRegion.height * 100}%`,
                }}
              >
                <span className="absolute -top-1 -left-1 h-2 w-2 rounded-[1px] border border-[#141414] bg-white" />
                <span className="absolute -top-1 -right-1 h-2 w-2 rounded-[1px] border border-[#141414] bg-white" />
                <span className="absolute -bottom-1 -left-1 h-2 w-2 rounded-[1px] border border-[#141414] bg-white" />
                <span className="absolute -right-1 -bottom-1 h-2 w-2 rounded-[1px] border border-[#141414] bg-white" />
              </div>
            )}

            {/* Refined Minimalist Sampler Ring Pin (no gun crosshair!) */}
            {samplePoint && !draftRegion && (
              <div
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${samplePoint.x * 100}%`,
                  top: `${samplePoint.y * 100}%`,
                }}
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full border-[2px] border-white bg-white/15 shadow-[0_2px_10px_rgba(0,0,0,0.28),0_0_0_1px_rgba(20,20,20,0.45)] backdrop-blur-[1px]">
                  <span
                    className="h-2.5 w-2.5 rounded-full border-[1.5px] border-white shadow-[0_0_2px_rgba(0,0,0,0.4)]"
                    style={{ backgroundColor: samplePoint.sampledHex ?? '#141414' }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Subtle Bottom Status Pill */}
        <div className="pointer-events-none absolute bottom-2.5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#eaeae7] bg-white/95 px-3 py-1 text-[11.5px] text-[#5c5c58] shadow-xs backdrop-blur-xs">
          {samplePoint ? (
            <>
              {samplePoint.sampledHex && (
                <span
                  className="h-3 w-3 rounded-full border border-black/15"
                  style={{ backgroundColor: samplePoint.sampledHex }}
                />
              )}
              <span className="font-medium text-[#141414]">{t.picker.surfaceTargeted}</span>
              <span className="tabular-nums text-[#8a8a84]">
                ({Math.round(samplePoint.x * 100)}%, {Math.round(samplePoint.y * 100)}%)
              </span>
              {samplePoint.sampledHex && (
                <span className="font-mono text-[10.5px] text-[#5c5c58]">
                  {samplePoint.sampledHex}
                </span>
              )}
            </>
          ) : (
            <span>{tool === 'region' ? t.picker.hintRegion : t.picker.hintPoint}</span>
          )}
        </div>
      </div>
    </div>
  );
}
