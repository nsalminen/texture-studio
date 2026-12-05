import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, X } from 'lucide-react';
import {
  NANO_BANANA_MODELS,
  type MeasurementUnit,
  type StudioSettings,
} from '../types/settings';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onSave: (next: StudioSettings) => void;
}

const SIZE_PRESETS = [512, 1000, 1024, 2048, 4096];

export function SettingsDialog({
  open,
  onClose,
  settings,
  hasServerApiKey,
  onSave,
}: SettingsDialogProps) {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setShowKey(false);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[#e6e6e3] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#e6e6e3] px-6 py-4">
          <div>
            <h2 id="settings-dialog-title" className="text-[15px] font-medium text-[#141414]">
              Studio Settings
            </h2>
            <p className="mt-0.5 text-[12px] text-[#8a8a84]">
              Nano Banana API connection, model selection &amp; SketchUp defaults
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#5c5c58] transition-colors hover:bg-[#f4f4f2] hover:text-[#141414]"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 px-6 py-5">
          {/* API Key */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="gemini-api-key" className="text-[12px] font-medium text-[#141414]">
                Gemini API Key
              </label>
              {hasServerApiKey && !draft.apiKey.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <Check className="h-3 w-3" /> Using .env.local key
                </span>
              ) : null}
            </div>
            <div className="relative mt-1.5">
              <input
                id="gemini-api-key"
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder={
                  hasServerApiKey
                    ? 'Optional override (already configured in .env.local)'
                    : 'AIza...'
                }
                autoComplete="off"
                className="w-full rounded-lg border border-[#e6e6e3] bg-[#fafaf9] py-2 pr-10 pl-3 text-[13px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#8a8a84] hover:text-[#141414]"
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#8a8a84]">
              Stored locally in your browser&apos;s storage. You can also set{' '}
              <code className="rounded bg-[#f4f4f2] px-1 py-0.5 text-[10.5px] text-[#5c5c58]">
                GEMINI_API_KEY
              </code>{' '}
              in <code className="rounded bg-[#f4f4f2] px-1 py-0.5 text-[10.5px] text-[#5c5c58]">.env.local</code>.
            </p>
          </div>

          {/* Model Selection */}
          <div>
            <label className="text-[12px] font-medium text-[#141414]">Nano Banana Model</label>
            <div className="mt-1.5 space-y-1.5">
              {NANO_BANANA_MODELS.map((opt) => {
                const selected = !draft.useCustomModel && draft.model === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                      selected
                        ? 'border-[#141414] bg-[#fafaf9]'
                        : 'border-[#e6e6e3] bg-white hover:border-[#d4d4d0]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="nano-banana-model"
                      checked={selected}
                      onChange={() =>
                        setDraft({ ...draft, model: opt.id, useCustomModel: false })
                      }
                      className="mt-0.5 accent-[#141414]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[#141414]">{opt.label}</span>
                        <span className="truncate font-mono text-[11px] text-[#8a8a84]">
                          {opt.id}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-[#5c5c58]">{opt.description}</p>
                    </div>
                  </label>
                );
              })}

              {/* Custom model override */}
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                  draft.useCustomModel
                    ? 'border-[#141414] bg-[#fafaf9]'
                    : 'border-[#e6e6e3] bg-white hover:border-[#d4d4d0]'
                }`}
              >
                <input
                  type="radio"
                  name="nano-banana-model"
                  checked={draft.useCustomModel}
                  onChange={() => setDraft({ ...draft, useCustomModel: true })}
                  className="mt-1 accent-[#141414]"
                />
                <div className="min-w-0 flex-1">
                  <span className="text-[13px] font-medium text-[#141414]">Custom Model ID</span>
                  <input
                    type="text"
                    value={draft.customModel}
                    onFocus={() => setDraft({ ...draft, useCustomModel: true })}
                    onChange={(e) =>
                      setDraft({ ...draft, useCustomModel: true, customModel: e.target.value })
                    }
                    placeholder="e.g. gemini-3.1-flash-image-preview"
                    className="mt-1.5 w-full rounded-md border border-[#e6e6e3] bg-white px-2.5 py-1.5 font-mono text-[12px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:outline-none"
                  />
                </div>
              </label>
            </div>
          </div>

          {/* Defaults */}
          <div className="grid grid-cols-2 gap-4 border-t border-[#e6e6e3] pt-4">
            <div>
              <label className="text-[12px] font-medium text-[#141414]">Default Resolution</label>
              <select
                value={draft.defaultSize}
                onChange={(e) => setDraft({ ...draft, defaultSize: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3 py-2 text-[13px] text-[#141414] tabular-nums focus:border-[#141414] focus:bg-white focus:outline-none"
              >
                {SIZE_PRESETS.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz} × {sz} px{sz === 1000 ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[12px] font-medium text-[#141414]">
                Physical Scale Unit
              </label>
              <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-[#e6e6e3] bg-[#fafaf9] p-0.5">
                {(['in', 'cm', 'mm'] as MeasurementUnit[]).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setDraft({ ...draft, preferredUnit: unit })}
                    className={`rounded-md py-1.5 text-[12.5px] font-medium transition-colors ${
                      draft.preferredUnit === unit
                        ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    {unit}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#e6e6e3] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#e6e6e3] bg-white px-4 py-2 text-[13px] font-medium text-[#5c5c58] transition-colors hover:bg-[#fafaf9] hover:text-[#141414]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#141414] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
