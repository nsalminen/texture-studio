import { useState } from 'react';
import { Check, Copy, Grid3X3, Image as ImageIcon, Layers, Star, Trash2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import {
  adjustmentsToPreviewCssFilter,
  adjustmentsToPreviewRotationTransform,
} from '../../lib/imageAdjustments';
import { rotatePhysicalScale } from '../../lib/pbrTransform';
import { formatPhysicalScale } from '../../lib/units';
import {
  areAdjustmentsDefault,
  getPbrMapBlobIds,
  normalizeTextureRotation,
  type MaterialSummary,
} from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';

interface MaterialCardProps {
  summary: MaterialSummary;
  preferredUnit: MeasurementUnit;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (materialId: string) => void;
  onSelect: (materialId: string) => void;
  onDuplicate: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDelete: (materialId: string) => void;
}

export function MaterialCard({
  summary,
  preferredUnit,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onSelect,
  onDuplicate,
  onToggleFavorite,
  onDelete,
}: MaterialCardProps) {
  const { t } = useI18n();
  const [tilePeek, setTilePeek] = useState(false);
  const { material, activeVersion, versionCount, activeBlob, sourceImage } = summary;

  const thumbUrl = activeBlob
    ? getOrCreateBlobUrl(`blob-thumb-${activeBlob.id}`, activeBlob.thumbnailBlob)
    : null;

  const filterCss = adjustmentsToPreviewCssFilter(activeVersion.adjustments);
  const rotationTransform = adjustmentsToPreviewRotationTransform(activeVersion.adjustments);
  const activeRotation = normalizeTextureRotation(activeVersion.adjustments.rotation);
  const displayWidth =
    activeRotation === 90 || activeRotation === 270
      ? activeVersion.generationParams.height
      : activeVersion.generationParams.width;
  const displayHeight =
    activeRotation === 90 || activeRotation === 270
      ? activeVersion.generationParams.width
      : activeVersion.generationParams.height;
  const displayScale = rotatePhysicalScale(material.metadata.physicalScale, activeRotation);
  const primaryHex = material.metadata.dominantHexes[0] ?? '#D6D3CD';
  const pbrCount = getPbrMapBlobIds(activeVersion.pbrMaps).length;

  const handleCardClick = () => {
    if (selectionMode && onToggleSelect) {
      onToggleSelect(material.id);
    } else {
      onSelect(material.id);
    }
  };

  return (
    <article
      draggable={false}
      onClick={handleCardClick}
      role="button"
      tabIndex={0}
      aria-pressed={selectionMode ? selected : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardClick();
        }
      }}
      className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-white transition-all ${
        selectionMode && selected
          ? 'border-[#141414] ring-1 ring-[#141414]'
          : 'border-[#eaeae7] hover:border-[#141414]'
      }`}
    >
      {/* Swatch Thumbnail */}
      <div className="relative aspect-square w-full overflow-hidden bg-[#f4f4f2]">
        {thumbUrl ? (
          tilePeek ? (
            <div
              className="h-full w-full"
              style={{
                backgroundImage: `url(${thumbUrl})`,
                backgroundRepeat: 'repeat',
                backgroundSize: '33.333% 33.333%',
                filter: filterCss,
                transform: rotationTransform,
              }}
            />
          ) : (
            <img
              src={thumbUrl}
              alt={material.name}
              draggable={false}
              style={{ filter: filterCss, transform: rotationTransform }}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-[11.5px] text-[#8a8a84]">
            {t.library.noPreview}
          </div>
        )}

        {/* Top-Left Selection Checkbox OR Badges */}
        <div className="absolute top-2 left-2 flex items-center gap-1">
          {selectionMode ? (
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                selected
                  ? 'border-[#141414] bg-[#141414] text-white shadow-xs'
                  : 'border-[#141414]/45 bg-white/90 text-transparent backdrop-blur-xs'
              }`}
            >
              <Check className="h-3 w-3" strokeWidth={2.5} />
            </span>
          ) : (
            <>
              {!activeVersion.generationParams.seamless && (
                <span className="rounded-full bg-white/92 px-2 py-0.5 text-[10px] font-medium text-[#5c5c58] shadow-xs backdrop-blur-xs">
                  {t.library.slabBadge}
                </span>
              )}
              {versionCount > 1 && (
                <span className="rounded-full bg-[#141414]/85 px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums backdrop-blur-xs">
                  v{activeVersion.versionNumber}
                </span>
              )}
            </>
          )}
        </div>

        {/* Top-Right Hover Actions (hidden while selecting cards for group export) */}
        {!selectionMode && (
          <div
            className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setTilePeek((v) => !v)}
              title={tilePeek ? t.library.tilePeekShowSingle : t.library.tilePeekShowTiled}
              className={`rounded-md p-1.5 shadow-xs backdrop-blur-xs transition-colors ${
                tilePeek
                  ? 'bg-[#141414] text-white'
                  : 'bg-white/92 text-[#5c5c58] hover:text-[#141414]'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>

            <button
              type="button"
              onClick={() => onToggleFavorite(material.id, !material.favorite)}
              title={material.favorite ? t.library.favoriteRemove : t.library.favoriteAdd}
              className="rounded-md bg-white/92 p-1.5 text-[#5c5c58] shadow-xs backdrop-blur-xs transition-colors hover:text-[#141414]"
            >
              <Star
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                fill={material.favorite ? '#141414' : 'none'}
              />
            </button>

            <button
              type="button"
              onClick={() => onDuplicate(material.id)}
              title={t.library.duplicateTooltip}
              className="rounded-md bg-white/92 p-1.5 text-[#5c5c58] shadow-xs backdrop-blur-xs transition-colors hover:text-[#141414]"
            >
              <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>

            <button
              type="button"
              onClick={() => onDelete(material.id)}
              title={t.library.deleteTooltip}
              className="rounded-md bg-white/92 p-1.5 text-[#5c5c58] shadow-xs backdrop-blur-xs transition-colors hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        )}

        {/* Always-visible favorite star */}
        {material.favorite && (
          <span className="pointer-events-none absolute right-2 bottom-2 rounded-full bg-white/90 p-1 text-[#141414] shadow-xs group-hover:opacity-0">
            <Star className="h-3 w-3" fill="currentColor" strokeWidth={1.6} />
          </span>
        )}
      </div>

      {/* Material Metadata Footer */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
        <div>
          <div className="flex items-start justify-between gap-1.5">
            <h3 className="truncate text-[13px] font-medium text-[#141414]">{material.name}</h3>
            {!areAdjustmentsDefault(activeVersion.adjustments) && (
              <span className="shrink-0 rounded bg-[#f4f4f2] px-1.5 py-0.5 text-[9.5px] font-medium text-[#5c5c58]">
                {t.library.tonedBadge}
              </span>
            )}
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#5c5c58]">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
              style={{ backgroundColor: primaryHex }}
              title={material.metadata.primaryColor}
            />
            <span className="truncate">
              {t.enums.categories[material.metadata.category]} ·{' '}
              {t.enums.finishes[material.metadata.finish]}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5 border-t border-[#f2f2ef] pt-1.5 text-[10.5px] text-[#8a8a84] tabular-nums">
          <span className="truncate">
            {displayWidth}×{displayHeight} ·{' '}
            {formatPhysicalScale(displayScale.widthCm, displayScale.heightCm, preferredUnit)}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {pbrCount > 0 && (
              <span
                className="inline-flex items-center gap-0.5 rounded bg-[#f4f4f2] px-1.5 py-0.5 text-[9.5px] font-medium text-[#454542]"
                title={t.library.pbrMapsTooltip(pbrCount)}
              >
                <Layers className="h-2.5 w-2.5 shrink-0" strokeWidth={1.7} />
                {t.library.pbrBadge}
              </span>
            )}
            {sourceImage && (
              <span
                className="inline-flex items-center gap-1 truncate"
                title={t.library.sourceAttachedTooltip(sourceImage.label)}
              >
                <ImageIcon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
