import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  ChevronDown,
  Copy,
  Download,
  Grid3X3,
  History,
  SlidersHorizontal,
  Square,
  Star,
  Tag,
} from 'lucide-react';
import {
  addMaterialVersion,
  deleteVersion,
  duplicateMaterial,
  getImageBlob,
  getMaterialVersions,
  setActiveVersion,
  updateMaterial,
  updateVersionAdjustments,
} from '../../lib/db';
import { exportMaterialAsset, type ExportFormat } from '../../lib/exportTexture';
import {
  decodeBlobToRaster,
  renderRasterToCanvas,
  type CachedSourceRaster,
} from '../../lib/imageAdjustments';
import { iterateMaterialVersion } from '../../lib/nanoBananaClient';
import {
  DEFAULT_ADJUSTMENTS,
  summarizeAdjustments,
  type ImageAdjustments,
  type ImageBlobRecord,
  type MaterialMetadata,
  type MaterialSummary,
  type MaterialVersionRecord,
} from '../../types/material';
import type { StudioSettings } from '../../types/settings';
import { AdjustmentPanel } from './AdjustmentPanel';
import { CubePreview3D } from './CubePreview3D';
import { MaterialSpecPanel } from './MaterialSpecPanel';
import { SingleSwatchViewport } from './SingleSwatchViewport';
import { TileCheckViewport } from './TileCheckViewport';
import { VersionsSourcePanel } from './VersionsSourcePanel';

export type ViewportMode = 'swatch' | 'tile' | 'cube3d';
export type InspectorTab = 'adjust' | 'spec' | 'versions';

interface MaterialInspectorProps {
  summary: MaterialSummary;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onBack: () => void;
  onDuplicate: (materialId: string) => void;
  onOpenMaterial: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onContinueInPicker: (materialId: string) => void;
  onDataMutated: () => Promise<void>;
}

