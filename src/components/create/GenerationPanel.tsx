import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Grid3X3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { getImageBlob } from '../../lib/db';
import { formatPhysicalScale } from '../../lib/units';
import type {
  ImageBlobRecord,
  MaterialRecord,
  MaterialVersionRecord,
  SamplePoint,
} from '../../types/material';
import type { StudioSettings } from '../../types/settings';

const RESOLUTION_PRESETS = [512, 1000, 1024, 2048, 4096];

const QUICK_REFINEMENTS = [
  'Warmer undertone',
  'Softer contrast',
  'Finer grain / weave',
  'Fix tiling seams',
];

interface GenerationPanelProps {
  samplePoint: SamplePoint | null;
  settings: StudioSettings;
  hasApiKey: boolean;
  isGenerating: boolean;
  statusMessage: string;
  errorMessage: string | null;
  activeMaterial: MaterialRecord | null;
  activeVersion: MaterialVersionRecord | null;
  onGenerate: (opts: {
    width: number;
    height: number;
    seamless: boolean;
    supplementalRequest: string;
  }) => void;
  onIterate: (opts: {
    mode: 'redo' | 'refine';
    width: number;
    height: number;
    seamless: boolean;
    supplementalRequest: string;
  }) => void;
  onResetToNewSample: () => void;
  onOpenInspector: (materialId: string) => void;
  onOpenSettings: () => void;
}

