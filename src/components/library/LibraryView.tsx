import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  FolderSync,
  PlusSquare,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import type { Messages } from '../../i18n/types';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { PbrZipImportError } from '../../lib/pbrZipImport';
import type { LibrarySyncController } from '../../lib/sync/syncManager';
import { getPbrMapBlobIds, type MaterialSummary } from '../../types/material';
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
  sync: LibrarySyncController;
  onSelectMaterial: (materialId: string) => void;
  onDuplicateMaterial: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDeleteMaterial: (materialId: string) => void;
  onDeleteMaterials: (materialIds: string[]) => Promise<void>;
  onImportMaterials: (files: File[]) => Promise<{ count: number; mapCount: number }>;
  onExportSelected: (summaries: MaterialSummary[]) => Promise<{ filename: string; count: number }>;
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
  sync,
  onSelectMaterial,
  onDuplicateMaterial,
  onToggleFavorite,
  onDeleteMaterial,
  onDeleteMaterials,
  onImportMaterials,
  onExportSelected,
  onGoToCreate,
  onOpenSourceInCreate,
}: LibraryViewProps) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<LibraryFilters>(DEFAULT_LIBRARY_FILTERS);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [isDeletingSelected, setIsDeletingSelected] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isExportingSelected, setIsExportingSelected] = useState(false);
  const [isImportingMaterial, setIsImportingMaterial] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const isInternalDragRef = useRef(false);
  const [exportNotice, setExportNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onDragStart = () => {
      isInternalDragRef.current = true;
    };
    const clearInternalDrag = () => {
      isInternalDragRef.current = false;
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
    };
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('dragend', clearInternalDrag, true);
    window.addEventListener('drop', clearInternalDrag, true);
    return () => {
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('dragend', clearInternalDrag, true);
      window.removeEventListener('drop', clearInternalDrag, true);
    };
  }, []);

  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectionMode(false);
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectionMode]);

  const showNotice = (kind: 'success' | 'error', text: string) => {
    setExportNotice({ kind, text });
    window.setTimeout(() => {
      setExportNotice((cur) => (cur?.text === text ? null : cur));
    }, 3500);
  };

  const toggleSelected = (materialId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(materialId)) next.delete(materialId);
      else next.add(materialId);
      return next;
    });
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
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
      if (filters.pbrOnly && getPbrMapBlobIds(item.activeVersion.pbrMaps).length === 0) {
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

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isImportingMaterial) return;
    const files = Array.from(fileList);
    setIsImportingMaterial(true);
    try {
      const res = await onImportMaterials(files);
      if (res.count > 0) {
        showNotice('success', t.library.importedMaterialNotice(res.count, res.mapCount));
      }
    } catch (err) {
      if (err instanceof PbrZipImportError && err.code === 'IS_LIBRARY_BACKUP') {
        showNotice('error', t.library.importBackupWrongPlace);
      } else {
        showNotice(
          'error',
          err instanceof Error && err.message ? err.message : t.library.importInvalidMaterial
        );
      }
    } finally {
      setIsImportingMaterial(false);
    }
  };

  const hasDraggedFiles = (e: React.DragEvent) => {
    if (isInternalDragRef.current) return false;
    const types = Array.from(e.dataTransfer?.types ?? []);
    // Native browser drags of in-page images/elements expose text/html or text/uri-list alongside Files;
    // genuine OS file drops from Finder / Explorer only expose Files (never text/html).
    if (!types.includes('Files')) return false;
    if (types.includes('text/html') || types.includes('text/uri-list')) return false;
    return true;
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDropFiles = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    void handleImportFiles(e.dataTransfer.files);
  };

  const renderDropOverlay = () =>
    isDraggingFiles ? (
      <div className="pointer-events-none fixed inset-4 z-40 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#141414] bg-white/92 p-8 text-center shadow-xl backdrop-blur-xs">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#eaeae7] bg-[#fafaf9] text-[#141414]">
          <Upload className="h-5 w-5" strokeWidth={1.6} />
        </div>
        <p className="mt-3 text-[15px] font-medium text-[#141414]">{t.library.dropOverlayTitle}</p>
        <p className="mt-1 text-[12px] text-[#5c5c58]">{t.library.dropOverlaySubtitle}</p>
      </div>
    ) : null;

  const renderSyncPill = () => {
    const { status, folderName } = sync.state;
    if (status === 'disconnected') return null;

    const isSyncing = status === 'syncing';
    const needsPermission = status === 'needs-permission';
    const isError = status === 'error';

    return (
      <button
        type="button"
        disabled={isSyncing}
        onClick={() =>
          void (needsPermission ? sync.reconnectFolder() : sync.syncNow())
        }
        title={folderName ?? undefined}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-wait ${
          needsPermission
            ? 'border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-400'
            : isError
              ? 'border-red-200 bg-red-50 text-red-700 hover:border-red-400'
              : 'border-[#eaeae7] bg-[#fafaf9] text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
        }`}
      >
        {isSyncing ? (
          <RefreshCw className="h-3 w-3 animate-spin text-[#5c5c58]" strokeWidth={1.7} />
        ) : needsPermission ? (
          <FolderSync className="h-3 w-3" strokeWidth={1.7} />
        ) : (
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isError ? 'bg-red-500' : 'bg-emerald-500'
            }`}
          />
        )}
        <span className="max-w-[180px] truncate">
          {isSyncing
            ? t.settings.syncStatusSyncing
            : needsPermission
              ? t.settings.syncStatusReconnect
              : isError
                ? t.settings.syncStatusError
                : folderName
                  ? `${t.settings.syncStatusSynced} · ${folderName}`
                  : t.settings.syncStatusSynced}
        </span>
      </button>
    );
  };

  if (items.length === 0) {
    return (
      <section
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDropFiles}
        className="relative flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#eaeae7] bg-[#fafaf9] p-10 text-center"
      >
        {renderDropOverlay()}
        <p className="text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
          {t.library.eyebrow}
        </p>
        <h2 className="mt-1.5 text-[19px] font-medium tracking-[-0.015em] text-[#141414]">
          {t.library.emptyTitle}
        </h2>
        <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#5c5c58]">
          {t.library.emptyBody}
        </p>
        {sync.state.status !== 'disconnected' && (
          <div className="mt-3">{renderSyncPill()}</div>
        )}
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
            disabled={isImportingMaterial}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-3.5 py-2 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            {isImportingMaterial ? t.library.importingMaterial : t.library.importMaterial}
          </button>
        </div>
        {exportNotice && (
          <p
            role="status"
            className={`mt-4 rounded-full border px-3 py-1 text-[11.5px] font-medium ${
              exportNotice.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {exportNotice.text}
          </p>
        )}
        <input
          ref={importInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,.zip,application/zip"
          className="hidden"
          onChange={(e) => {
            void handleImportFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </section>
    );
  }

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((item) => selectedIds.has(item.material.id));
  const selectedSummaries = items.filter((item) => selectedIds.has(item.material.id));

  const handleToggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filtered) next.delete(item.material.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filtered) next.add(item.material.id);
        return next;
      });
    }
  };

  const handleExportSelectedClick = async () => {
    if (isExportingSelected || selectedSummaries.length === 0) return;
    setIsExportingSelected(true);
    try {
      const res = await onExportSelected(selectedSummaries);
      showNotice('success', t.library.exportedSelectedNotice(res.count));
      exitSelectionMode();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExportingSelected(false);
    }
  };

  const handleConfirmBatchDelete = async () => {
    if (isDeletingSelected || selectedSummaries.length === 0) return;
    const idsToDelete = selectedSummaries.map((s) => s.material.id);
    setIsDeletingSelected(true);
    try {
      await onDeleteMaterials(idsToDelete);
      setConfirmBatchDelete(false);
      exitSelectionMode();
      showNotice('success', t.library.deletedSelectedNotice(idsToDelete.length));
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setIsDeletingSelected(false);
    }
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDropFiles}
      className="relative flex flex-1 flex-col gap-4"
    >
      {renderDropOverlay()}
      {/* Top Library Header & Storage Efficiency Bar */}
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div>
          <p className="text-[10.5px] font-medium tracking-[0.08em] text-[#8a8a84] uppercase">
            {t.library.eyebrow}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
            <h1 className="text-[18px] font-medium tracking-[-0.02em] text-[#141414]">
              {filtered.length === items.length
                ? t.library.materialCount(items.length)
                : t.library.filteredCount(filtered.length, items.length)}
            </h1>
            {renderSyncPill()}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {exportNotice && (
            <span
              role="status"
              className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
                exportNotice.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {exportNotice.text}
            </span>
          )}

          {selectionMode ? (
            <>
              <span className="text-[12px] font-medium text-[#5c5c58] tabular-nums">
                {t.library.selectedCount(selectedSummaries.length)}
              </span>
              <button
                type="button"
                onClick={handleToggleSelectAllFiltered}
                disabled={filtered.length === 0}
                className="rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] disabled:opacity-45"
              >
                {allFilteredSelected ? t.library.deselectAllBtn : t.library.selectAllBtn}
              </button>
              <button
                type="button"
                disabled={isExportingSelected || selectedSummaries.length === 0}
                onClick={() => void handleExportSelectedClick()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28] disabled:cursor-not-allowed disabled:bg-[#e6e6e3] disabled:text-[#8a8a84]"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                {isExportingSelected
                  ? t.library.exportingSelected
                  : t.library.exportSelectedBtn(selectedSummaries.length)}
              </button>
              <button
                type="button"
                disabled={isDeletingSelected || selectedSummaries.length === 0}
                onClick={() => setConfirmBatchDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-red-300 hover:bg-red-50/60 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.library.deleteSelectedBtn(selectedSummaries.length)}
              </button>
              <button
                type="button"
                onClick={exitSelectionMode}
                className="inline-flex items-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.library.doneSelectingBtn}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setSelectionMode(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5c5c58] transition-colors hover:border-[#141414] hover:text-[#141414]"
              >
                <CheckSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.library.selectBtn}
              </button>
              <button
                type="button"
                disabled={isImportingMaterial}
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#141414] transition-colors hover:border-[#141414] hover:bg-[#fafaf9] disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
                {isImportingMaterial ? t.library.importingMaterial : t.library.importMaterial}
              </button>
              <button
                type="button"
                onClick={onGoToCreate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141414] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2a2a28]"
              >
                <PlusSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                {t.library.newMaterial}
              </button>
            </>
          )}
          <input
            ref={importInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/avif,.zip,application/zip"
            className="hidden"
            onChange={(e) => {
              void handleImportFiles(e.target.files);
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
                        draggable={false}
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
                      selectionMode={selectionMode}
                      selected={selectedIds.has(item.material.id)}
                      onToggleSelect={toggleSelected}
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
              selectionMode={selectionMode}
              selected={selectedIds.has(item.material.id)}
              onToggleSelect={toggleSelected}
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
      {/* Minimal Batch Delete Confirmation Modal */}
      {confirmBatchDelete && selectedSummaries.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
          onClick={() => {
            if (!isDeletingSelected) setConfirmBatchDelete(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-xl border border-[#eaeae7] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14.5px] font-medium text-[#141414]">
              {t.library.batchDeleteModalTitle(selectedSummaries.length)}
            </h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-[#5c5c58]">
              {t.library.batchDeleteModalBody(selectedSummaries.length)}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingSelected}
                onClick={() => setConfirmBatchDelete(false)}
                className="rounded-lg border border-[#eaeae7] px-3 py-1.5 text-[12px] font-medium text-[#5c5c58] hover:text-[#141414] disabled:opacity-45"
              >
                {t.library.cancel}
              </button>
              <button
                type="button"
                disabled={isDeletingSelected}
                onClick={() => void handleConfirmBatchDelete()}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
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
