import { useCallback, useEffect, useMemo, useState } from 'react';
import { Header, type ActiveTab } from './components/Header';
import { SettingsDialog } from './components/SettingsDialog';
import { GenerationPanel } from './components/create/GenerationPanel';
import { SourceDropzone } from './components/create/SourceDropzone';
import { SurfacePickerCanvas } from './components/create/SurfacePickerCanvas';
import {
  deleteUnusedSourceImage,
  listMaterialSummaries,
  listSourceImages,
} from './lib/db';
import { generateNewMaterial, iterateMaterialVersion } from './lib/nanoBananaClient';
import { fetchServerConfig, loadSettings, saveSettings } from './lib/settings';
import type {
  MaterialRecord,
  MaterialSummary,
  MaterialVersionRecord,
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
  const [deduplicatedNotice, setDeduplicatedNotice] = useState(false);
  const [samplePoint, setSamplePoint] = useState<SamplePoint | null>(null);

  const [activeCreatedMaterial, setActiveCreatedMaterial] = useState<MaterialRecord | null>(null);
  const [activeCreatedVersion, setActiveCreatedVersion] = useState<MaterialVersionRecord | null>(
    null
  );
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

  const handleSourceSelected = (record: SourceImageRecord, deduplicated: boolean) => {
    setActiveSource(record);
    setDeduplicatedNotice(deduplicated);
    setSamplePoint(null);
    setActiveCreatedMaterial(null);
    setActiveCreatedVersion(null);
    setGenerationError(null);
    void refreshData();
  };

  const handleSampleChange = (pt: SamplePoint | null) => {
    setSamplePoint(pt);
    // Picking a new spot starts a fresh material extraction unless still viewing same spot
    setActiveCreatedMaterial(null);
    setActiveCreatedVersion(null);
    setGenerationError(null);
  };

  const handleDeleteUnusedSource = async (sourceId: string) => {
    await deleteUnusedSourceImage(sourceId);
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
    supplementalRequest: string;
  }) => {
    if (!activeSource || !samplePoint) return;
    setIsGenerating(true);
    setGenerationError(null);
    setStatusMessage('Preparing surface cues…');
    try {
      const { material, version } = await generateNewMaterial({
        sourceImage: activeSource,
        samplePoint,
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
    setStatusMessage('Preparing iteration…');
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

  const hasApiKey = Boolean(settings.apiKey.trim()) || hasServerApiKey;

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#141414]">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        materialCount={materialSummaries.length}
        hasApiKey={hasApiKey}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-5 py-5">
        {activeTab === 'create' ? (
          activeSource ? (
            <div className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
              <SurfacePickerCanvas
                sourceImage={activeSource}
                samplePoint={samplePoint}
                onSampleChange={handleSampleChange}
                existingMaterials={existingMaterialsForSource}
                onInspectExistingMaterial={() => setActiveTab('library')}
                onChangeSource={() => {
                  setActiveSource(null);
                  setSamplePoint(null);
                  setActiveCreatedMaterial(null);
                  setActiveCreatedVersion(null);
                  setDeduplicatedNotice(false);
                  setGenerationError(null);
                }}
                deduplicatedNotice={deduplicatedNotice}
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
                onOpenInspector={() => setActiveTab('library')}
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
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[#e6e6e3] bg-[#fafaf9] p-12 text-center">
            <p className="text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
              Material Library
            </p>
            <h2 className="mt-2 text-[18px] font-medium tracking-[-0.015em] text-[#141414]">
              {materialSummaries.length > 0
                ? `${materialSummaries.length} cached materials ready — Library UI arrives in Commit 5`
                : 'Your cached materials will appear here'}
            </h2>
          </section>
        )}
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        hasServerApiKey={hasServerApiKey}
        onSave={handleSaveSettings}
      />
    </div>
  );
}

export default App;
