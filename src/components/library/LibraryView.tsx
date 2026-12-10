import { useMemo, useRef, useState } from 'react';
import { Download, FolderUp, PlusSquare, Upload } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import type { Messages } from '../../i18n/types';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import type { LibraryImportSummary } from '../../lib/db';
import type { MaterialSummary } from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';
import {
  DEFAULT_LIBRARY_FILTERS,
  LibraryFilterBar,
  type LibraryFilters,
} from './LibraryFilterBar';
import { MaterialCard } from './MaterialCard';

interface LibraryViewProps {
  items: MaterialSummary[];
  preferredUnit: MeasurementUnit;
  onSelectMaterial: (materialId: string) => void;
  onDuplicateMaterial: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDeleteMaterial: (materialId: string) => void;
  onImportSwatch: (file: File) => void;
  onExportAll: () => Promise<{ filename: string; materialCount: number }>;
  onImportAll: (file: File) => Promise<LibraryImportSummary>;
  onGoToCreate: () => void;
  onOpenSourceInCreate?: (sourceImageId: string) => void;
}

function matchesSearch(item: MaterialSummary, query: string, t: Messages): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const { material, activeVersion } = item;
  const m = material.metadata;
  const haystack = [
    material.name,
    m.category,
    t.enums.categories[m.category],
    m.subMaterial,
    m.primaryColor,
    m.colorFamily,
    t.enums.colorFamilies[m.colorFamily],
    m.finish,
    t.enums.finishes[m.finish],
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
  preferredUnit,
  onSelectMaterial,
  onDuplicateMaterial,
  onToggleFavorite,
  onDeleteMaterial,
  onImportSwatch,
  onExportAll,
  onImportAll,
  onGoToCreate,
  onOpenSourceInCreate,
}: LibraryViewProps) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<LibraryFilters>(DEFAULT_LIBRARY_FILTERS);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [isExportingAll, setIsExportingAll] = useState(false);
  const [isImportingAll, setIsImportingAll] = useState(false);
  const [archiveNotice, setArchiveNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importAllInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = (kind: 'success' | 'error', text: string) => {
    setArchiveNotice({ kind, text });
    window.setTimeout(() => {
      setArchiveNotice((cur) => (cur?.text === text ? null : cur));
    }, 3500);
  };

  const handleExportAllClick = async () => {
    if (isExportingAll || items.length === 0) return;
    setIsExportingAll(true);
    try {
      const res = await onExportAll();
      showNotice('success', t.library.exportedAllNotice(res.materialCount));
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExportingAll(false);
    }
  };

  const handleImportAllFile = async (file: File) => {
    if (isImportingAll) return;
    setIsImportingAll(true);
    try {
      const summary = await onImportAll(file);
      showNotice(
        'success',
        t.library.importedAllNotice(summary.importedMaterials, summary.skippedMaterials)
      );
    } catch {
      showNotice('error', t.library.importAllError);
    } finally {
      setIsImportingAll(false);
    }
  };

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
      return matchesSearch(item, filters.query, t);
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
  }, [items, filters, t]);

  const groupedBySource = useMemo(() => {
    if (!filters.groupBySource) return null;
    const groups = new Map<
      string,
      {
        key: string;
        label: string;
        sourceImage: MaterialSummary['sourceImage'];
        items: MaterialSummary[];
      }
    >();
    for (const item of filtered) {
      const key = item.sourceImage?.id ?? '__unattached__';
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(key, {
          key,
          label: item.sourceImage ? item.sourceImage.label : t.library.standaloneGroup,
          sourceImage: item.sourceImage,
          items: [item],
        });
      }
    }
    return Array.from(groups.values());
  }, [filtered, filters.groupBySource, t.library.standaloneGroup]);

  const pendingDeleteItem = pendingDeleteId
    ? items.find((i) => i.material.id === pendingDeleteId) ?? null
    : null;

  if (items.length === 0) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#eaeae7] bg-[#fafaf9] p-10 text-center">
        <p className="text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
          {t.library.eyebrow}
        </p>
        <h2 className="mt-1.5 text-[19px] font-medium tracking-[-0.015em] text-[#141414]">
          {t.library.emptyTitle}
        </h2>
        <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#5c5c58]">
          {t.library.emptyBody}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onGoToCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
          >
            <PlusSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.library.sampleFirst}
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-3.5 py-2 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#141414]"
          >
            <Upload className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            {t.library.importSwatch}
          </button>
          <button
            type="button"
            disabled={isImportingAll}
            onClick={() => importAllInputRef.current?.click()}
            title={t.library.importAllTooltip}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-3.5 py-2 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:opacity-50"
          >
            <FolderUp className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            {isImportingAll ? t.library.importingAll : t.library.importAll}
          </button>
        </div>
        {archiveNotice && (
          <p
            role="status"
            className={`mt-4 rounded-full border px-3 py-1 text-[11.5px] font-medium ${
              archiveNotice.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {archiveNotice.text}
          </p>
        )}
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
        <input
          ref={importAllInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportAllFile(f);
            e.target.value = '';
          }}
        />
      </section>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top Library Header & Storage Efficiency Bar */}
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div>
          <p className="text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
            {t.library.eyebrow}
          </p>
          <h1 className="mt-0.5 text-[18px] font-medium tracking-[-0.02em] text-[#141414]">
            {filtered.length === items.length
              ? t.library.materialCount(items.length)
              : t.library.filteredCount(filtered.length, items.length)}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {archiveNotice && (
            <span
              role="status"
              className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
                archiveNotice.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {archiveNotice.text}
            </span>
          )}
          <button
            type="button"
            disabled={isImportingAll}
            onClick={() => importAllInputRef.current?.click()}
            title={t.library.importAllTooltip}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414] disabled:opacity-50"
          >
            <FolderUp className="h-3.5 w-3.5" strokeWidth={1.6} />
            {isImportingAll ? t.library.importingAll : t.library.importAll}
          </button>
          <button
            type="button"
            disabled={isExportingAll}
            onClick={() => void handleExportAllClick()}
            title={t.library.exportAllTooltip}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
            {isExportingAll ? t.library.exportingAll : t.library.exportAll}
          </button>
          <span className="hidden h-4 w-[1px] bg-[#eaeae7] sm:inline-block" />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9]"
          >
            <Upload className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            {t.library.importSwatch}
          </button>
          <button
            type="button"
            onClick={onGoToCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
          >
            <PlusSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.library.newMaterial}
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
          <input
            ref={importAllInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportAllFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Filter Bar */}
      <LibraryFilterBar filters={filters} onChange={setFilters} allItems={items} />

      {/* Filtered Results */}
      {filtered.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-[#eaeae7] bg-[#fafaf9] py-14 text-center">
          <p className="text-[13.5px] font-medium text-[#141414]">{t.library.noMatchesTitle}</p>
          <p className="mt-1 text-[12px] text-[#5c5c58]">{t.library.noMatchesBody}</p>
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_LIBRARY_FILTERS)}
            className="mt-3.5 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-[12px] font-medium text-[#141414] hover:bg-[#141414] hover:text-white"
          >
            {t.library.clearAllFilters}
          </button>
        </div>
      ) : groupedBySource ? (
        <div className="space-y-5">
          {groupedBySource.map((group) => {
            const srcThumb = group.sourceImage
              ? getOrCreateBlobUrl(
                  `src-thumb-${group.sourceImage.id}`,
                  group.sourceImage.thumbnailBlob
                )
              : null;
            return (
              <section key={group.key} className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-[#eaeae7] pb-2">
                  <div className="flex items-center gap-2.5">
                    {srcThumb && (
                      <img
                        src={srcThumb}
                        alt={group.label}
                        className="h-8 w-11 rounded-md border border-[#eaeae7] object-cover"
                      />
                    )}
                    <div>
                      <h2 className="text-[13px] font-medium text-[#141414]">{group.label}</h2>
                      <p className="text-[10.5px] text-[#8a8a84] tabular-nums">
                        {t.library.sharingSourceCount(group.items.length)}
                      </p>
                    </div>
                  </div>
                  {group.sourceImage && onOpenSourceInCreate && (
                    <button
                      type="button"
                      onClick={() => onOpenSourceInCreate(group.sourceImage!.id)}
                      className="rounded-md border border-[#eaeae7] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]"
                    >
                      {t.library.sampleAnotherSurface}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
            className="w-full max-w-sm rounded-xl border border-[#eaeae7] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14.5px] font-medium text-[#141414]">
              {t.library.deleteModalTitle(pendingDeleteItem.material.name)}
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-[#5c5c58]">
              {t.library.deleteModalBody(pendingDeleteItem.versionCount)}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteId(null)}
                className="rounded-lg border border-[#eaeae7] px-3 py-1.5 text-[12px] font-medium text-[#5c5c58] hover:text-[#141414]"
              >
                {t.library.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteMaterial(pendingDeleteItem.material.id);
                  setPendingDeleteId(null);
                }}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-red-700"
              >
                {t.library.delete}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
