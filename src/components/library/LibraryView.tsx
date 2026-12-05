import { useMemo, useRef, useState } from 'react';
import { HardDrive, PlusSquare, Upload } from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { formatBytes } from '../../lib/hash';
import type { MaterialSummary, StorageStats } from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';
import {
  DEFAULT_LIBRARY_FILTERS,
  LibraryFilterBar,
  type LibraryFilters,
} from './LibraryFilterBar';
import { MaterialCard } from './MaterialCard';

interface LibraryViewProps {
  items: MaterialSummary[];
  stats: StorageStats | null;
  preferredUnit: MeasurementUnit;
  onSelectMaterial: (materialId: string) => void;
  onDuplicateMaterial: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDeleteMaterial: (materialId: string) => void;
  onImportSwatch: (file: File) => void;
  onGoToCreate: () => void;
  onOpenSourceInCreate?: (sourceImageId: string) => void;
}

function matchesSearch(item: MaterialSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const { material, activeVersion } = item;
  const m = material.metadata;
  const haystack = [
    material.name,
    m.category,
    m.subMaterial,
    m.primaryColor,
    m.colorFamily,
    m.finish,
    m.pattern,
    m.description,
    activeVersion.note,
    ...m.tags,
  ]
    .join(' ')
    .toLowerCase();

  return q.split(/\s+/).every((token) => haystack.includes(token));
}

