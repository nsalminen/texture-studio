import { useEffect, useState } from 'react';
import {
  Copy,
  Crosshair,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { getImageBlob } from '../../lib/db';
import { adjustmentsToPreviewCssFilter } from '../../lib/imageAdjustments';
import type {
  ImageBlobRecord,
  MaterialRecord,
  MaterialVersionRecord,
  SourceImageRecord,
  VersionKind,
} from '../../types/material';

interface VersionsSourcePanelProps {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  versions: MaterialVersionRecord[];
  sourceImage: SourceImageRecord | null;
  hasApiKey: boolean;
  isIterating: boolean;
  iterationStatus: string;
  iterationError: string | null;
  onSelectVersion: (versionId: string) => void;
  onDuplicateFromVersion: (versionId: string) => void;
  onDeleteVersion: (versionId: string) => void;
  onIterate: (opts: { mode: 'redo' | 'refine'; supplementalRequest: string }) => void;
  onContinueInSurfacePicker: () => void;
}

const KIND_LABELS: Record<VersionKind, string> = {
  initial: 'Initial',
  redo: 'Redo',
  refine: 'Refined',
  adjust: 'Toned',
  duplicate: 'Duplicated',
};

function formatTimestamp(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function VersionsSourcePanel({
  material,
  activeVersion,
  versions,
  sourceImage,
  hasApiKey,
  isIterating,
  iterationStatus,
  iterationError,
  onSelectVersion,
  onDuplicateFromVersion,
  onDeleteVersion,
  onIterate,
  onContinueInSurfacePicker,
}: VersionsSourcePanelProps) {
  const [supplemental, setSupplemental] = useState('');
  const [blobMap, setBlobMap] = useState<Map<string, ImageBlobRecord>>(new Map());

  useEffect(() => {
    const uniqueIds = Array.from(new Set(versions.map((v) => v.baseBlobId)));
    let cancelled = false;
    void Promise.all(uniqueIds.map((id) => getImageBlob(id))).then((records) => {
      if (cancelled) return;
      const next = new Map<string, ImageBlobRecord>();
      for (const r of records) {
        if (r) next.set(r.id, r);
      }
      setBlobMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [versions]);

  const sourceThumbUrl = sourceImage
    ? getOrCreateBlobUrl(`src-thumb-${sourceImage.id}`, sourceImage.thumbnailBlob)
    : null;

  const handleSubmitRefine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplemental.trim() || isIterating) return;
    onIterate({ mode: 'refine', supplementalRequest: supplemental.trim() });
    setSupplemental('');
  };

  return (
    <div className="space-y-5">
      {/* Attached Original Reference Photo */}
      <div className="rounded-xl border border-[#e6e6e3] bg-[#fafaf9] p-3.5">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            Attached Reference Photo
          </p>
          {sourceImage && (
            <span className="text-[10.5px] text-[#8a8a84] tabular-nums">
              {sourceImage.width}×{sourceImage.height}
            </span>
          )}
        </div>

        {sourceImage && sourceThumbUrl ? (
          <div className="mt-2.5 space-y-2.5">
            <div className="relative overflow-hidden rounded-lg border border-[#e6e6e3] bg-white">
              <img
                src={sourceThumbUrl}
                alt={sourceImage.label}
                className="max-h-40 w-full object-cover"
              />
              {material.samplePoint && (
                <div
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${material.samplePoint.x * 100}%`,
                    top: `${material.samplePoint.y * 100}%`,
                  }}
                >
                  <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full border-[1.5px] border-white bg-white/15 shadow-[0_1px_4px_rgba(0,0,0,0.35),0_0_0_1px_rgba(20,20,20,0.45)]">
                    <span
                      className="h-1.5 w-1.5 rounded-full border border-white"
                      style={{
                        backgroundColor: material.samplePoint.sampledHex ?? '#141414',
                      }}
                    />
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[12px] font-medium text-[#141414]">{sourceImage.label}</p>
              <button
                type="button"
                onClick={onContinueInSurfacePicker}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#e6e6e3] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#141414] transition-colors hover:border-[#141414]"
              >
                <Crosshair className="h-3 w-3" strokeWidth={1.6} />
                Open in Picker
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[12px] text-[#8a8a84]">No source photo attached.</p>
        )}
      </div>

      {/* Continue / Iterate Right from Inspector */}
      <div className="space-y-2.5 rounded-xl border border-[#e6e6e3] bg-white p-3.5">
        <p className="text-[11px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
          Iterate with Nano Banana
        </p>

        <form onSubmit={handleSubmitRefine} className="space-y-2">
          <input
            type="text"
            value={supplemental}
            onChange={(e) => setSupplemental(e.target.value)}
            placeholder="Supplemental request (e.g. softer veining)…"
            disabled={isIterating}
            className="w-full rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3 py-1.5 text-[12.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="submit"
              disabled={!hasApiKey || isIterating || !supplemental.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#e6e6e3] disabled:text-[#8a8a84]"
            >
              <Wand2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              Refine v{activeVersion.versionNumber}
            </button>
            <button
              type="button"
              disabled={!hasApiKey || isIterating || !sourceImage}
              onClick={() => onIterate({ mode: 'redo', supplementalRequest: '' })}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[12px] font-medium text-[#141414] hover:border-[#141414] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
              Redo from Source
            </button>
          </div>
        </form>

        {isIterating && (
          <div className="flex items-center gap-2 text-[12px] text-[#5c5c58]">
            <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#d4d4d0] border-t-[#141414]" />
            <span>{iterationStatus || 'Generating next version…'}</span>
          </div>
        )}

        {iterationError && (
          <p className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11.5px] text-red-700">
            {iterationError}
          </p>
        )}
      </div>

      {/* Version History Timeline */}
      <div>
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            Version History ({versions.length})
          </p>
          <span className="text-[11px] text-[#8a8a84]">Click to switch</span>
        </div>

        <div className="mt-2.5 space-y-2">
          {versions.map((ver) => {
            const isActive = ver.id === activeVersion.id;
            const blobRec = blobMap.get(ver.baseBlobId);
            const thumbUrl = blobRec
              ? getOrCreateBlobUrl(`blob-thumb-${blobRec.id}`, blobRec.thumbnailBlob)
              : null;

            return (
              <div
                key={ver.id}
                onClick={() => {
                  if (!isActive) onSelectVersion(ver.id);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isActive) {
                    e.preventDefault();
                    onSelectVersion(ver.id);
                  }
                }}
                className={`group flex items-start gap-3 rounded-xl border p-2.5 transition-colors ${
                  isActive
                    ? 'border-[#141414] bg-[#fafaf9]'
                    : 'cursor-pointer border-[#e6e6e3] bg-white hover:border-[#8a8a84]'
                }`}
              >
                <div className="h-11 w-11 shrink-0 overflow-hidden rounded-md border border-[#e6e6e3] bg-[#f4f4f2]">
                  {thumbUrl && (
                    <img
                      src={thumbUrl}
                      alt={`Version ${ver.versionNumber}`}
                      style={{ filter: adjustmentsToPreviewCssFilter(ver.adjustments) }}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.25 text-[10.5px] font-medium tabular-nums ${
                        isActive ? 'bg-[#141414] text-white' : 'bg-[#efefec] text-[#141414]'
                      }`}
                    >
                      v{ver.versionNumber}
                    </span>
                    <span className="text-[11.5px] font-medium text-[#141414]">
                      {KIND_LABELS[ver.kind]}
                    </span>
                    <span className="ml-auto text-[10.5px] text-[#8a8a84]">
                      {formatTimestamp(ver.createdAt)}
                    </span>
                  </div>

                  {ver.note && (
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-[#5c5c58]">
                      {ver.note}
                    </p>
                  )}

                  <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[#8a8a84] tabular-nums">
                    <span>
                      {ver.generationParams.width}×{ver.generationParams.height}
                      {ver.generationParams.seamless ? ' · Seamless' : ''}
                    </span>

                    <div
                      className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onDuplicateFromVersion(ver.id)}
                        title={`Branch v${ver.versionNumber} into a separate library material (0 KB extra)`}
                        className="rounded p-1 text-[#8a8a84] hover:bg-[#efefec] hover:text-[#141414]"
                      >
                        <Copy className="h-3 w-3" strokeWidth={1.6} />
                      </button>
                      {versions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteVersion(ver.id)}
                          title={`Delete v${ver.versionNumber}`}
                          className="rounded p-1 text-[#8a8a84] hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3 w-3" strokeWidth={1.6} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
