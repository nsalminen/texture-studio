import { useCallback, useEffect, useMemo, useState } from 'react';
import { Header, type ActiveTab } from './components/Header';
import { SettingsDialog } from './components/SettingsDialog';
import { SourceDropzone } from './components/create/SourceDropzone';
import { SurfacePickerCanvas } from './components/create/SurfacePickerCanvas';
import {
  deleteUnusedSourceImage,
  listMaterialSummaries,
  listSourceImages,
} from './lib/db';
import { fetchServerConfig, loadSettings, saveSettings } from './lib/settings';
import type { MaterialSummary, SamplePoint, SourceImageRecord } from './types/material';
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
    void refreshData();
  };

  const handleDeleteUnusedSource = async (sourceId: string) => {
    await deleteUnusedSourceImage(sourceId);
    if (activeSource?.id === sourceId) {
      setActiveSource(null);
      setSamplePoint(null);
    }
    void refreshData();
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
            <div className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
              <SurfacePickerCanvas
                sourceImage={activeSource}
                samplePoint={samplePoint}
                onSampleChange={setSamplePoint}
                existingMaterials={existingMaterialsForSource}
                onChangeSource={() => {
                  setActiveSource(null);
                  setSamplePoint(null);
                  setDeduplicatedNotice(false);
                }}
                deduplicatedNotice={deduplicatedNotice}
              />

              <aside className="flex flex-col rounded-xl border border-[#e6e6e3] bg-[#fafaf9] p-5">
                <p className="text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
                  Diffuse Map Generator
                </p>
                <h2 className="mt-1 text-[16px] font-medium text-[#141414]">
                  {samplePoint ? 'Surface Ready' : 'Select a Surface'}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#5c5c58]">
                  {samplePoint
                    ? `Target locked at (${Math.round(samplePoint.x * 100)}%, ${Math.round(samplePoint.y * 100)}%). Nano Banana generation panel wires in next commit.`
                    : 'Click any surface on the reference photo to target it for texture extraction.'}
                </p>
              </aside>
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
              Your cached materials will appear here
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
