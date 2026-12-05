import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Copy,
  Grid3X3,
  History,
  SlidersHorizontal,
  Square,
  Star,
  Tag,
} from 'lucide-react';
import {
  addMaterialVersion,
  getImageBlob,
  getMaterialVersions,
  updateVersionAdjustments,
} from '../../lib/db';
import {
  decodeBlobToRaster,
  renderRasterToCanvas,
  type CachedSourceRaster,
} from '../../lib/imageAdjustments';
import {
  DEFAULT_ADJUSTMENTS,
  summarizeAdjustments,
  type ImageAdjustments,
  type ImageBlobRecord,
  type MaterialSummary,
  type MaterialVersionRecord,
} from '../../types/material';

export type ViewportMode = 'swatch' | 'tile' | 'cube3d';
export type InspectorTab = 'adjust' | 'spec' | 'versions';

interface MaterialInspectorProps {
  summary: MaterialSummary;
  onBack: () => void;
  onDuplicate: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDataMutated: () => Promise<void>;
}

import { AdjustmentPanel } from './AdjustmentPanel';
import { CubePreview3D } from './CubePreview3D';
import { SingleSwatchViewport } from './SingleSwatchViewport';
import { TileCheckViewport } from './TileCheckViewport';

export function MaterialInspector({
  summary,
  onBack,
  onDuplicate,
  onToggleFavorite,
  onDataMutated,
}: MaterialInspectorProps) {
  const { material, activeVersion } = summary;

  const [viewportMode, setViewportMode] = useState<ViewportMode>('swatch');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('adjust');

  const [draftAdj, setDraftAdj] = useState<ImageAdjustments>({ ...activeVersion.adjustments });
  const [versions, setVersions] = useState<MaterialVersionRecord[]>([]);
  const [activeBlob, setActiveBlob] = useState<ImageBlobRecord | null>(summary.activeBlob);
  const [isSavingAdj, setIsSavingAdj] = useState(false);

  const [raster, setRaster] = useState<CachedSourceRaster | null>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const adjustedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // Keep draft sliders synced whenever active material/version changes
  useEffect(() => {
    setDraftAdj({ ...activeVersion.adjustments });
  }, [activeVersion.id, activeVersion.adjustments]);

  // Load version list & active blob
  const refreshVersions = useCallback(async () => {
    const [vers, blob] = await Promise.all([
      getMaterialVersions(material.id),
      getImageBlob(activeVersion.baseBlobId),
    ]);
    setVersions(vers);
    setActiveBlob(blob);
  }, [material.id, activeVersion.baseBlobId]);

  useEffect(() => {
    void refreshVersions();
  }, [refreshVersions]);

  // Decode base texture blob into cached preview raster once per baseBlobId
  useEffect(() => {
    if (!activeBlob) {
      setRaster(null);
      return;
    }
    let cancelled = false;
    void decodeBlobToRaster(activeBlob.blob, 768).then((decoded) => {
      if (cancelled) return;
      originalCanvasRef.current = renderRasterToCanvas(decoded, DEFAULT_ADJUSTMENTS);
      setRaster(decoded);
    });
    return () => {
      cancelled = true;
    };
  }, [activeBlob]);

  // Re-render adjusted canvas synchronously whenever raster or draft sliders change
  useEffect(() => {
    if (!raster) return;
    adjustedCanvasRef.current = renderRasterToCanvas(
      raster,
      draftAdj,
      adjustedCanvasRef.current ?? undefined
    );
    setRenderTick((t) => t + 1);
  }, [raster, draftAdj]);

  const handleSaveAsNewVersion = async () => {
    setIsSavingAdj(true);
    try {
      await addMaterialVersion({
        materialId: material.id,
        parentVersionId: activeVersion.id,
        kind: 'adjust',
        note: summarizeAdjustments(draftAdj),
        generationParams: activeVersion.generationParams,
        baseBlobId: activeVersion.baseBlobId,
        adjustments: { ...draftAdj },
      });
      await onDataMutated();
      await refreshVersions();
    } finally {
      setIsSavingAdj(false);
    }
  };

  const handleUpdateCurrentVersion = async () => {
    setIsSavingAdj(true);
    try {
      await updateVersionAdjustments(activeVersion.id, { ...draftAdj });
      await onDataMutated();
      await refreshVersions();
    } finally {
      setIsSavingAdj(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top Inspector Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6e6e3] bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
            Library
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[16px] font-medium tracking-[-0.015em] text-[#141414]">
                {material.name}
              </h1>
              <span className="rounded bg-[#141414] px-1.5 py-0.5 text-[10.5px] font-medium text-white tabular-nums">
                v{activeVersion.versionNumber}
              </span>
              {activeVersion.generationParams.seamless && (
                <span className="hidden rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10.5px] font-medium text-[#5c5c58] sm:inline">
                  Seamless
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-[#8a8a84]">
              {material.metadata.category} · {material.metadata.subMaterial} ·{' '}
              {material.metadata.primaryColor}
            </p>
          </div>
        </div>

        {/* Center Viewport Mode Switcher */}
        <div
          className="flex items-center rounded-lg border border-[#e6e6e3] bg-[#fafaf9] p-0.5"
          role="tablist"
          aria-label="Texture preview modes"
        >
          {(
            [
              { id: 'swatch', label: 'Single Swatch', icon: Square },
              { id: 'tile', label: 'Tile Check', icon: Grid3X3 },
              { id: 'cube3d', label: '3D Cube', icon: Box },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewportMode === id}
              onClick={() => setViewportMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                viewportMode === id
                  ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />
              {label}
            </button>
          ))}
        </div>

        {/* Right Quick Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleFavorite(material.id, !material.favorite)}
            className={`rounded-lg border p-2 transition-colors ${
              material.favorite
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#e6e6e3] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
            }`}
            title={material.favorite ? 'Remove favorite' : 'Favorite material'}
            aria-label={material.favorite ? 'Remove favorite' : 'Favorite material'}
          >
            <Star
              className="h-3.5 w-3.5"
              strokeWidth={1.6}
              fill={material.favorite ? 'currentColor' : 'none'}
            />
          </button>

          <button
            type="button"
            onClick={() => onDuplicate(material.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9]"
            title="Duplicate material in library without duplicating image bytes"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
            Duplicate
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Interactive Preview Stage */}
        <div className="flex min-h-[460px] flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white">
          {!raster ? (
            <div className="flex flex-1 items-center justify-center bg-[#fafaf9] text-[13px] text-[#8a8a84]">
              Preparing high-resolution diffuse swatch…
            </div>
          ) : viewportMode === 'swatch' ? (
            <SingleSwatchViewport
              originalCanvas={originalCanvasRef.current}
              adjustedCanvas={adjustedCanvasRef.current}
              adjustments={draftAdj}
              widthPx={activeVersion.generationParams.width}
              heightPx={activeVersion.generationParams.height}
              seamless={activeVersion.generationParams.seamless}
              renderTick={renderTick}
            />
          ) : viewportMode === 'tile' ? (
            <TileCheckViewport
              adjustedCanvas={adjustedCanvasRef.current}
              seamless={activeVersion.generationParams.seamless}
              renderTick={renderTick}
            />
          ) : (
            <CubePreview3D
              adjustedCanvas={adjustedCanvasRef.current}
              renderTick={renderTick}
              initialRoughness={material.metadata.renderHints.roughness}
            />
          )}
        </div>

        {/* Right Tabbed Inspector Sidebar */}
        <aside className="flex flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white">
          <div className="grid grid-cols-3 border-b border-[#e6e6e3] bg-[#fafaf9] p-1">
            {(
              [
                { id: 'adjust', label: 'Adjust', icon: SlidersHorizontal },
                { id: 'spec', label: 'Spec & Tags', icon: Tag },
                { id: 'versions', label: `Versions (${versions.length || summary.versionCount})`, icon: History },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setInspectorTab(id)}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-[12px] font-medium transition-colors ${
                  inspectorTab === id
                    ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {inspectorTab === 'adjust' ? (
              <AdjustmentPanel
                draft={draftAdj}
                saved={activeVersion.adjustments}
                onChange={setDraftAdj}
                onSaveNewVersion={handleSaveAsNewVersion}
                onUpdateCurrentVersion={handleUpdateCurrentVersion}
                isSaving={isSavingAdj}
              />
            ) : inspectorTab === 'spec' ? (
              <div className="text-[12.5px] text-[#5c5c58]">
                Material Spec &amp; SketchUp scale editor arrives in Commit 7.
              </div>
            ) : (
              <div className="text-[12.5px] text-[#5c5c58]">
                Version timeline &amp; source continuation arrives in Commit 7.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