export function MaterialInspector({
  summary,
  settings,
  hasServerApiKey,
  onBack,
  onDuplicate,
  onOpenMaterial,
  onToggleFavorite,
  onContinueInPicker,
  onDataMutated,
}: MaterialInspectorProps) {
  const { material, activeVersion, sourceImage } = summary;

  const [viewportMode, setViewportMode] = useState<ViewportMode>('swatch');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('adjust');

  const [draftAdj, setDraftAdj] = useState<ImageAdjustments>({ ...activeVersion.adjustments });
  const [versions, setVersions] = useState<MaterialVersionRecord[]>([]);
  const [activeBlob, setActiveBlob] = useState<ImageBlobRecord | null>(summary.activeBlob);
  const [isSavingAdj, setIsSavingAdj] = useState(false);

  const [isIterating, setIsIterating] = useState(false);
  const [iterationStatus, setIterationStatus] = useState('');
  const [iterationError, setIterationError] = useState<string | null>(null);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const [raster, setRaster] = useState<CachedSourceRaster | null>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const adjustedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  const hasApiKey = Boolean(settings.apiKey.trim()) || hasServerApiKey;

  useEffect(() => {
    setDraftAdj({ ...activeVersion.adjustments });
  }, [activeVersion.id, activeVersion.adjustments]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutsideClick);
    return () => window.removeEventListener('mousedown', onOutsideClick);
  }, [exportMenuOpen]);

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

  const handleUpdateSpec = async (patch: { name?: string; metadata?: MaterialMetadata }) => {
    await updateMaterial(material.id, patch);
    await onDataMutated();
  };

  const handleSelectVersion = async (versionId: string) => {
    await setActiveVersion(material.id, versionId);
    await onDataMutated();
    await refreshVersions();
  };

  const handleDuplicateFromVersion = async (versionId: string) => {
    const { material: created } = await duplicateMaterial(material.id, {
      fromVersionId: versionId,
    });
    await onDataMutated();
    onOpenMaterial(created.id);
  };

  const handleDeleteVersion = async (versionId: string) => {
    await deleteVersion(versionId);
    await onDataMutated();
    await refreshVersions();
  };

  const handleIterate = async (opts: {
    mode: 'redo' | 'refine';
    supplementalRequest: string;
    forceSeamless?: boolean;
  }) => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus('Preparing iteration…');
    try {
      await iterateMaterialVersion({
        material,
        baseVersion: activeVersion,
        mode: opts.mode,
        width: activeVersion.generationParams.width,
        height: activeVersion.generationParams.height,
        seamless: opts.forceSeamless ?? activeVersion.generationParams.seamless,
        supplementalRequest: opts.supplementalRequest,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Iteration failed.');
      setInspectorTab('versions');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (!activeBlob) return;
    setExportMenuOpen(false);
    try {
      const filename = await exportMaterialAsset({
        material,
        version: activeVersion,
        baseBlob: activeBlob.blob,
        adjustments: draftAdj,
        format,
      });
      setExportNotice(`Exported ${filename}`);
      window.setTimeout(() => setExportNotice(null), 2600);
    } catch (err) {
      setExportNotice(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* Compact Top Inspector Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#eaeae7] bg-white px-3.5 py-2">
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

        {/* Right Quick Actions & Export Menu */}
        <div className="flex items-center gap-2">
          {exportNotice && (
            <span className="hidden rounded-full bg-emerald-50 px-2.5 py-1 text-[11.5px] font-medium text-emerald-700 xl:inline">
              {exportNotice}
            </span>
          )}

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

          {/* Export Menu */}
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              disabled={!activeBlob}
              onClick={() => setExportMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
              Export
              <ChevronDown className="h-3.5 w-3.5 opacity-80" strokeWidth={1.6} />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-64 overflow-hidden rounded-xl border border-[#e6e6e3] bg-white p-1.5 shadow-lg">
                <button
                  type="button"
                  onClick={() => void handleExport('png')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    Diffuse Map (.png)
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">
                    Lossless {activeVersion.generationParams.width}×
                    {activeVersion.generationParams.height} · V-Ray / Enscape / SketchUp
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('jpg')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    Diffuse Map (.jpg)
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">
                    Compact 95% quality for lightweight SketchUp models
                  </span>
                </button>
                <div className="my-1 border-t border-[#f0f0ed]" />
                <button
                  type="button"
                  onClick={() => void handleExport('skm')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    SketchUp Material (.skm)
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">
                    Bundles texture + real-world scale XML + swatch icon
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Workspace — Sized cleanly for 13" laptops and wide displays */}
      <div className="grid flex-1 grid-cols-1 gap-3.5 lg:h-[calc(100vh-136px)] lg:min-h-[460px] lg:grid-cols-[minmax(0,1fr)_325px] xl:grid-cols-[minmax(0,1fr)_365px]">
        {/* Interactive Preview Stage */}
        <div className="relative flex min-h-[380px] flex-col overflow-hidden rounded-xl border border-[#eaeae7] bg-white lg:min-h-0">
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
              isIterating={isIterating}
              onFixSeams={
                hasApiKey
                  ? () =>
                      void handleIterate({
                        mode: 'refine',
                        forceSeamless: true,
                        supplementalRequest:
                          'Eliminate all visible edge seams and brightness falloff along the borders so top-to-bottom and left-to-right edges wrap seamlessly with uniform density when tiled.',
                      })
                  : undefined
              }
            />
          ) : (
            <CubePreview3D
              adjustedCanvas={adjustedCanvasRef.current}
              renderTick={renderTick}
              initialRoughness={material.metadata.renderHints.roughness}
            />
          )}

          {isIterating && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/80 backdrop-blur-[2px]">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
              <p className="mt-3 text-[13px] font-medium text-[#141414]">
                {iterationStatus || 'Generating next version…'}
              </p>
            </div>
          )}
        </div>

        {/* Right Tabbed Inspector Sidebar */}
        <aside className="flex flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white">
          <div className="grid grid-cols-3 border-b border-[#e6e6e3] bg-[#fafaf9] p-1">
            {(
              [
                { id: 'adjust', label: 'Adjust', icon: SlidersHorizontal },
                { id: 'spec', label: 'Spec & Tags', icon: Tag },
                {
                  id: 'versions',
                  label: `Versions (${versions.length || summary.versionCount})`,
                  icon: History,
                },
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
              <MaterialSpecPanel
                material={material}
                preferredUnit={settings.preferredUnit}
                onUpdate={handleUpdateSpec}
              />
            ) : (
              <VersionsSourcePanel
                material={material}
                activeVersion={activeVersion}
                versions={versions}
                sourceImage={sourceImage}
                hasApiKey={hasApiKey}
                isIterating={isIterating}
                iterationStatus={iterationStatus}
                iterationError={iterationError}
                onSelectVersion={handleSelectVersion}
                onDuplicateFromVersion={handleDuplicateFromVersion}
                onDeleteVersion={handleDeleteVersion}
                onIterate={(opts) => void handleIterate(opts)}
                onContinueInSurfacePicker={() => onContinueInPicker(material.id)}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
