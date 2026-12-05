import { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Hand,
  ImagePlus,
  Maximize2,
  SquareDashedMousePointer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { samplePixelHexFromImage } from '../../lib/surfaceCueBuilder';
import type { MaterialRecord, SamplePoint, SampleRegion, SourceImageRecord } from '../../types/material';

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

  // Reset zoom/pan when switching reference photo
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
    // Middle click or Pan tool initiates canvas drag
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
        // Tiny drag behaves like a crisp point click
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
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white">
      {/* Top Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e6e3] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onChangeSource}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#e6e6e3] bg-white px-2.5 py-1 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#d4d4d0] hover:bg-[#fafaf9]"
          >
            <ImagePlus className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            Change Photo
          </button>
          <span className="truncate text-[12.5px] font-medium text-[#141414]">
            {sourceImage.label}
          </span>
          <span className="hidden text-[11.5px] text-[#8a8a84] tabular-nums sm:inline">
            {sourceImage.width} × {sourceImage.height} px
          </span>
          {deduplicatedNotice && (
            <span className="hidden rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10.5px] font-medium text-[#5c5c58] md:inline">
              Cached source reused
            </span>
          )}
        </div>

        {/* Tool + Zoom controls */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-[#e6e6e3] bg-[#fafaf9] p-0.5">
            <button
              type="button"
              onClick={() => setTool('point')}
              title="Click a surface point"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
                tool === 'point'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" strokeWidth={1.6} />
              Point
            </button>
            <button
              type="button"
              onClick={() => setTool('region')}
              title="Drag a region over a patterned surface"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
                tool === 'region'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <SquareDashedMousePointer className="h-3.5 w-3.5" strokeWidth={1.6} />
              Region
            </button>
            <button
              type="button"
              onClick={() => setTool('pan')}
              title="Pan zoomed image"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
                tool === 'pan'
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Hand className="h-3.5 w-3.5" strokeWidth={1.6} />
              Pan
            </button>
          </div>

          <div className="flex items-center rounded-lg border border-[#e6e6e3] bg-white">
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
              className="p-1.5 text-[#5c5c58] hover:text-[#141414] disabled:opacity-35"
              aria-label="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <span className="min-w-[42px] text-center text-[11.5px] font-medium text-[#5c5c58] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
              disabled={zoom >= 4}
              className="p-1.5 text-[#5c5c58] hover:text-[#141414] disabled:opacity-35"
              aria-label="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={resetView}
                className="border-l border-[#e6e6e3] p-1.5 text-[#5c5c58] hover:text-[#141414]"
                title="Reset zoom"
                aria-label="Reset zoom"
              >
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Stage */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        className={`studio-stage-grid relative flex min-h-[420px] flex-1 select-none items-center justify-center overflow-hidden p-4 ${
          tool === 'pan'
            ? isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : 'cursor-crosshair'
        }`}
      >
        <div
          className="relative inline-block max-h-full max-w-full transition-transform duration-75 will-change-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <img
            ref={imgRef}
            src={imageUrl}
            alt={sourceImage.label}
            draggable={false}
            className="block max-h-[65vh] max-w-full rounded-md object-contain shadow-[0_2px_16px_rgba(0,0,0,0.06)]"
          />

          {/* Previously Extracted Material Pins on this Photo */}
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
                title={`${mat.name} — Click to inspect in Library`}
                style={{
                  left: `${mat.samplePoint.x * 100}%`,
                  top: `${mat.samplePoint.y * 100}%`,
                }}
                className="group absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[#141414]/85 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-md transition-transform hover:scale-110"
              >
                {idx + 1}
              </button>
            );
          })}

          {/* Region Selection Box */}
          {activeRegion && activeRegion.width > 0.005 && activeRegion.height > 0.005 && (
            <div
              className="pointer-events-none absolute border-2 border-[#E11D48] bg-[#E11D48]/10 shadow-[0_0_0_1.5px_rgba(255,255,255,0.9)]"
              style={{
                left: `${activeRegion.x * 100}%`,
                top: `${activeRegion.y * 100}%`,
                width: `${activeRegion.width * 100}%`,
                height: `${activeRegion.height * 100}%`,
              }}
            />
          )}

          {/* Active Target Surface Pin */}
          {samplePoint && !draftRegion && (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              style={{
                left: `${samplePoint.x * 100}%`,
                top: `${samplePoint.y * 100}%`,
              }}
            >
              {/* Outer white + vermilion reticle ring */}
              <div className="relative flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#E11D48] shadow-[0_0_0_2px_rgba(255,255,255,0.95),0_2px_10px_rgba(0,0,0,0.2)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#E11D48] ring-2 ring-white" />
                <span className="absolute -top-2 h-2 w-[1.5px] bg-[#E11D48] shadow-[0_0_0_1px_white]" />
                <span className="absolute -bottom-2 h-2 w-[1.5px] bg-[#E11D48] shadow-[0_0_0_1px_white]" />
                <span className="absolute -left-2 h-[1.5px] w-2 bg-[#E11D48] shadow-[0_0_0_1px_white]" />
                <span className="absolute -right-2 h-[1.5px] w-2 bg-[#E11D48] shadow-[0_0_0_1px_white]" />
              </div>
            </div>
          )}
        </div>

        {/* Floating Subtle Status Hint */}
        <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-[#e6e6e3] bg-white/95 px-3.5 py-1.5 text-[12px] text-[#5c5c58] shadow-sm backdrop-blur-xs">
          {samplePoint ? (
            <>
              {samplePoint.sampledHex && (
                <span
                  className="h-3 w-3 rounded-full border border-black/15"
                  style={{ backgroundColor: samplePoint.sampledHex }}
                />
              )}
              <span className="font-medium text-[#141414]">Surface targeted</span>
              <span className="tabular-nums text-[#8a8a84]">
                ({Math.round(samplePoint.x * 100)}%, {Math.round(samplePoint.y * 100)}%)
              </span>
              {samplePoint.sampledHex && (
                <span className="font-mono text-[11px] text-[#5c5c58]">
                  {samplePoint.sampledHex}
                </span>
              )}
            </>
          ) : (
            <span>
              {tool === 'region'
                ? 'Drag across a patterned surface to define sample area'
                : 'Click any surface in the photo (wood, fabric, stone, tile, metal)'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
