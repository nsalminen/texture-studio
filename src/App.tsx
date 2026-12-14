import { useCallback, useEffect, useMemo, useState } from 'react';
import { I18nProvider, getMessages } from './i18n/I18nContext';
import { Header, type ActiveTab } from './components/Header';
import { SettingsDialog } from './components/SettingsDialog';
import { GenerationPanel } from './components/create/GenerationPanel';
import { SourceDropzone } from './components/create/SourceDropzone';
import { SurfacePickerCanvas } from './components/create/SurfacePickerCanvas';
import { MaterialInspector, type ViewportMode } from './components/inspector/MaterialInspector';
import { LibraryView } from './components/library/LibraryView';
import { revokeImageBlobUrls, revokeSourceImageUrls } from './lib/blobUrlManager';
import {
  deleteMaterial,
  deleteUnusedSourceImage,
  duplicateMaterial,
  getSourceImage,
  listMaterialSummaries,
  listSourceImages,
  updateMaterial,
} from './lib/db';
import { exportSelectedMaterialsZip } from './lib/exportTexture';
import { exportAllLibraryToZip, importLibraryArchiveZip } from './lib/libraryArchive';
import { useLibrarySync } from './lib/sync/syncManager';
import { generateNewMaterial, iterateMaterialVersion } from './lib/nanoBananaClient';
import { fetchServerConfig, loadSettings, saveSettings } from './lib/settings';
import { importMaterialFile } from './lib/sourceIngest';
import type {
  MaterialRecord,
  MaterialSummary,
  MaterialVersionRecord,
  PhysicalScale,
  SamplePoint,
  SourceImageRecord,
} from './types/material';
import type { StudioSettings } from './types/settings';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('create');
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [hasServerApiKey, setHasServerApiKey] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [sourceImages, setSourceImages] = useState<SourceImageRecord[]>([]);
  const [materialSummaries, setMaterialSummaries] = useState<MaterialSummary[]>([]);

  const [activeSource, setActiveSource] = useState<SourceImageRecord | null>(null);
  const [samplePoint, setSamplePoint] = useState<SamplePoint | null>(null);

  const [activeCreatedMaterial, setActiveCreatedMaterial] = useState<MaterialRecord | null>(null);
  const [activeCreatedVersion, setActiveCreatedVersion] = useState<MaterialVersionRecord | null>(
    null
  );
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [inspectorInitialMode, setInspectorInitialMode] = useState<ViewportMode>('swatch');

  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [generationError, setGenerationError] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const [sources, summaries] = await Promise.all([
      listSourceImages(),
      listMaterialSummaries(),
    ]);
    setSourceImages(sources);
    setMaterialSummaries(summaries);
  }, []);

  const librarySync = useLibrarySync(refreshData);

  useEffect(() => {
    void fetchServerConfig().then((cfg) => setHasServerApiKey(cfg.hasServerApiKey));
    void refreshData();
  }, [refreshData]);

  const handleSaveSettings = (next: StudioSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const materialCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of materialSummaries) {
      if (item.material.sourceImageId) {
        map.set(
          item.material.sourceImageId,
          (map.get(item.material.sourceImageId) ?? 0) + 1
        );
      }
    }
    return map;
  }, [materialSummaries]);

  const existingMaterialsForSource = useMemo(() => {
    if (!activeSource) return [];
    return materialSummaries
      .filter((s) => s.material.sourceImageId === activeSource.id)
      .map((s) => s.material);
  }, [activeSource, materialSummaries]);

  const handleSourceSelected = (record: SourceImageRecord) => {
    setActiveSource(record);
    setSamplePoint(null);
    setActiveCreatedMaterial(null);
    setActiveCreatedVersion(null);
    setGenerationError(null);
    void refreshData();
  };

  const handleOpenSourceInCreate = async (sourceImageId: string) => {
    const src = await getSourceImage(sourceImageId);
    if (!src) return;
    setActiveSource(src);
    setSamplePoint(null);
    setActiveCreatedMaterial(null);
    setActiveCreatedVersion(null);
    setGenerationError(null);
    setSelectedMaterialId(null);
    setActiveTab('create');
  };

  const handleSampleChange = (pt: SamplePoint | null) => {
    setSamplePoint(pt);
    setActiveCreatedMaterial(null);
    setActiveCreatedVersion(null);
    setGenerationError(null);
  };

  const handleDeleteUnusedSource = async (sourceId: string) => {
    const deleted = await deleteUnusedSourceImage(sourceId);
    if (deleted) {
      revokeSourceImageUrls(sourceId);
    }
    if (activeSource?.id === sourceId) {
      setActiveSource(null);
      setSamplePoint(null);
    }
    void refreshData();
  };

  const handleGenerate = async (opts: {
    width: number;
    height: number;
    seamless: boolean;
    physicalScale?: PhysicalScale;
    supplementalRequest: string;
    targetHex?: string;
  }) => {
    if (!activeSource || !samplePoint) return;
    setIsGenerating(true);
    setGenerationError(null);
    setStatusMessage(getMessages(settings.language).status.preparingCues);
    try {
      const { material, version } = await generateNewMaterial({
        sourceImage: activeSource,
        samplePoint,
        width: opts.width,
        height: opts.height,
        seamless: opts.seamless,
        physicalScale: opts.physicalScale,
        supplementalRequest: opts.supplementalRequest,
        targetHex: opts.targetHex,
        settings,
        hasServerApiKey,
        onStatus: setStatusMessage,
      });
      setActiveCreatedMaterial(material);
      setActiveCreatedVersion(version);
      await refreshData();
    } catch (err) {
      setGenerationError(err instanceof Error ? err.message : 'Texture generation failed.');
    } finally {
      setIsGenerating(false);
      setStatusMessage('');
    }
  };

  const handleIterate = async (opts: {
    mode: 'redo' | 'refine';
    width: number;
    height: number;
    seamless: boolean;
    supplementalRequest: string;
  }) => {
    if (!activeCreatedMaterial || !activeCreatedVersion) return;
    setIsGenerating(true);
    setGenerationError(null);
    setStatusMessage(getMessages(settings.language).status.preparingIteration);
    try {
      const { material, version } = await iterateMaterialVersion({
        material: activeCreatedMaterial,
        baseVersion: activeCreatedVersion,
        mode: opts.mode,
        width: opts.width,
        height: opts.height,
        seamless: opts.seamless,
        supplementalRequest: opts.supplementalRequest,
        settings,
        hasServerApiKey,
        onStatus: setStatusMessage,
      });
      setActiveCreatedMaterial(material);
      setActiveCreatedVersion(version);
      await refreshData();
    } catch (err) {
      setGenerationError(err instanceof Error ? err.message : 'Iteration failed.');
    } finally {
      setIsGenerating(false);
      setStatusMessage('');
    }
  };

  const handleDuplicateMaterial = async (materialId: string) => {
    await duplicateMaterial(materialId);
    await refreshData();
  };

  const handleToggleFavorite = async (materialId: string, favorite: boolean) => {
    await updateMaterial(materialId, { favorite });
    await refreshData();
  };

  const handleDeleteMaterial = async (materialId: string) => {
    const { deletedBlobIds, deletedSourceImageId } = await deleteMaterial(materialId);
    for (const blobId of deletedBlobIds) {
      revokeImageBlobUrls(blobId);
    }
    if (deletedSourceImageId) {
      revokeSourceImageUrls(deletedSourceImageId);
    }
    if (selectedMaterialId === materialId) {
      setSelectedMaterialId(null);
    }
    if (activeCreatedMaterial?.id === materialId) {
      setActiveCreatedMaterial(null);
      setActiveCreatedVersion(null);
    }
    await refreshData();
  };

  const handleDeleteMaterials = async (materialIds: string[]) => {
    const idSet = new Set(materialIds);
    for (const id of materialIds) {
      const { deletedBlobIds, deletedSourceImageId } = await deleteMaterial(id);
      for (const blobId of deletedBlobIds) {
        revokeImageBlobUrls(blobId);
      }
      if (deletedSourceImageId) {
        revokeSourceImageUrls(deletedSourceImageId);
      }
    }
    if (selectedMaterialId && idSet.has(selectedMaterialId)) {
      setSelectedMaterialId(null);
    }
    if (activeCreatedMaterial && idSet.has(activeCreatedMaterial.id)) {
      setActiveCreatedMaterial(null);
      setActiveCreatedVersion(null);
    }
    await refreshData();
  };

  const handleImportMaterials = async (
    files: File[]
  ): Promise<{ count: number; mapCount: number }> => {
    let totalCount = 0;
    let totalMaps = 0;
    for (const file of files) {
      const results = await importMaterialFile(file);
      totalCount += results.length;
      for (const r of results) {
        totalMaps += r.importedMapTypes.length;
      }
    }
    if (totalCount > 0) {
      await refreshData();
    }
    return { count: totalCount, mapCount: totalMaps };
  };

  const handleContinueMaterialInPicker = async (materialId: string) => {
    const summary = materialSummaries.find((s) => s.material.id === materialId);
    if (!summary?.material.sourceImageId) return;
    const src = await getSourceImage(summary.material.sourceImageId);
    if (!src) return;
    setActiveSource(src);
    setSamplePoint(summary.material.samplePoint ? { ...summary.material.samplePoint } : null);
    setActiveCreatedMaterial(summary.material);
    setActiveCreatedVersion(summary.activeVersion);
    setGenerationError(null);
    setSelectedMaterialId(null);
    setActiveTab('create');
  };

  const handleOpenInspector = (materialId: string, initialMode: ViewportMode = 'swatch') => {
    setInspectorInitialMode(initialMode);
    setSelectedMaterialId(materialId);
    setActiveTab('library');
  };

  const selectedSummary = useMemo(
    () => materialSummaries.find((s) => s.material.id === selectedMaterialId) ?? null,
    [materialSummaries, selectedMaterialId]
  );

  const relatedMaterials = useMemo(() => {
    if (!selectedSummary) return [];
    const byId = new Map(materialSummaries.map((s) => [s.material.id, s]));
    const resolveRootId = (id: string): string => {
      let currentId = id;
      const seen = new Set<string>();
      while (!seen.has(currentId)) {
        seen.add(currentId);
        const parentId = byId.get(currentId)?.material.duplicatedFromMaterialId;
        if (!parentId || !byId.has(parentId)) break;
        currentId = parentId;
      }
      return currentId;
    };

    const selectedRoot = resolveRootId(selectedSummary.material.id);
    return materialSummaries
      .filter(
        (item) =>
          item.material.id !== selectedSummary.material.id &&
          resolveRootId(item.material.id) === selectedRoot
      )
      .sort((a, b) => {
        // Keep the root parent material first, then newest variations/copies
        if (a.material.id === selectedRoot) return -1;
        if (b.material.id === selectedRoot) return 1;
        return b.material.createdAt - a.material.createdAt;
      });
  }, [materialSummaries, selectedSummary]);

  const hasApiKey = Boolean(settings.apiKey.trim()) || hasServerApiKey;

  return (
    <I18nProvider locale={settings.language}>
      <div className="flex min-h-screen flex-col bg-white text-[#141414]">
        <Header
          activeTab={activeTab}
          onTabChange={(tab) => {
            setActiveTab(tab);
            if (tab === 'library') setSelectedMaterialId(null);
          }}
          materialCount={materialSummaries.length}
          hasApiKey={hasApiKey}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 py-3.5 xl:px-6 xl:py-4">
          {activeTab === 'create' ? (
            activeSource ? (
              <div className="grid grid-cols-1 gap-4 lg:h-[calc(100vh-78px)] lg:min-h-[480px] lg:flex-none lg:grid-cols-[minmax(0,1fr)_340px] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_370px]">
              <SurfacePickerCanvas
                sourceImage={activeSource}
                samplePoint={samplePoint}
                onSampleChange={handleSampleChange}
                existingMaterials={existingMaterialsForSource}
                onInspectExistingMaterial={handleOpenInspector}
                onChangeSource={() => {
                  setActiveSource(null);
                  setSamplePoint(null);
                  setActiveCreatedMaterial(null);
                  setActiveCreatedVersion(null);
                  setGenerationError(null);
                }}
              />

              <GenerationPanel
                samplePoint={samplePoint}
                settings={settings}
                hasApiKey={hasApiKey}
                isGenerating={isGenerating}
                statusMessage={statusMessage}
                errorMessage={generationError}
                activeMaterial={activeCreatedMaterial}
                activeVersion={activeCreatedVersion}
                onGenerate={handleGenerate}
                onIterate={handleIterate}
                onResetToNewSample={() => {
                  setSamplePoint(null);
                  setActiveCreatedMaterial(null);
                  setActiveCreatedVersion(null);
                  setGenerationError(null);
                }}
                onOpenInspector={(id) => handleOpenInspector(id, 'cube3d')}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </div>
          ) : (
            <SourceDropzone
              recentSources={sourceImages}
              materialCountBySource={materialCountBySource}
              onSourceSelected={handleSourceSelected}
              onDeleteUnusedSource={handleDeleteUnusedSource}
            />
          )
        ) : selectedSummary ? (
          <MaterialInspector
            key={selectedSummary.material.id}
            summary={selectedSummary}
            relatedMaterials={relatedMaterials}
            initialViewportMode={inspectorInitialMode}
            settings={settings}
            hasServerApiKey={hasServerApiKey}
            onBack={() => setSelectedMaterialId(null)}
            onDuplicate={async (id) => {
              const { material } = await duplicateMaterial(id);
              await refreshData();
              setInspectorInitialMode('swatch');
              setSelectedMaterialId(material.id);
            }}
            onOpenMaterial={(id) => {
              setInspectorInitialMode('swatch');
              setSelectedMaterialId(id);
            }}
            onToggleFavorite={handleToggleFavorite}
            onContinueInPicker={(id) => void handleContinueMaterialInPicker(id)}
            onOpenSettings={() => setSettingsOpen(true)}
            onDataMutated={refreshData}
          />
        ) : (
          <LibraryView
            items={materialSummaries}
            preferredUnit={settings.preferredUnit}
            sync={librarySync}
            onSelectMaterial={(id) => handleOpenInspector(id, 'swatch')}
            onDuplicateMaterial={handleDuplicateMaterial}
            onToggleFavorite={handleToggleFavorite}
            onDeleteMaterial={handleDeleteMaterial}
            onDeleteMaterials={handleDeleteMaterials}
            onImportMaterials={handleImportMaterials}
            onExportSelected={(selected) => exportSelectedMaterialsZip(selected)}
            onGoToCreate={() => setActiveTab('create')}
            onOpenSourceInCreate={handleOpenSourceInCreate}
          />
        )}
      </main>

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          hasServerApiKey={hasServerApiKey}
          hasBackupData={materialSummaries.length > 0 || sourceImages.length > 0}
          sync={librarySync}
          onSave={handleSaveSettings}
          onExportBackup={() => exportAllLibraryToZip()}
          onImportBackup={async (file) => {
            const summary = await importLibraryArchiveZip(file);
            await refreshData();
            return summary;
          }}
        />
      </div>
    </I18nProvider>
  );
}

export default App;
