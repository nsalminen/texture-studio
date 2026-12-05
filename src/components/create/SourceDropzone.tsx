import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload } from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { formatBytes } from '../../lib/hash';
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

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      const pasted = extractImageFileFromClipboard(e);
      if (pasted) {
        e.preventDefault();
        void handleFile(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void handleFile(dropped);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center py-6">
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
        aria-label="Upload reference photo"
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-16 text-center transition-all ${
          isDragging
            ? 'border-[#141414] bg-[#f4f4f2]'
            : 'border-[#d4d4d0] bg-[#fafaf9] hover:border-[#8a8a84] hover:bg-[#f6f6f4]'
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

        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#e6e6e3] bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-transform group-hover:-translate-y-0.5">
          {isLoading ? (
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
          ) : (
            <Upload className="h-5 w-5" strokeWidth={1.6} />
          )}
        </div>

        <p className="mt-5 text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
          Reference Photo Input
        </p>
        <h1 className="mt-1.5 text-[21px] font-medium tracking-[-0.02em] text-[#141414]">
          Drop an interior photo, material board, or finish sample
        </h1>
        <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-[#5c5c58]">
          Click any surface in your photo to extract a flat-lit, render-ready diffuse texture for
          SketchUp, V-Ray, and Enscape.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-lg bg-[#141414] px-4 py-2 text-[13px] font-medium text-white transition-colors group-hover:bg-[#2a2a28]">
            <ImagePlus className="h-4 w-4" strokeWidth={1.6} />
            Choose Image
          </span>
          <span className="rounded-lg border border-[#e6e6e3] bg-white px-3 py-2 text-[12px] text-[#5c5c58]">
            or press <kbd className="font-mono text-[11px] font-medium text-[#141414]">⌘V</kbd> to
            paste
          </span>
        </div>

        <p className="mt-5 text-[11.5px] text-[#8a8a84]">
          JPG, PNG, WebP, or AVIF · Cached locally &amp; deduplicated automatically
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-[13px] text-red-700"
        >
          {error}
        </div>
      )}

      {/* Cached Recent Reference Photos */}
      {recentSources.length > 0 && (
        <div className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[12px] font-medium tracking-[0.06em] text-[#5c5c58] uppercase">
              Cached Reference Photos
            </h2>
            <span className="text-[11.5px] text-[#8a8a84]">
              Click a photo to sample additional surfaces without duplicating storage
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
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
                  className="group relative overflow-hidden rounded-xl border border-[#e6e6e3] bg-white text-left transition-all hover:border-[#141414]"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden bg-[#f4f4f2]">
                    <img
                      src={thumbUrl}
                      alt={src.label}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="px-3 py-2">
                    <p className="truncate text-[12.5px] font-medium text-[#141414]">{src.label}</p>
                    <p className="mt-0.5 text-[11px] text-[#8a8a84] tabular-nums">
                      {src.width}×{src.height} · {formatBytes(src.byteSize)}
                    </p>
                  </div>
                  {count > 0 ? (
                    <span className="absolute top-2 left-2 rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] font-medium text-[#141414] shadow-sm backdrop-blur-xs tabular-nums">
                      {count} {count === 1 ? 'material' : 'materials'}
                    </span>
                  ) : (
                    onDeleteUnusedSource && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteUnusedSource(src.id);
                        }}
                        title="Remove unused reference photo"
                        className="absolute top-2 right-2 rounded-md bg-white/90 p-1 text-[#5c5c58] opacity-0 shadow-sm transition-opacity group-hover:opacity-100 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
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
