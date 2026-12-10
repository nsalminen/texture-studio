import { useEffect, useRef, useState } from 'react';
import { Check, Download, Eye, EyeOff, FolderUp, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { LibraryImportSummary } from '../lib/db';
import {
  NANO_BANANA_MODELS,
  RESOLUTION_TIERS,
  getActiveModelId,
  supportsThinkingConfig,
  type Locale,
  type MeasurementUnit,
  type StudioSettings,
  type StudioThinkingLevel,
} from '../types/settings';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  hasBackupData: boolean;
  onSave: (next: StudioSettings) => void;
  onExportBackup: () => Promise<{ filename: string; materialCount: number }>;
  onImportBackup: (file: File) => Promise<LibraryImportSummary>;
}

export function SettingsDialog({
  open,
  onClose,
  settings,
  hasServerApiKey,
  hasBackupData,
  onSave,
  onExportBackup,
  onImportBackup,
}: SettingsDialogProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setShowKey(false);
      setBackupNotice(null);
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

  const handleExportBackup = async () => {
    if (isExportingBackup || !hasBackupData) return;
    setIsExportingBackup(true);
    setBackupNotice(null);
    try {
      const res = await onExportBackup();
      setBackupNotice({ kind: 'success', text: t.settings.exportedBackupNotice(res.materialCount) });
    } catch (err) {
      setBackupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Export failed.',
      });
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleImportBackup = async (file: File) => {
    if (isImportingBackup) return;
    setIsImportingBackup(true);
    setBackupNotice(null);
    try {
      const res = await onImportBackup(file);
      setBackupNotice({
        kind: 'success',
        text: t.settings.importedBackupNotice(res.importedMaterials, res.skippedMaterials),
      });
    } catch {
      setBackupNotice({ kind: 'error', text: t.settings.importBackupError });
    } finally {
      setIsImportingBackup(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-3 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[min(88vh,620px)] w-full max-w-[540px] flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white shadow-xl"
      >
        {/* Fixed Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#eaeae7] px-5 py-3.5">
          <div>
            <h2 id="settings-dialog-title" className="text-[14.5px] font-medium text-[#141414]">
              {t.settings.title}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-[#8a8a84]">{t.settings.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#5c5c58] transition-colors hover:bg-[#f4f4f2] hover:text-[#141414]"
            aria-label={t.settings.cancel}
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Scrollable Compact Body (fits comfortably on 13" laptops) */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* API Key */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="gemini-api-key" className="text-[12px] font-medium text-[#141414]">
                {t.settings.apiKeyLabel}
              </label>
              {hasServerApiKey && !draft.apiKey.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                  <Check className="h-3 w-3" /> {t.settings.usingEnvKey}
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
                    ? t.settings.apiKeyPlaceholderOverride
                    : t.settings.apiKeyPlaceholderDefault
                }
                autoComplete="off"
                className="w-full rounded-lg border border-[#e6e6e3] bg-[#fafaf9] py-1.5 pr-9 pl-3 text-[12.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[#8a8a84] hover:text-[#141414]"
                aria-label={showKey ? t.settings.hideKey : t.settings.showKey}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#8a8a84]">{t.settings.apiKeyHelpPrivate}</p>
          </div>

          {/* Compact 2×2 Nano Banana Model Grid + Inline Custom Option */}
          <div>
            <label className="text-[12px] font-medium text-[#141414]">
              {t.settings.modelLabel}
            </label>
            <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {NANO_BANANA_MODELS.map((opt) => {
                const selected = !draft.useCustomModel && draft.model === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                      selected
                        ? 'border-[#141414] bg-[#fafaf9]'
                        : 'border-[#eaeae7] bg-white hover:border-[#d4d4d0]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="nano-banana-model"
                      checked={selected}
                      onChange={() =>
                        setDraft({ ...draft, model: opt.id, useCustomModel: false })
                      }
                      className="mt-0.5 shrink-0 accent-[#141414]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-[#141414]">
                        {opt.label}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5c5c58]">
                        {t.settings.modelDescriptions[opt.id] ?? opt.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Compact Custom Model Row */}
            <label
              className={`mt-1.5 flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-1.5 transition-colors ${
                draft.useCustomModel
                  ? 'border-[#141414] bg-[#fafaf9]'
                  : 'border-[#eaeae7] bg-white hover:border-[#d4d4d0]'
              }`}
            >
              <input
                type="radio"
                name="nano-banana-model"
                checked={draft.useCustomModel}
                onChange={() => setDraft({ ...draft, useCustomModel: true })}
                className="shrink-0 accent-[#141414]"
              />
              <span className="shrink-0 text-[12px] font-medium text-[#141414]">
                {t.settings.customModelLabel}
              </span>
              <input
                type="text"
                value={draft.customModel}
                onFocus={() => setDraft({ ...draft, useCustomModel: true })}
                onChange={(e) =>
                  setDraft({ ...draft, useCustomModel: true, customModel: e.target.value })
                }
                placeholder={t.settings.customModelPlaceholder}
                className="min-w-0 flex-1 rounded border border-[#e6e6e3] bg-white px-2 py-1 font-mono text-[11.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:outline-none"
              />
            </label>
          </div>

          {/* De-Lighting Reasoning Depth (Nano Banana 3 / 2.1) */}
          <div className="border-t border-[#eaeae7] pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.settings.thinkingLabel}
              </label>
              {!supportsThinkingConfig(getActiveModelId(draft)) && (
                <span className="text-[10.5px] text-[#8a8a84]">
                  {t.settings.thinkingUnsupportedNote}
                </span>
              )}
            </div>
            <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
              {(
                [
                  { id: 'minimal', label: t.settings.thinkingMinimal },
                  { id: 'medium', label: t.settings.thinkingMedium },
                  { id: 'high', label: t.settings.thinkingHigh },
                ] as Array<{ id: StudioThinkingLevel; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={!supportsThinkingConfig(getActiveModelId(draft))}
                  onClick={() => setDraft({ ...draft, thinkingLevel: item.id })}
                  className={`rounded-md py-1 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    draft.thinkingLevel === item.id
                      ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5c5c58] hover:text-[#141414]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[10.5px] text-[#8a8a84]">{t.settings.thinkingHint}</p>
          </div>

          {/* 3-Column Preferences Row: Language, Default Size, Physical Unit */}
          <div className="grid grid-cols-1 gap-3 border-t border-[#eaeae7] pt-3.5 sm:grid-cols-3">
            {/* Language */}
            <div>
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.settings.languageLabel}
              </label>
              <div className="mt-1.5 grid grid-cols-2 rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
                {(
                  [
                    { id: 'en', label: 'English' },
                    { id: 'ko', label: '한국어' },
                  ] as Array<{ id: Locale; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, language: item.id })}
                    className={`rounded-md py-1 text-[12px] font-medium transition-colors ${
                      draft.language === item.id
                        ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#5c5c58] hover:text-[#141414]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Default Size */}
            <div>
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.settings.defaultSizeLabel}
              </label>
              <select
                value={draft.defaultSize}
                onChange={(e) => setDraft({ ...draft, defaultSize: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 text-[12px] text-[#141414] tabular-nums focus:border-[#141414] focus:bg-white focus:outline-none"
              >
                {RESOLUTION_TIERS.map((tier) => (
                  <option key={tier.label} value={tier.px}>
                    {tier.label} ({tier.px}×{tier.px})
                    {tier.px === 1024 ? ` · ${t.settings.defaultSuffix}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Physical Unit */}
            <div>
              <label className="text-[11.5px] font-medium text-[#141414]">
                {t.settings.unitLabel}
              </label>
              <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5">
                {(['in', 'cm', 'mm'] as MeasurementUnit[]).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setDraft({ ...draft, preferredUnit: unit })}
                    className={`rounded-md py-1 text-[12px] font-medium transition-colors ${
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

          {/* Full Library Backup & Device Transfer */}
          <div className="border-t border-[#eaeae7] pt-3.5">
            <p className="text-[11.5px] font-medium text-[#141414]">{t.settings.migrationTitle}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#8a8a84]">
              {t.settings.migrationDesc}
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={!hasBackupData || isExportingBackup}
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
                {isExportingBackup ? t.settings.exportingBackup : t.settings.exportBackupBtn}
              </button>
              <button
                type="button"
                disabled={isImportingBackup}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderUp className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
                {isImportingBackup ? t.settings.importingBackup : t.settings.importBackupBtn}
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportBackup(f);
                  e.target.value = '';
                }}
              />
            </div>
            {backupNotice && (
              <p
                role="status"
                className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium ${
                  backupNotice.kind === 'error'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                {backupNotice.text}
              </p>
            )}
          </div>
        </div>

        {/* Fixed Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#eaeae7] bg-[#fafaf9]/60 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#e6e6e3] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[#5c5c58] transition-colors hover:bg-[#fafaf9] hover:text-[#141414]"
          >
            {t.settings.cancel}
          </button>
          <button
            type="submit"
            className="rounded-lg bg-[#141414] px-4 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
          >
            {t.settings.save}
          </button>
        </div>
      </form>
    </div>
  );
}