export function LibraryView({
  items,
  stats,
  preferredUnit,
  onSelectMaterial,
  onDuplicateMaterial,
  onToggleFavorite,
  onDeleteMaterial,
  onImportSwatch,
  onGoToCreate,
  onOpenSourceInCreate,
}: LibraryViewProps) {
  const [filters, setFilters] = useState<LibraryFilters>(DEFAULT_LIBRARY_FILTERS);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const subset = items.filter((item) => {
      if (filters.category !== 'ALL' && item.material.metadata.category !== filters.category) {
        return false;
      }
      if (
        filters.colorFamily !== 'ALL' &&
        item.material.metadata.colorFamily !== filters.colorFamily
      ) {
        return false;
      }
      if (filters.seamlessOnly && !item.activeVersion.generationParams.seamless) {
        return false;
      }
      if (filters.favoritesOnly && !item.material.favorite) {
        return false;
      }
      return matchesSearch(item, filters.query);
    });

    return [...subset].sort((a, b) => {
      switch (filters.sortBy) {
        case 'created':
          return b.material.createdAt - a.material.createdAt;
        case 'name':
          return a.material.name.localeCompare(b.material.name);
        case 'category':
          return (
            a.material.metadata.category.localeCompare(b.material.metadata.category) ||
            a.material.name.localeCompare(b.material.name)
          );
        case 'updated':
        default:
          return b.material.updatedAt - a.material.updatedAt;
      }
    });
  }, [items, filters]);

  const groupedBySource = useMemo(() => {
    if (!filters.groupBySource) return null;
    const groups = new Map<
      string,
      { key: string; label: string; sourceImage: MaterialSummary['sourceImage']; items: MaterialSummary[] }
    >();
    for (const item of filtered) {
      const key = item.sourceImage?.id ?? '__unattached__';
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(key, {
          key,
          label: item.sourceImage ? item.sourceImage.label : 'Standalone Materials',
          sourceImage: item.sourceImage,
          items: [item],
        });
      }
    }
    return Array.from(groups.values());
  }, [filtered, filters.groupBySource]);

  const pendingDeleteItem = pendingDeleteId
    ? items.find((i) => i.material.id === pendingDeleteId) ?? null
    : null;

  if (items.length === 0) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#e6e6e3] bg-[#fafaf9] p-12 text-center">
        <p className="text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
          Material Library
        </p>
        <h2 className="mt-2 text-[20px] font-medium tracking-[-0.015em] text-[#141414]">
          No cached textures yet
        </h2>
        <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-[#5c5c58]">
          Every diffuse map you generate is automatically semantically tagged and cached right in
          your browser with its original reference photo attached.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onGoToCreate}
            className="inline-flex items-center gap-2 rounded-lg bg-[#141414] px-4 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
          >
            <PlusSquare className="h-4 w-4" strokeWidth={1.6} />
            Sample Your First Surface
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#e6e6e3] bg-white px-4 py-2.5 text-[13px] font-medium text-[#141414] transition-colors hover:border-[#141414]"
          >
            <Upload className="h-4 w-4 text-[#5c5c58]" strokeWidth={1.6} />
            Import Swatch
          </button>
        </div>
        <input
          ref={importInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportSwatch(f);
            e.target.value = '';
          }}
        />
      </section>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-5">
      {/* Top Library Header & Storage Efficiency Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
            Cached Material Library
          </p>
          <h1 className="mt-0.5 text-[20px] font-medium tracking-[-0.02em] text-[#141414]">
            {filtered.length === items.length
              ? `${items.length} ${items.length === 1 ? 'Material' : 'Materials'}`
              : `${filtered.length} of ${items.length} Materials`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {stats && (
            <div className="inline-flex items-center gap-2 rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-3 py-1.5 text-[11.5px] text-[#5c5c58] tabular-nums">
              <HardDrive className="h-3.5 w-3.5 text-[#8a8a84]" strokeWidth={1.6} />
              <span>
                {stats.uniqueSourceImageCount} source{' '}
                {stats.uniqueSourceImageCount === 1 ? 'photo' : 'photos'} · {stats.versionCount}{' '}
                {stats.versionCount === 1 ? 'version' : 'versions'} ·{' '}
                <strong className="font-medium text-[#141414]">
                  {formatBytes(stats.totalBytesStored)}
                </strong>{' '}
                cached
              </span>
              {stats.deduplicatedBytesSaved > 0 && (
                <span className="rounded-full bg-white px-2 py-0.25 text-[10.5px] font-medium text-emerald-700 ring-1 ring-[#e6e6e3]">
                  {formatBytes(stats.deduplicatedBytesSaved)} deduplicated
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9]"
          >
            <Upload className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            Import Swatch
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportSwatch(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Filter Bar */}
      <LibraryFilterBar filters={filters} onChange={setFilters} allItems={items} />

      {/* Filtered Results */}
      {filtered.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[#e6e6e3] bg-[#fafaf9] py-16 text-center">
          <p className="text-[14px] font-medium text-[#141414]">No matching materials</p>
          <p className="mt-1 text-[12.5px] text-[#5c5c58]">
            Try broadening your semantic search or clearing active filters.
          </p>
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_LIBRARY_FILTERS)}
            className="mt-4 rounded-lg border border-[#141414] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[#141414] hover:bg-[#141414] hover:text-white"
          >
            Clear All Filters
          </button>
        </div>
      ) : groupedBySource ? (
        <div className="space-y-6">
          {groupedBySource.map((group) => {
            const srcThumb = group.sourceImage
              ? getOrCreateBlobUrl(
                  `src-thumb-${group.sourceImage.id}`,
                  group.sourceImage.thumbnailBlob
                )
              : null;
            return (
              <section key={group.key} className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#e6e6e3] pb-2">
                  <div className="flex items-center gap-3">
                    {srcThumb && (
                      <img
                        src={srcThumb}
                        alt={group.label}
                        className="h-9 w-12 rounded-md border border-[#e6e6e3] object-cover"
                      />
                    )}
                    <div>
                      <h2 className="text-[13.5px] font-medium text-[#141414]">{group.label}</h2>
                      <p className="text-[11px] text-[#8a8a84] tabular-nums">
                        {group.items.length}{' '}
                        {group.items.length === 1 ? 'material' : 'materials'} sharing 1 cached
                        source photo
                      </p>
                    </div>
                  </div>
                  {group.sourceImage && onOpenSourceInCreate && (
                    <button
                      type="button"
                      onClick={() => onOpenSourceInCreate(group.sourceImage!.id)}
                      className="rounded-md border border-[#e6e6e3] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]"
                    >
                      Sample Another Surface
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {group.items.map((item) => (
                    <MaterialCard
                      key={item.material.id}
                      summary={item}
                      preferredUnit={preferredUnit}
                      onSelect={onSelectMaterial}
                      onDuplicate={onDuplicateMaterial}
                      onToggleFavorite={onToggleFavorite}
                      onDelete={setPendingDeleteId}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.map((item) => (
            <MaterialCard
              key={item.material.id}
              summary={item}
              preferredUnit={preferredUnit}
              onSelect={onSelectMaterial}
              onDuplicate={onDuplicateMaterial}
              onToggleFavorite={onToggleFavorite}
              onDelete={setPendingDeleteId}
            />
          ))}
        </div>
      )}

      {/* Minimal Delete Confirmation Modal */}
      {pendingDeleteItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
          onClick={() => setPendingDeleteId(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-xl border border-[#e6e6e3] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-medium text-[#141414]">
              Delete &ldquo;{pendingDeleteItem.material.name}&rdquo;?
            </h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#5c5c58]">
              This removes the material and its {pendingDeleteItem.versionCount}{' '}
              {pendingDeleteItem.versionCount === 1 ? 'version' : 'versions'} from browser cache.
              Any shared reference photo or duplicated textures remain safely preserved.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteId(null)}
                className="rounded-lg border border-[#e6e6e3] px-3.5 py-1.5 text-[12.5px] font-medium text-[#5c5c58] hover:text-[#141414]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteMaterial(pendingDeleteItem.material.id);
                  setPendingDeleteId(null);
                }}
                className="rounded-lg bg-red-600 px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-red-700"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
