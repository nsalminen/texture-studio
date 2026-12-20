import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  ChevronDown,
  Copy,
  Download,
  Grid3X3,
  History,
  Layers,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Tag,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { revokeImageBlobUrls } from '../../lib/blobUrlManager';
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
import {
  applyQuickSeamlessToVersion,
  expandMaterialVersion,
  generateMaterialVariation,
  healTextureSeams,
  iterateMaterialVersion,
  recolorMaterialWithHex,
  upscaleMaterialVersion,
} from '../../lib/nanoBananaClient';
import { generatePbrMapsForVersion } from '../../lib/pbrGenerator';
import { rotateCanvasQuarterTurn, rotatePhysicalScale } from '../../lib/pbrTransform';
import type { SeamlessStructureMode } from '../../lib/quickSeamless';
import type { PbrResolutionMode } from '../../lib/textureResampler';
import {
  DEFAULT_ADJUSTMENTS,
  areAdjustmentsEqual,
  finishToDefaultRoughness,
  getDefaultReliefAmount,
  getPbrMapBlobIds,
  normalizeTextureRotation,
  resolveSurfaceFinish,
  summarizeAdjustments,
  type AiPbrMapType,
  type ImageAdjustments,
  type ImageBlobRecord,
  type MaterialMetadata,
  type MaterialSummary,
  type MaterialVersionRecord,
  type PbrMapType,
  type SurfaceFinishState,
} from '../../types/material';
import type { StudioSettings } from '../../types/settings';
import { AdjustmentPanel } from './AdjustmentPanel';
import { AiEditPanel } from './AiEditPanel';
import { MaterialMapsPanel } from './MaterialMapsPanel';
import { MaterialSpecPanel } from './MaterialSpecPanel';
import {
  SingleSwatchViewport,
  type PbrCanvasSet,
  type SwatchChannel,
} from './SingleSwatchViewport';
import { TileCheckViewport } from './TileCheckViewport';
import { VersionsSourcePanel } from './VersionsSourcePanel';

const LazyCubePreview3D = lazy(() =>
  import('./CubePreview3D').then((m) => ({ default: m.CubePreview3D }))
);

export type ViewportMode = 'swatch' | 'tile' | 'cube3d';
export type InspectorTab = 'adjust' | 'maps' | 'details' | 'versions';
type AdjustSubTab = 'tone' | 'ai';

interface MaterialInspectorProps {
  summary: MaterialSummary;
  relatedMaterials?: MaterialSummary[];
  initialViewportMode?: ViewportMode;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onBack: () => void;
  onDuplicate: (materialId: string) => void;
  onOpenMaterial: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onContinueInPicker: (materialId: string) => void;
  onOpenSettings: () => void;
  onDataMutated: () => Promise<void>;
}

