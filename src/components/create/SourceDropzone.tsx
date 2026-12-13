import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { extractImageFileFromClipboard, ingestLocalImage } from '../../lib/sourceIngest';
import type { SourceImageRecord } from '../../types/material';

interface SourceDropzoneProps {
  recentSources: SourceImageRecord[];
  materialCountBySource: Map<string, number>;
  onSourceSelected: (source: SourceImageRecord, deduplicated: boolean) => void;
  onDeleteUnusedSource?: (sourceId: string) => void;
}

export function SourceDropzone({
  recentSources,
  materialCountBySource,
  onSourceSelected,
  onDeleteUnusedSource,
}: SourceDropzoneProps) {
  const { t, locale } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | Blob) => {
    setError(null);
    setIsLoading(true);
    try {
      const { record, deduplicated } = await ingestLocalImage(file);
      onSourceSelected(record, deduplicated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load image.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileRef = useRef(handleFile);
  handleFileRef.current = handleFile;

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      const pasted = extractImageFileFromClipboard(e);
      if (pasted) {
        e.preventDefault();
        void handleFileRef.current(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void handleFile(dropped);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center py-3 sm:py-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        aria-label={t.dropzone.ariaLabel}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition-all sm:py-12 ${
          isDragging
            ? 'border-[#141414] bg-[#f4f4f2]'
            : 'border-[#d8d8d4] bg-[#fafaf9] hover:border-[#8a8a84] hover:bg-[#f6f6f4]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />

        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#eaeae7] bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-transform group-hover:-translate-y-0.5">
          {isLoading ? (
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
          ) : (
            <Upload className="h-4 w-4" strokeWidth={1.6} />
          )}
        </div>

        <p className="mt-4 text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
          {t.dropzone.eyebrow}
        </p>
        <h1 className="mt-1 text-[19px] font-medium tracking-[-0.02em] text-[#141414]">
          {t.dropzone.headline}
        </h1>
        <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#5c5c58]">
          {t.dropzone.description}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors group-hover:bg-[#2a2a28]">
            <ImagePlus className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.dropzone.chooseImage}
          </span>
          <span className="rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] text-[#5c5c58]">
            {t.dropzone.orPastePrefix}{' '}
            <kbd className="font-mono text-[11px] font-medium text-[#141414]">⌘V</kbd>{' '}
            {t.dropzone.orPasteSuffix}
          </span>
        </div>

        <p className="mt-4 text-[11px] text-[#8a8a84]">{t.dropzone.footnote}</p>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-[12.5px] text-red-700"
        >
          {error}
        </div>
      )}

      {/* Cached Recent Reference Photos */}
      {recentSources.length > 0 && (
        <div className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-medium tracking-[0.06em] text-[#5c5c58] uppercase">
              {t.dropzone.recentTitle}
            </h2>
            <span className="text-[11px] text-[#8a8a84]">{t.dropzone.recentHint}</span>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {recentSources.map((src) => {
              const thumbUrl = getOrCreateBlobUrl(`src-thumb-${src.id}`, src.thumbnailBlob);
              const count = materialCountBySource.get(src.id) ?? 0;
              return (
                <div
                  key={src.id}
                  onClick={() => onSourceSelected(src, true)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSourceSelected(src, true);
                    }
                  }}
                  className="group relative overflow-hidden rounded-xl border border-[#eaeae7] bg-white text-left transition-all hover:border-[#141414]"
                >
                  <div className="aspect-[16/10] w-full overflow-hidden bg-[#f4f4f2]">
                    <img
                      src={thumbUrl}
                      alt={src.label}
                      draggable={false}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="px-2.5 py-2">
                    <p className="truncate text-[12px] font-medium text-[#141414]">{src.label}</p>
                    <p className="mt-0.5 text-[10.5px] text-[#8a8a84] tabular-nums">
                      {src.width} × {src.height} px
                    </p>
                  </div>
                  {count > 0 ? (
                    <span className="absolute top-1.5 left-1.5 rounded-full bg-white/92 px-2 py-0.5 text-[10px] font-medium text-[#141414] shadow-xs backdrop-blur-xs tabular-nums">
                      {locale === 'ko'
                        ? `${count}${t.dropzone.materialSingular}`
                        : `${count} ${
                            count === 1 ? t.dropzone.materialSingular : t.dropzone.materialPlural
                          }`}
                    </span>
                  ) : (
                    onDeleteUnusedSource && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteUnusedSource(src.id);
                        }}
                        title={t.dropzone.removeUnused}
                        className="absolute top-1.5 right-1.5 rounded-md bg-white/92 p-1 text-[#5c5c58] opacity-0 shadow-xs transition-opacity group-hover:opacity-100 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.6} />
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
