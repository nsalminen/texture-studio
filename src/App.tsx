import { useEffect, useState } from 'react';
import { Header, type ActiveTab } from './components/Header';
import { SettingsDialog } from './components/SettingsDialog';
import { fetchServerConfig, loadSettings, saveSettings } from './lib/settings';
import type { StudioSettings } from './types/settings';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('create');
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [hasServerApiKey, setHasServerApiKey] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    void fetchServerConfig().then((cfg) => setHasServerApiKey(cfg.hasServerApiKey));
  }, []);

  const handleSaveSettings = (next: StudioSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const hasApiKey = Boolean(settings.apiKey.trim()) || hasServerApiKey;

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#141414]">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        materialCount={0}
        hasApiKey={hasApiKey}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-5 py-6">
        {activeTab === 'create' ? (
          <section className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#d4d4d0] bg-[#fafaf9] p-12 text-center">
            <p className="text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
              Surface Sampler
            </p>
            <h1 className="mt-2 text-[22px] font-medium tracking-[-0.02em] text-[#141414]">
              Upload a reference photo to sample architectural materials
            </h1>
            <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-[#5c5c58]">
              Generate flat-lit, seamless diffuse maps for SketchUp, V-Ray, and Enscape using Nano
              Banana.
            </p>
          </section>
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