export function MaterialInspector({
  summary,
  relatedMaterials = [],
  initialViewportMode = 'swatch',
  settings,
  hasServerApiKey,
  onBack,
  onDuplicate,
  onOpenMaterial,
  onToggleFavorite,
  onContinueInPicker,
  onOpenSettings,
  onDataMutated,
}: MaterialInspectorProps) {
  const { t } = useI18n();
  const { material, activeVersion, sourceImage } = summary;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(initialViewportMode);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('adjust');
  const [adjustSubTab, setAdjustSubTab] = useState<AdjustSubTab>('tone');

  const [draftAdj, setDraftAdj] = useState<ImageAdjustments>({ ...activeVersion.adjustments });
  const [versions, setVersions] = useState<MaterialVersionRecord[]>([]);
  const [activeBlob, setActiveBlob] = useState<ImageBlobRecord | null>(summary.activeBlob);
  const [isSavingAdj, setIsSavingAdj] = useState(false);

  const [isIterating, setIsIterating] = useState(false);
  const [iterationStatus, setIterationStatus] = useState('');
  const [iterationError, setIterationError] = useState<string | null>(null);

  const [isGeneratingPbr, setIsGeneratingPbr] = useState(false);
  const [pbrStatuses, setPbrStatuses] = useState<
    Partial<Record<AiPbrMapType, 'generating' | 'done' | 'error'>>
  >({});
  const [pbrError, setPbrError] = useState<string | null>(null);
  const [swatchChannel, setSwatchChannel] = useState<SwatchChannel>('diffuse');
  const [pbrCanvases, setPbrCanvases] = useState<PbrCanvasSet>({});
  const [pbrTick, setPbrTick] = useState(0);
  const [pbrEnabled, setPbrEnabled] = useState(true);
  const [surfaceDraft, setSurfaceDraft] = useState<SurfaceFinishState>(() =>
    resolveSurfaceFinish(material.metadata.renderHints)
  );
  const latestMaterialRef = useRef(material);
  latestMaterialRef.current = material;
  const surfaceSaveTimerRef = useRef<number | null>(null);
  const pendingSurfaceSaveRef = useRef<{
    materialId: string;
    baseMetadata: MaterialMetadata;
    finish: SurfaceFinishState;
  } | null>(null);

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
    setSwatchChannel('diffuse');
    setPbrError(null);
    setPbrStatuses({});
  }, [activeVersion.id, activeVersion.adjustments]);

  const flushPendingSurfaceSave = useCallback(() => {
    if (surfaceSaveTimerRef.current !== null) {
      window.clearTimeout(surfaceSaveTimerRef.current);
      surfaceSaveTimerRef.current = null;
    }
    const pending = pendingSurfaceSaveRef.current;
    if (!pending) return;
    pendingSurfaceSaveRef.current = null;

    const baseMeta =
      latestMaterialRef.current.id === pending.materialId
        ? latestMaterialRef.current.metadata
        : pending.baseMetadata;

    const nextMeta: MaterialMetadata = {
      ...baseMeta,
      renderHints: {
        ...baseMeta.renderHints,
        roughness: pending.finish.roughness,
        metalness: pending.finish.metalness,
        reliefAmount: pending.finish.reliefAmount,
        reliefSource: pending.finish.reliefSource,
        ior: pending.finish.ior,
        clearcoat: pending.finish.clearcoat,
      },
    };
    void updateMaterial(pending.materialId, { metadata: nextMeta }).then(() => onDataMutated());
  }, [onDataMutated]);

  // Flush any pending debounced surface finish edits on unmount or when switching materials
  useEffect(() => {
    return () => {
      flushPendingSurfaceSave();
    };
  }, [material.id, flushPendingSurfaceSave]);

  // Keep live surfaceDraft in sync with stored metadata when no local drag save is pending
  useEffect(() => {
    if (!pendingSurfaceSaveRef.current) {
      setSurfaceDraft(resolveSurfaceFinish(material.metadata.renderHints));
    }
  }, [material.id, material.metadata.renderHints]);

  // Decode attached PBR companion maps into 1024px preview canvases for Swatch & 3D Stage
  useEffect(() => {
    const refs = activeVersion.pbrMaps;
    if (!refs || getPbrMapBlobIds(refs).length === 0) {
      setPbrCanvases({});
      setPbrTick((n) => n + 1);
      return;
    }

    let cancelled = false;
    const decodeMap = async (blobId?: string): Promise<HTMLCanvasElement | null> => {
      if (!blobId) return null;
      const rec = await getImageBlob(blobId);
      if (!rec) return null;
      const decoded = await decodeBlobToRaster(rec.blob, 1024);
      return renderRasterToCanvas(decoded, DEFAULT_ADJUSTMENTS);
    };

    void Promise.all([
      decodeMap(refs.normalBlobId),
      decodeMap(refs.roughnessBlobId),
      decodeMap(refs.heightBlobId),
      decodeMap(refs.metalnessBlobId),
      decodeMap(refs.aoBlobId),
      decodeMap(refs.opacityBlobId),
    ]).then(([normal, roughness, height, metalness, ao, opacity]) => {
      if (cancelled) return;
      setPbrCanvases({ normal, roughness, height, metalness, ao, opacity });
      setPbrTick((n) => n + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeVersion.pbrMaps?.normalBlobId,
    activeVersion.pbrMaps?.roughnessBlobId,
    activeVersion.pbrMaps?.heightBlobId,
    activeVersion.pbrMaps?.metalnessBlobId,
    activeVersion.pbrMaps?.aoBlobId,
    activeVersion.pbrMaps?.opacityBlobId,
  ]);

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
    setRenderTick((tTick) => tTick + 1);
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
    if (patch.metadata && pendingSurfaceSaveRef.current) {
      // Preserve any in-flight debounced surface edits when another metadata field saves
      const fin = pendingSurfaceSaveRef.current.finish;
      patch = {
        ...patch,
        metadata: {
          ...patch.metadata,
          renderHints: {
            ...patch.metadata.renderHints,
            roughness: fin.roughness,
            metalness: fin.metalness,
            reliefAmount: fin.reliefAmount,
            reliefSource: fin.reliefSource,
            ior: fin.ior,
            clearcoat: fin.clearcoat,
          },
        },
      };
      if (surfaceSaveTimerRef.current !== null) {
        window.clearTimeout(surfaceSaveTimerRef.current);
        surfaceSaveTimerRef.current = null;
      }
      pendingSurfaceSaveRef.current = null;
    }
    await updateMaterial(material.id, patch);
    await onDataMutated();
  };

  const scheduleSurfacePersist = useCallback(
    (nextFinish: SurfaceFinishState) => {
      pendingSurfaceSaveRef.current = {
        materialId: latestMaterialRef.current.id,
        baseMetadata: latestMaterialRef.current.metadata,
        finish: nextFinish,
      };
      if (surfaceSaveTimerRef.current !== null) {
        window.clearTimeout(surfaceSaveTimerRef.current);
      }
      surfaceSaveTimerRef.current = window.setTimeout(() => {
        flushPendingSurfaceSave();
      }, 350);
    },
    [flushPendingSurfaceSave]
  );

  const handleSurfaceFinishChange = useCallback(
    (patch: Partial<SurfaceFinishState>) => {
      setSurfaceDraft((prev) => {
        const next = { ...prev, ...patch };
        scheduleSurfacePersist(next);
        return next;
      });
    },
    [scheduleSurfacePersist]
  );

  const handleResetSurfaceFinish = useCallback(() => {
    const current = latestMaterialRef.current;
    const resetFinish: SurfaceFinishState = {
      roughness: finishToDefaultRoughness(current.metadata.finish),
      metalness: 0,
      reliefAmount: getDefaultReliefAmount(current.metadata.renderHints.bumpStrength),
      reliefSource: 'both',
      ior: 1.5,
      clearcoat: 0,
    };
    setSurfaceDraft(resetFinish);
    scheduleSurfacePersist(resetFinish);
  }, [scheduleSurfacePersist]);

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
    const { deletedBlobId } = await deleteVersion(versionId);
    if (deletedBlobId) {
      revokeImageBlobUrls(deletedBlobId);
    }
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
    setIterationStatus(t.status.preparingIteration);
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
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleRecolorHex = async (targetHex: string) => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus(t.status.recoloringHex(targetHex));
    try {
      await recolorMaterialWithHex({
        material,
        baseVersion: activeVersion,
        targetHex,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'HEX recolor failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleUpscale = async (targetLongEdge: 2048 | 4096) => {
    setIsIterating(true);
    setIterationError(null);
    const tier: '2K' | '4K' = targetLongEdge === 4096 ? '4K' : '2K';
    setIterationStatus(t.status.upscaling(tier));
    try {
      await upscaleMaterialVersion({
        material,
        baseVersion: activeVersion,
        targetLongEdge,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Upscale failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleHealSeams = async () => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus(t.status.healingSeams);
    try {
      await healTextureSeams({
        material,
        baseVersion: activeVersion,
        draftAdjustments: draftAdj,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Seam healing failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleApplyQuickSeamless = async (mode: SeamlessStructureMode) => {
    setIterationError(null);
    try {
      await applyQuickSeamlessToVersion({
        material,
        baseVersion: activeVersion,
        mode,
        draftAdjustments: draftAdj,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Quick Seamless failed.');
    }
  };

  const handleAutoEvenLighting = () => {
    setDraftAdj((prev) => ({
      ...prev,
      evenLighting: Math.max(prev.evenLighting ?? 0, 85),
    }));
  };

  const handleExpand = async (opts: { factor: 1.5 | 2 | 3; supplementalRequest?: string }) => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus(t.status.expandingSurface(opts.factor));
    try {
      await expandMaterialVersion({
        material,
        baseVersion: activeVersion,
        factor: opts.factor,
        supplementalRequest: opts.supplementalRequest,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Texture expansion failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleGenerateVariation = async (opts: {
    saveAs: 'version' | 'material';
    variationNote?: string;
  }) => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus(t.status.generatingVariation);
    try {
      const result = await generateMaterialVariation({
        material,
        baseVersion: activeVersion,
        saveAs: opts.saveAs,
        variationNote: opts.variationNote,
        existingFamilyCount: relatedMaterials.length + 1,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      if (result.createdNewMaterial) {
        onOpenMaterial(result.material.id);
      } else {
        await refreshVersions();
      }
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Variation generation failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleFlattenLighting = async () => {
    setIsIterating(true);
    setIterationError(null);
    setIterationStatus(t.status.flatteningLighting);
    try {
      await iterateMaterialVersion({
        material,
        baseVersion: activeVersion,
        mode: 'refine',
        width: activeVersion.generationParams.width,
        height: activeVersion.generationParams.height,
        seamless: activeVersion.generationParams.seamless,
        supplementalRequest:
          'Flatten all low-frequency lighting, exposure ramps, and shadow gradients across all four quadrants so the entire tile has uniform neutral overcast diffuse albedo luminance without changing pattern geometry.',
        inheritPbrMaps: true,
        settings,
        hasServerApiKey,
        onStatus: setIterationStatus,
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setIterationError(err instanceof Error ? err.message : 'Lighting equalization failed.');
      setInspectorTab('adjust');
      setAdjustSubTab('ai');
    } finally {
      setIsIterating(false);
      setIterationStatus('');
    }
  };

  const handleGeneratePbrMaps = async (
    mapTypes: AiPbrMapType[],
    resolutionMode: PbrResolutionMode = '1k'
  ) => {
    setIsGeneratingPbr(true);
    setPbrError(null);
    setPbrStatuses({});
    try {
      await generatePbrMapsForVersion({
        material,
        version: activeVersion,
        mapTypes,
        resolutionMode,
        settings,
        hasServerApiKey,
        onMapStatus: (mapType, state) => {
          setPbrStatuses((prev) => ({ ...prev, [mapType]: state }));
        },
      });
      await onDataMutated();
      await refreshVersions();
    } catch (err) {
      setPbrError(err instanceof Error ? err.message : 'Failed to generate PBR maps.');
      // Refresh library/version even on partial failure so any succeeded maps appear immediately
      await onDataMutated();
      await refreshVersions();
    } finally {
      setIsGeneratingPbr(false);
    }
  };

  const handleInspectPbrChannel = (channel: PbrMapType) => {
    setSwatchChannel(channel);
    setViewportMode('swatch');
  };

  const pbrExportSummary = [
    t.inspector.channelDiffuse,
    ...(activeVersion.pbrMaps?.normalBlobId ? [t.inspector.channelNormal] : []),
    ...(activeVersion.pbrMaps?.roughnessBlobId ? [t.inspector.channelRoughness] : []),
    ...(activeVersion.pbrMaps?.heightBlobId ? [t.inspector.channelHeight] : []),
    ...(activeVersion.pbrMaps?.metalnessBlobId ? [t.inspector.channelMetalness] : []),
    ...(activeVersion.pbrMaps?.aoBlobId ? [t.inspector.channelAo] : []),
    ...(activeVersion.pbrMaps?.opacityBlobId ? [t.inspector.channelOpacity] : []),
  ].join(' + ');

  const hasPbrMaps = Boolean(
    activeVersion.pbrMaps?.normalBlobId ||
      activeVersion.pbrMaps?.roughnessBlobId ||
      activeVersion.pbrMaps?.heightBlobId ||
      activeVersion.pbrMaps?.metalnessBlobId ||
      activeVersion.pbrMaps?.aoBlobId ||
      activeVersion.pbrMaps?.opacityBlobId
  );
  const hasUnsavedAdj = !areAdjustmentsEqual(draftAdj, activeVersion.adjustments);
  const activeRotation = normalizeTextureRotation(draftAdj.rotation);
  const rotatedPbrCanvases = useMemo<PbrCanvasSet>(() => {
    if (activeRotation === 0) return pbrCanvases;
    return {
      normal: pbrCanvases.normal
        ? rotateCanvasQuarterTurn(pbrCanvases.normal, activeRotation, true)
        : null,
      roughness: pbrCanvases.roughness
        ? rotateCanvasQuarterTurn(pbrCanvases.roughness, activeRotation, false)
        : null,
      height: pbrCanvases.height
        ? rotateCanvasQuarterTurn(pbrCanvases.height, activeRotation, false)
        : null,
      metalness: pbrCanvases.metalness
        ? rotateCanvasQuarterTurn(pbrCanvases.metalness, activeRotation, false)
        : null,
      ao: pbrCanvases.ao ? rotateCanvasQuarterTurn(pbrCanvases.ao, activeRotation, false) : null,
      opacity: pbrCanvases.opacity
        ? rotateCanvasQuarterTurn(pbrCanvases.opacity, activeRotation, false)
        : null,
    };
  }, [pbrCanvases, activeRotation]);
  const effectivePbrTick = pbrTick * 4 + activeRotation / 90;
  const displayWidthPx =
    activeRotation === 90 || activeRotation === 270
      ? activeVersion.generationParams.height
      : activeVersion.generationParams.width;
  const displayHeightPx =
    activeRotation === 90 || activeRotation === 270
      ? activeVersion.generationParams.width
      : activeVersion.generationParams.height;
  const displayPhysicalScale = useMemo(
    () => rotatePhysicalScale(material.metadata.physicalScale, activeRotation),
    [material.metadata.physicalScale, activeRotation]
  );

  const handleExport = async (format: ExportFormat) => {
    if (!activeBlob) return;
    setExportMenuOpen(false);
    try {
      const materialForExport = {
        ...material,
        metadata: {
          ...material.metadata,
          renderHints: {
            ...material.metadata.renderHints,
            roughness: surfaceDraft.roughness,
            metalness: surfaceDraft.metalness,
            reliefAmount: surfaceDraft.reliefAmount,
            reliefSource: surfaceDraft.reliefSource,
            ior: surfaceDraft.ior,
            clearcoat: surfaceDraft.clearcoat,
          },
        },
      };
      const filename = await exportMaterialAsset({
        material: materialForExport,
        version: activeVersion,
        baseBlob: activeBlob.blob,
        adjustments: draftAdj,
        format,
      });
      setExportNotice(t.inspector.exportedNotice(filename));
      window.setTimeout(() => setExportNotice(null), 2600);
    } catch (err) {
      setExportNotice(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* Compact Top Inspector Action Bar (3-column aligned on desktop/laptop) */}
      <div className="grid grid-cols-1 items-center gap-2.5 rounded-xl border border-[#eaeae7] bg-white px-3.5 py-2 md:grid-cols-[1fr_auto_1fr]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.inspector.backToLibrary}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-[14.5px] font-medium tracking-[-0.015em] text-[#141414]">
                {material.name}
              </h1>
              <span className="shrink-0 rounded bg-[#141414] px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums">
                v{activeVersion.versionNumber}
              </span>
              {!activeVersion.generationParams.seamless && (
                <span className="hidden shrink-0 rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10px] font-medium text-[#5c5c58] xl:inline">
                  {t.library.slabBadge}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-[#8a8a84]">
              {t.enums.categories[material.metadata.category]} · {material.metadata.primaryColor}
            </p>
          </div>
        </div>

        {/* Center Viewport Mode Switcher */}
        <div
          className="flex items-center justify-self-center rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5"
          role="tablist"
          aria-label="Texture preview modes"
        >
          {(
            [
              { id: 'swatch', label: t.inspector.tabSwatch, icon: Square },
              { id: 'tile', label: t.inspector.tabTile, icon: Grid3X3 },
              { id: 'cube3d', label: t.inspector.tabCube, icon: Box },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewportMode === id}
              onClick={() => setViewportMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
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
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => onToggleFavorite(material.id, !material.favorite)}
            className={`rounded-lg border p-1.5 transition-colors ${
              material.favorite
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
            }`}
            title={material.favorite ? t.library.favoriteRemove : t.library.favoriteAdd}
            aria-label={material.favorite ? t.library.favoriteRemove : t.library.favoriteAdd}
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9]"
            title={t.library.duplicateTooltip}
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span className="hidden sm:inline">{t.inspector.duplicate}</span>
          </button>

          {/* Export Menu */}
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              disabled={!activeBlob}
              onClick={() => setExportMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
              {t.inspector.exportBtn}
              <ChevronDown className="h-3.5 w-3.5 opacity-80" strokeWidth={1.6} />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-64 overflow-hidden rounded-xl border border-[#eaeae7] bg-white p-1.5 shadow-lg">
                <button
                  type="button"
                  onClick={() => void handleExport('pbr-zip')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    {t.inspector.exportPbrZipTitle}
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">
                    {t.inspector.exportPbrZipDesc(pbrExportSummary)}
                  </span>
                </button>
                <div className="my-1 border-t border-[#f0f0ed]" />
                <button
                  type="button"
                  onClick={() => void handleExport('png')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    {t.inspector.exportPngTitle}
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">
                    {t.inspector.exportPngDesc(displayWidthPx, displayHeightPx)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('jpg')}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors hover:bg-[#fafaf9]"
                >
                  <span className="text-[12.5px] font-medium text-[#141414]">
                    {t.inspector.exportJpgTitle}
                  </span>
                  <span className="text-[11px] text-[#8a8a84]">{t.inspector.exportJpgDesc}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Workspace — Strictly bounded to viewport height on 13" laptops (1280×720+) */}
      <div className="grid grid-cols-1 gap-3.5 lg:h-[calc(100vh-152px)] lg:min-h-[440px] lg:flex-none lg:grid-cols-[minmax(0,1fr)_325px] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_365px]">
        {/* Interactive Preview Stage */}
        <div className="relative flex min-h-[380px] flex-col overflow-hidden rounded-xl border border-[#eaeae7] bg-white lg:h-full lg:min-h-0">
          {!raster ? (
            <div className="flex flex-1 items-center justify-center bg-[#fafaf9] text-[12.5px] text-[#8a8a84]">
              {t.inspector.preparingSwatch}
            </div>
          ) : viewportMode === 'swatch' ? (
            <SingleSwatchViewport
              originalCanvas={originalCanvasRef.current}
              adjustedCanvas={adjustedCanvasRef.current}
              pbrCanvases={rotatedPbrCanvases}
              activeChannel={swatchChannel}
              onChannelChange={setSwatchChannel}
              adjustments={draftAdj}
              widthPx={displayWidthPx}
              heightPx={displayHeightPx}
              seamless={activeVersion.generationParams.seamless}
              renderTick={renderTick + effectivePbrTick}
            />
          ) : viewportMode === 'tile' ? (
            <TileCheckViewport
              adjustedCanvas={adjustedCanvasRef.current}
              seamless={activeVersion.generationParams.seamless}
              hasPbrMaps={hasPbrMaps}
              renderTick={renderTick}
              evenLighting={draftAdj.evenLighting ?? 0}
              canUseAi={hasApiKey}
              isIterating={isIterating}
              onApplyQuickSeamless={handleApplyQuickSeamless}
              onFixSeams={() => void handleHealSeams()}
              onAutoEvenLighting={handleAutoEvenLighting}
              onFlattenLighting={() => void handleFlattenLighting()}
            />
          ) : (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center bg-[#f7f7f5] text-[12.5px] text-[#8a8a84]">
                  <div className="flex items-center gap-2">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
                    <span>{t.inspector.loading3dStage}</span>
                  </div>
                </div>
              }
            >
              <LazyCubePreview3D
                adjustedCanvas={adjustedCanvasRef.current}
                pbrCanvases={rotatedPbrCanvases}
                pbrTick={effectivePbrTick}
                renderTick={renderTick}
                physicalScale={displayPhysicalScale}
                surfaceFinish={surfaceDraft}
                pbrEnabled={pbrEnabled}
                onTogglePbr={() => setPbrEnabled((v) => !v)}
                showSurfaceShortcut={inspectorTab !== 'maps'}
                onOpenSurfaceSettings={() => setInspectorTab('maps')}
              />
            </Suspense>
          )}

          {exportNotice && (
            <div className="pointer-events-none absolute top-3 right-3 z-20 rounded-full border border-emerald-200 bg-emerald-50/95 px-3 py-1 text-[11.5px] font-medium text-emerald-800 shadow-xs backdrop-blur-xs">
              {exportNotice}
            </div>
          )}

          {isIterating && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/80 backdrop-blur-[2px]">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
              <p className="mt-2.5 text-[12.5px] font-medium text-[#141414]">
                {iterationStatus || t.inspector.generatingNext}
              </p>
            </div>
          )}
        </div>

        {/* Right Tabbed Inspector Sidebar */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#eaeae7] bg-white lg:h-full">
          <div className="grid shrink-0 grid-cols-4 border-b border-[#eaeae7] bg-[#f7f7f5] p-1">
            {(
              [
                {
                  id: 'adjust',
                  label: t.inspector.sidebarAdjust,
                  icon: SlidersHorizontal,
                  dotColor: hasUnsavedAdj ? 'bg-amber-500' : undefined,
                  dotTitle: hasUnsavedAdj ? t.inspector.unsavedAdjustmentsTooltip : undefined,
                },
                {
                  id: 'maps',
                  label: t.inspector.sidebarMaps,
                  icon: Layers,
                  dotColor: hasPbrMaps ? 'bg-emerald-500' : undefined,
                },
                { id: 'details', label: t.inspector.sidebarDetails, icon: Tag },
                { id: 'versions', label: t.inspector.sidebarVersions, icon: History },
              ] as Array<{
                id: InspectorTab;
                label: string;
                icon: typeof SlidersHorizontal;
                dotColor?: string;
                dotTitle?: string;
              }>
            ).map(({ id, label, icon: Icon, dotColor, dotTitle }) => (
              <button
                key={id}
                type="button"
                onClick={() => setInspectorTab(id)}
                title={dotTitle}
                className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11.5px] font-medium transition-colors ${
                  inspectorTab === id
                    ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                <span className="truncate">{label}</span>
                {dotColor && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {inspectorTab === 'adjust' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
                  <button
                    type="button"
                    onClick={() => setAdjustSubTab('tone')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
                      adjustSubTab === 'tone'
                        ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    <SlidersHorizontal className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    <span>{t.adjust.subTabTone}</span>
                    {hasUnsavedAdj && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                        title={t.inspector.unsavedAdjustmentsTooltip}
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustSubTab('ai')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
                      adjustSubTab === 'ai'
                        ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    <Sparkles className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    <span>{t.adjust.subTabAi}</span>
                  </button>
                </div>

                {adjustSubTab === 'tone' ? (
                  <AdjustmentPanel
                    draft={draftAdj}
                    saved={activeVersion.adjustments}
                    onChange={setDraftAdj}
                    onSaveNewVersion={handleSaveAsNewVersion}
                    onUpdateCurrentVersion={handleUpdateCurrentVersion}
                    isSaving={isSavingAdj}
                  />
                ) : (
                  <AiEditPanel
                    material={material}
                    activeVersion={activeVersion}
                    sourceImage={sourceImage}
                    preferredUnit={settings.preferredUnit}
                    activeRotation={activeRotation}
                    hasApiKey={hasApiKey}
                    isIterating={isIterating}
                    iterationStatus={iterationStatus}
                    iterationError={iterationError}
                    onIterate={(opts) => void handleIterate(opts)}
                    onExpand={(opts) => void handleExpand(opts)}
                    onGenerateVariation={(opts) => void handleGenerateVariation(opts)}
                    onRecolorHex={(hex) => void handleRecolorHex(hex)}
                    onUpscale={(edge) => void handleUpscale(edge)}
                    onOpenSettings={onOpenSettings}
                  />
                )}
              </div>
            ) : inspectorTab === 'maps' ? (
              <MaterialMapsPanel
                material={material}
                versionId={activeVersion.id}
                preferredUnit={settings.preferredUnit}
                diffuseWidth={activeVersion.generationParams.width}
                diffuseHeight={activeVersion.generationParams.height}
                pbrMaps={activeVersion.pbrMaps}
                pbrMapOrigins={activeVersion.pbrMapOrigins}
                pbrEnabled={pbrEnabled}
                surfaceFinish={surfaceDraft}
                hasApiKey={hasApiKey}
                isGeneratingPbr={isGeneratingPbr}
                pbrStatuses={pbrStatuses}
                pbrError={pbrError}
                onGeneratePbrMaps={(types, resMode) => void handleGeneratePbrMaps(types, resMode)}
                onInspectPbrChannel={handleInspectPbrChannel}
                onSurfaceFinishChange={handleSurfaceFinishChange}
                onResetSurfaceFinish={handleResetSurfaceFinish}
                onOpenSettings={onOpenSettings}
                onUpdate={handleUpdateSpec}
              />
            ) : inspectorTab === 'details' ? (
              <MaterialSpecPanel material={material} onUpdate={handleUpdateSpec} />
            ) : (
              <VersionsSourcePanel
                material={material}
                activeVersion={activeVersion}
                versions={versions}
                relatedMaterials={relatedMaterials}
                sourceImage={sourceImage}
                onSelectVersion={handleSelectVersion}
                onDuplicateFromVersion={handleDuplicateFromVersion}
                onDeleteVersion={handleDeleteVersion}
                onOpenMaterial={onOpenMaterial}
                onContinueInSurfacePicker={() => onContinueInPicker(material.id)}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
