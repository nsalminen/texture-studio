import { useEffect, useState } from 'react';
import { ArrowUpRight, Copy, Layers, Link2, Pipette, Trash2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { getImageBlob } from '../../lib/db';
import {
  adjustmentsToPreviewCssFilter,
  adjustmentsToPreviewRotationTransform,
} from '../../lib/imageAdjustments';
import {
  getPbrMapBlobIds,
  type ImageBlobRecord,
  type MaterialRecord,
  type MaterialSummary,
  type MaterialVersionRecord,
  type SourceImageRecord,
} from '../../types/material';

interface VersionsSourcePanelProps {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  versions: MaterialVersionRecord[];
  relatedMaterials?: MaterialSummary[];
  sourceImage: SourceImageRecord | null;
  onSelectVersion: (versionId: string) => void;
  onDuplicateFromVersion: (versionId: string) => void;
  onDeleteVersion: (versionId: string) => void;
  onOpenMaterial?: (materialId: string) => void;
  onContinueInSurfacePicker: () => void;
}

function formatTimestamp(ts: number, locale: 'en' | 'ko'): string {
  const date = new Date(ts);
  return date.toLocaleString(locale === 'ko' ? 'ko-KR' : undefined, {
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
  relatedMaterials = [],
  sourceImage,
  onSelectVersion,
  onDuplicateFromVersion,
  onDeleteVersion,
  onOpenMaterial,
  onContinueInSurfacePicker,
}: VersionsSourcePanelProps) {
  const { t, locale } = useI18n();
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

  return (
    <div className="space-y-4">
      {/* Compact Attached Reference Photo Row */}
      {sourceImage && sourceThumbUrl && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-2">
          <div className="relative h-10 w-14 shrink-0 overflow-hidden rounded-md border border-[#eaeae7] bg-white">
            <img
              src={sourceThumbUrl}
              alt={sourceImage.label}
              draggable={false}
              className="h-full w-full object-cover"
            />
            {material.samplePoint && (
              <span
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_rgba(20,20,20,0.5)]"
                style={{
                  left: `${material.samplePoint.x * 100}%`,
                  top: `${material.samplePoint.y * 100}%`,
                  backgroundColor: material.samplePoint.sampledHex ?? '#141414',
                }}
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium tracking-[0.05em] text-[#8a8a84] uppercase">
              {t.versions.attachedPhoto}
            </p>
            <p className="truncate text-[11.5px] font-medium text-[#141414]">{sourceImage.label}</p>
          </div>
          <button
            type="button"
            onClick={onContinueInSurfacePicker}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#eaeae7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] transition-colors hover:border-[#141414]"
          >
            <Pipette className="h-3 w-3" strokeWidth={1.6} />
            {t.versions.openInPicker}
          </button>
        </div>
      )}

      {/* Clean Version History Timeline */}
      <div>
        <div className="flex items-center justify-between">
          <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            {t.versions.historyTitle(versions.length)}
          </p>
          <span className="text-[10.5px] text-[#8a8a84]">{t.versions.clickToSwitch}</span>
        </div>

        <div className="mt-2 space-y-1.5">
          {versions.map((ver) => {
            const isActive = ver.id === activeVersion.id;
            const blobRec = blobMap.get(ver.baseBlobId);
            const thumbUrl = blobRec
              ? getOrCreateBlobUrl(`blob-thumb-${blobRec.id}`, blobRec.thumbnailBlob)
              : null;
            const pbrCount = getPbrMapBlobIds(ver.pbrMaps).length;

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
                className={`group flex items-start gap-2.5 rounded-xl border p-2 transition-colors ${
                  isActive
                    ? 'border-[#141414] bg-[#fafaf9]'
                    : 'cursor-pointer border-[#eaeae7] bg-white hover:border-[#8a8a84]'
                }`}
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-[#eaeae7] bg-[#f4f4f2]">
                  {thumbUrl && (
                    <img
                      src={thumbUrl}
                      alt={`v${ver.versionNumber}`}
                      draggable={false}
                      style={{
                        filter: adjustmentsToPreviewCssFilter(ver.adjustments),
                        transform: adjustmentsToPreviewRotationTransform(ver.adjustments),
                      }}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.25 text-[10px] font-medium tabular-nums ${
                        isActive ? 'bg-[#141414] text-white' : 'bg-[#efefec] text-[#141414]'
                      }`}
                    >
                      v{ver.versionNumber}
                    </span>
                    <span className="text-[11.5px] font-medium text-[#141414]">
                      {t.enums.versionKinds[ver.kind]}
                    </span>
                    {pbrCount > 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded bg-[#f0f0ed] px-1.5 py-0.25 text-[9.5px] font-medium text-[#454542]"
                        title={t.library.pbrMapsTooltip(pbrCount)}
                      >
                        <Layers className="h-2.5 w-2.5 shrink-0" strokeWidth={1.7} />
                        {t.library.pbrBadge}
                      </span>
                    )}
                    <span className="ml-auto text-[10px] text-[#8a8a84]">
                      {formatTimestamp(ver.createdAt, locale)}
                    </span>
                  </div>

                  {ver.note && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5c5c58]">
                      {ver.note}
                    </p>
                  )}

                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#8a8a84] tabular-nums">
                    <span>
                      {ver.generationParams.width}×{ver.generationParams.height}
                      {ver.generationParams.seamless ? ` · ${t.generate.seamlessBadge}` : ''}
                    </span>

                    <div
                      className="flex items-center gap-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onDuplicateFromVersion(ver.id)}
                        title={t.versions.branchTooltip(ver.versionNumber)}
                        className="rounded p-1 text-[#8a8a84] hover:bg-[#efefec] hover:text-[#141414]"
                      >
                        <Copy className="h-3 w-3" strokeWidth={1.6} />
                      </button>
                      {versions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteVersion(ver.id)}
                          title={t.versions.deleteTooltip(ver.versionNumber)}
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

      {/* Linked Family Materials (Parent / Branched Variations / Duplicates) */}
      {relatedMaterials.length > 0 && onOpenMaterial && (
        <div className="border-t border-[#eaeae7] pt-3.5">
          <div className="flex items-center justify-between">
            <p className="inline-flex items-center gap-1 text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
              <Link2 className="h-3 w-3" strokeWidth={1.6} />
              {t.versions.relatedTitle(relatedMaterials.length)}
            </p>
          </div>

          <div className="mt-2 space-y-1.5">
            {relatedMaterials.map((rel) => {
              const relThumbUrl = rel.activeBlob
                ? getOrCreateBlobUrl(
                    `blob-thumb-${rel.activeBlob.id}`,
                    rel.activeBlob.thumbnailBlob
                  )
                : null;
              const isParent =
                !rel.material.duplicatedFromMaterialId ||
                material.duplicatedFromMaterialId === rel.material.id;
              const badgeLabel = isParent
                ? t.versions.relatedOriginalBadge
                : rel.activeVersion.kind === 'variation'
                  ? t.enums.versionKinds.variation
                  : t.versions.relatedBranchBadge;

              return (
                <button
                  key={rel.material.id}
                  type="button"
                  onClick={() => onOpenMaterial(rel.material.id)}
                  className="group flex w-full items-center gap-2.5 rounded-xl border border-[#eaeae7] bg-white p-2 text-left transition-colors hover:border-[#141414] hover:bg-[#fafaf9]"
                >
                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-[#eaeae7] bg-[#f4f4f2]">
                    {relThumbUrl && (
                      <img
                        src={relThumbUrl}
                        alt={rel.material.name}
                        draggable={false}
                        style={{
                          filter: adjustmentsToPreviewCssFilter(rel.activeVersion.adjustments),
                          transform: adjustmentsToPreviewRotationTransform(
                            rel.activeVersion.adjustments
                          ),
                        }}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-medium text-[#141414]">
                        {rel.material.name}
                      </span>
                      <span className="shrink-0 rounded bg-[#efefec] px-1.5 py-0.25 text-[9.5px] font-medium text-[#5c5c58]">
                        {badgeLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10.5px] text-[#8a8a84] tabular-nums">
                      v{rel.activeVersion.versionNumber} ·{' '}
                      {rel.activeVersion.generationParams.width}×
                      {rel.activeVersion.generationParams.height}
                    </p>
                  </div>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 text-[#8a8a84] transition-colors group-hover:text-[#141414]"
                    strokeWidth={1.6}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