export function GenerationPanel({
  samplePoint,
  settings,
  hasApiKey,
  isGenerating,
  statusMessage,
  errorMessage,
  activeMaterial,
  activeVersion,
  onGenerate,
  onIterate,
  onResetToNewSample,
  onOpenInspector,
  onOpenSettings,
}: GenerationPanelProps) {
  const [width, setWidth] = useState(settings.defaultSize);
  const [height, setHeight] = useState(settings.defaultSize);
  const [customDims, setCustomDims] = useState(false);
  const [seamless, setSeamless] = useState(settings.defaultSeamless);
  const [initialNote, setInitialNote] = useState('');
  const [supplementalNote, setSupplementalNote] = useState('');
  const [refineFromCurrent, setRefineFromCurrent] = useState(true);
  const [previewMode, setPreviewMode] = useState<'single' | 'tile'>('single');
  const [activeBlob, setActiveBlob] = useState<ImageBlobRecord | null>(null);

  useEffect(() => {
    setWidth(settings.defaultSize);
    setHeight(settings.defaultSize);
  }, [settings.defaultSize]);

  useEffect(() => {
    if (!activeVersion) {
      setActiveBlob(null);
      return;
    }
    let cancelled = false;
    void getImageBlob(activeVersion.baseBlobId).then((blob) => {
      if (!cancelled) setActiveBlob(blob);
    });
    return () => {
      cancelled = true;
    };
  }, [activeVersion]);

  const previewUrl = activeBlob
    ? getOrCreateBlobUrl(`blob-full-${activeBlob.id}`, activeBlob.blob)
    : null;

  const handleSelectPreset = (size: number) => {
    setWidth(size);
    setHeight(size);
    setCustomDims(false);
  };

  const clampDim = (val: number) => Math.max(256, Math.min(4096, Math.round(val) || 1000));

  const handleSubmitInitial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!samplePoint || isGenerating) return;
    onGenerate({
      width: clampDim(width),
      height: clampDim(height),
      seamless,
      supplementalRequest: initialNote.trim(),
    });
  };

  const handleSubmitSupplemental = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMaterial || !activeVersion || isGenerating || !supplementalNote.trim()) return;
    onIterate({
      mode: refineFromCurrent ? 'refine' : 'redo',
      width: clampDim(width),
      height: clampDim(height),
      seamless,
      supplementalRequest: supplementalNote.trim(),
    });
    setSupplementalNote('');
  };

  return (
    <aside className="flex h-full flex-col overflow-y-auto rounded-xl border border-[#e6e6e3] bg-white">
      <div className="border-b border-[#e6e6e3] px-5 py-3.5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
              Diffuse / Albedo Map
            </p>
            <h2 className="mt-0.5 text-[15px] font-medium text-[#141414]">
              {activeMaterial ? activeMaterial.name : 'Texture Specification'}
            </h2>
          </div>
          {activeMaterial && (
            <button
              type="button"
              onClick={onResetToNewSample}
              className="inline-flex items-center gap-1 rounded-md border border-[#e6e6e3] px-2.5 py-1 text-[11.5px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
              title="Extract another distinct material from this same reference photo"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
              New Surface
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-5 p-5">
        {/* Missing API Key Banner */}
        {!hasApiKey && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
            <p className="text-[12.5px] font-medium text-amber-900">
              Connect Gemini API to generate textures
            </p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-amber-800/90">
              Add your API key in Settings or set <code className="font-mono">GEMINI_API_KEY</code>{' '}
              in <code className="font-mono">.env.local</code>.
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#2a2a28]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} />
              Open Settings
            </button>
          </div>
        )}

        {/* Resolution Selector */}
        <div>
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium text-[#141414]">Texture Size (px)</label>
            <button
              type="button"
              onClick={() => setCustomDims((c) => !c)}
              className="text-[11.5px] font-medium text-[#5c5c58] underline decoration-[#d4d4d0] underline-offset-2 hover:text-[#141414]"
            >
              {customDims ? 'Use presets' : 'Custom size'}
            </button>
          </div>

          {!customDims ? (
            <div className="mt-2 grid grid-cols-5 gap-1.5">
              {RESOLUTION_PRESETS.map((sz) => {
                const selected = width === sz && height === sz;
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => handleSelectPreset(sz)}
                    className={`rounded-lg border py-1.5 text-[12px] font-medium tabular-nums transition-colors ${
                      selected
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#e6e6e3] bg-[#fafaf9] text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
                    }`}
                  >
                    {sz}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="flex items-center rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-2.5 py-1.5 focus-within:border-[#141414] focus-within:bg-white">
                <span className="text-[11px] font-medium text-[#8a8a84]">W</span>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  className="w-full bg-transparent text-right text-[13px] font-medium text-[#141414] tabular-nums focus:outline-none"
                />
                <span className="ml-1 text-[11px] text-[#8a8a84]">px</span>
              </div>
              <div className="flex items-center rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-2.5 py-1.5 focus-within:border-[#141414] focus-within:bg-white">
                <span className="text-[11px] font-medium text-[#8a8a84]">H</span>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value))}
                  className="w-full bg-transparent text-right text-[13px] font-medium text-[#141414] tabular-nums focus:outline-none"
                />
                <span className="ml-1 text-[11px] text-[#8a8a84]">px</span>
              </div>
            </div>
          )}
        </div>

        {/* Seamless Toggle */}
        <div className="flex items-center justify-between rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3.5 py-2.5">
          <div>
            <p className="text-[12.5px] font-medium text-[#141414]">Seamless Tileable Map</p>
            <p className="text-[11px] text-[#8a8a84]">
              Continuous edge-to-edge repeat for SketchUp / V-Ray
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={seamless}
            onClick={() => setSeamless((s) => !s)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              seamless ? 'bg-[#141414]' : 'bg-[#d4d4d0]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                seamless ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Initial Generate Form (shown when no material generated yet for current click) */}
        {!activeMaterial && (
          <form onSubmit={handleSubmitInitial} className="space-y-3">
            <div>
              <label htmlFor="initial-note" className="text-[12px] font-medium text-[#141414]">
                Material Direction <span className="font-normal text-[#8a8a84]">(optional)</span>
              </label>
              <textarea
                id="initial-note"
                rows={2}
                value={initialNote}
                onChange={(e) => setInitialNote(e.target.value)}
                placeholder="e.g. Match the unlit matte oak tone, keep plank joints subtle…"
                className="mt-1.5 w-full resize-none rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3 py-2 text-[12.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={!samplePoint || isGenerating || !hasApiKey}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#141414] px-4 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#d4d4d0] disabled:text-[#8a8a84]"
            >
              {isGenerating ? (
                <>
                  <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  <span>{statusMessage || 'Generating texture…'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" strokeWidth={1.6} />
                  <span>
                    {samplePoint
                      ? `Generate ${width}×${height} Diffuse Map`
                      : 'Click a surface on the photo first'}
                  </span>
                </>
              )}
            </button>
          </form>
        )}

        {/* Error Display */}
        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-red-700"
          >
            {errorMessage}
          </div>
        )}

        {/* Live Result & Iteration Controls */}
        {activeMaterial && activeVersion && (
          <div className="space-y-4 border-t border-[#e6e6e3] pt-4">
            {/* Result Swatch + Single/Tile Toggle */}
            <div className="overflow-hidden rounded-xl border border-[#e6e6e3] bg-[#fafaf9]">
              <div className="flex items-center justify-between border-b border-[#e6e6e3] bg-white px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[#141414] px-1.5 py-0.5 text-[10.5px] font-medium text-white tabular-nums">
                    v{activeVersion.versionNumber}
                  </span>
                  <span className="text-[11.5px] text-[#5c5c58] tabular-nums">
                    {activeVersion.generationParams.width}×{activeVersion.generationParams.height}
                  </span>
                  {activeVersion.generationParams.seamless && (
                    <span className="rounded-full bg-[#f4f4f2] px-2 py-0.5 text-[10.5px] font-medium text-[#5c5c58]">
                      Seamless
                    </span>
                  )}
                </div>

                <div className="flex items-center rounded-md border border-[#e6e6e3] bg-[#fafaf9] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('single')}
                    className={`rounded p-1 transition-colors ${
                      previewMode === 'single'
                        ? 'bg-white text-[#141414] shadow-2xs'
                        : 'text-[#8a8a84] hover:text-[#141414]'
                    }`}
                    title="Single Swatch"
                  >
                    <Square className="h-3.5 w-3.5" strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('tile')}
                    className={`rounded p-1 transition-colors ${
                      previewMode === 'tile'
                        ? 'bg-white text-[#141414] shadow-2xs'
                        : 'text-[#8a8a84] hover:text-[#141414]'
                    }`}
                    title="3×3 Tile Preview"
                  >
                    <Grid3X3 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  </button>
                </div>
              </div>

              <div className="relative aspect-square w-full overflow-hidden bg-[#f4f4f2]">
                {previewUrl ? (
                  previewMode === 'single' ? (
                    <img
                      src={previewUrl}
                      alt={activeMaterial.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div
                      className="h-full w-full"
                      style={{
                        backgroundImage: `url(${previewUrl})`,
                        backgroundRepeat: 'repeat',
                        backgroundSize: '33.333% 33.333%',
                      }}
                    />
                  )
                ) : (
                  <div className="flex h-full items-center justify-center text-[12px] text-[#8a8a84]">
                    Loading swatch…
                  </div>
                )}

                {isGenerating && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/85 backdrop-blur-[2px]">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
                    <p className="mt-2.5 text-[12px] font-medium text-[#141414]">
                      {statusMessage || 'Updating texture…'}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Auto Semantic Tags & Physical Scale Summary */}
            <div className="space-y-2 rounded-lg border border-[#e6e6e3] bg-[#fafaf9] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {activeMaterial.metadata.dominantHexes.slice(0, 4).map((hex) => (
                    <span
                      key={hex}
                      title={hex}
                      className="h-3.5 w-3.5 rounded-full border border-black/10"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <span className="ml-1 text-[12px] font-medium text-[#141414]">
                    {activeMaterial.metadata.primaryColor}
                  </span>
                </div>
                <span className="text-[11px] text-[#8a8a84] tabular-nums">
                  {formatPhysicalScale(
                    activeMaterial.metadata.physicalScale.widthCm,
                    activeMaterial.metadata.physicalScale.heightCm,
                    settings.preferredUnit
                  )}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-md border border-[#e6e6e3] bg-white px-2 py-0.5 text-[11px] font-medium text-[#141414]">
                  {activeMaterial.metadata.category}
                </span>
                <span className="rounded-md border border-[#e6e6e3] bg-white px-2 py-0.5 text-[11px] text-[#5c5c58]">
                  {activeMaterial.metadata.finish}
                </span>
                {activeMaterial.metadata.tags.slice(0, 4).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[#efefec] px-2 py-0.5 text-[10.5px] text-[#5c5c58]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            {/* Redo & Open in Inspector */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isGenerating || !hasApiKey}
                onClick={() =>
                  onIterate({
                    mode: 'redo',
                    width: clampDim(width),
                    height: clampDim(height),
                    seamless,
                    supplementalRequest: '',
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-2 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9] disabled:opacity-45"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
                Redo Variation
              </button>
              <button
                type="button"
                onClick={() => onOpenInspector(activeMaterial.id)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
              >
                <span>Inspect &amp; 3D</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            </div>

            {/* Supplemental Request Box */}
            <form
              onSubmit={handleSubmitSupplemental}
              className="space-y-2.5 border-t border-[#e6e6e3] pt-3.5"
            >
              <div className="flex items-center justify-between">
                <label htmlFor="supplemental-note" className="text-[12px] font-medium text-[#141414]">
                  Supplemental Request
                </label>
                <button
                  type="button"
                  onClick={() => setRefineFromCurrent((v) => !v)}
                  className="text-[11px] text-[#5c5c58] hover:text-[#141414]"
                  title="Switch between refining the current result or regenerating fresh from the source photo"
                >
                  Mode:{' '}
                  <span className="font-medium text-[#141414]">
                    {refineFromCurrent ? 'Refine v' + activeVersion.versionNumber : 'Fresh from source'}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {QUICK_REFINEMENTS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() =>
                      setSupplementalNote((prev) => (prev ? `${prev}, ${chip.toLowerCase()}` : chip))
                    }
                    className="rounded-full border border-[#e6e6e3] bg-[#fafaf9] px-2 py-0.5 text-[11px] text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
                  >
                    + {chip}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                <input
                  id="supplemental-note"
                  type="text"
                  value={supplementalNote}
                  onChange={(e) => setSupplementalNote(e.target.value)}
                  placeholder="Describe adjustment (e.g. narrower oak planks)…"
                  className="min-w-0 flex-1 rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3 py-2 text-[12.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isGenerating || !supplementalNote.trim() || !hasApiKey}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-white px-3 py-2 text-[12.5px] font-medium text-[#141414] transition-colors hover:bg-[#141414] hover:text-white disabled:cursor-not-allowed disabled:border-[#e6e6e3] disabled:text-[#8a8a84]"
                >
                  <Wand2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Apply
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </aside>
  );
}
