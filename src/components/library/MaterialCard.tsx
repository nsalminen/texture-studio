import { useState } from 'react';
import { Copy, Grid3X3, Image as ImageIcon, Star, Trash2 } from 'lucide-react';
import { getOrCreateBlobUrl } from '../../lib/blobUrlManager';
import { formatPhysicalScale } from '../../lib/units';
import { areAdjustmentsDefault, type ImageAdjustments, type MaterialSummary } from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';

interface MaterialCardProps {
  summary: MaterialSummary;
  preferredUnit: MeasurementUnit;
  onSelect: (materialId: string) => void;
  onDuplicate: (materialId: string) => void;
  onToggleFavorite: (materialId: string, favorite: boolean) => void;
  onDelete: (materialId: string) => void;
}

/** Lightweight CSS filter approximation for fast library card thumbnails. */
function previewCssFilter(adj: ImageAdjustments): string | undefined {
  if (areAdjustmentsDefault(adj)) return undefined;
  const brightness = Math.max(0.2, 1 + adj.brightness / 100 + adj.exposure / 120);
  const contrast = Math.max(0.2, 1 + adj.contrast / 100);
  const saturate = Math.max(0, 1 + adj.saturation / 100);
  const sepia = adj.warmth > 0 ? (adj.warmth / 100) * 0.45 : 0;
  const hue = adj.hue + (adj.warmth < 0 ? adj.warmth * 0.35 : 0);
  return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hue.toFixed(1)}deg)`;
}

export function MaterialCard({
  summary,
  preferredUnit,
  onSelect,
  onDuplicate,
  onToggleFavorite,
  onDelete,
}: MaterialCardProps) {
  const [tilePeek, setTilePeek] = useState(false);
  const { material, activeVersion, versionCount, activeBlob, sourceImage } = summary;

  const thumbUrl = activeBlob
    ? getOrCreateBlobUrl(`blob-thumb-${activeBlob.id}`, activeBlob.thumbnailBlob)
    : null;

  const filterCss = previewCssFilter(activeVersion.adjustments);
  const primaryHex = material.metadata.dominantHexes[0] ?? '#D6D3CD';

  return (
    <article
      onClick={() => onSelect(material.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(material.id);
        }
      }}
      className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-[#e6e6e3] bg-white transition-all hover:border-[#141414]"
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
              }}
            />
          ) : (
            <img
              src={thumbUrl}
              alt={material.name}
              style={{ filter: filterCss }}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-[12px] text-[#8a8a84]">
            No preview
          </div>
        )}

        {/* Top-Left Badges */}
        <div className="absolute top-2 left-2 flex items-center gap-1">
          {activeVersion.generationParams.seamless && (
            <span className="rounded-full bg-white/92 px-2 py-0.5 text-[10px] font-medium text-[#141414] shadow-xs backdrop-blur-xs">
              Seamless
            </span>
          )}
          {versionCount > 1 && (
            <span className="rounded-full bg-[#141414]/85 px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums backdrop-blur-xs">
              v{activeVersion.versionNumber}
            </span>
          )}
        </div>

        {/* Top-Right Hover Actions */}
        <div
          className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setTilePeek((v) => !v)}
            title={tilePeek ? 'Show single swatch' : 'Peek 3×3 tiling'}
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
            title={material.favorite ? 'Remove favorite' : 'Favorite material'}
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
            title="Duplicate material in library (zero binary duplication)"
            className="rounded-md bg-white/92 p-1.5 text-[#5c5c58] shadow-xs backdrop-blur-xs transition-colors hover:text-[#141414]"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>

          <button
            type="button"
            onClick={() => onDelete(material.id)}
            title="Delete material"
            className="rounded-md bg-white/92 p-1.5 text-[#5c5c58] shadow-xs backdrop-blur-xs transition-colors hover:text-red-600"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
        </div>

        {/* Always-visible favorite star if favorited */}
        {material.favorite && (
          <span className="pointer-events-none absolute right-2 bottom-2 rounded-full bg-white/90 p-1 text-[#141414] shadow-xs group-hover:opacity-0">
            <Star className="h-3 w-3" fill="currentColor" strokeWidth={1.6} />
          </span>
        )}
      </div>

      {/* Material Metadata Footer */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
        <div>
          <div className="flex items-start justify-between gap-2">
            <h3 className="truncate text-[13.5px] font-medium text-[#141414]">{material.name}</h3>
            {!areAdjustmentsDefault(activeVersion.adjustments) && (
              <span
                className="shrink-0 rounded bg-[#f4f4f2] px-1.5 py-0.5 text-[9.5px] font-medium text-[#5c5c58]"
                title="Has non-destructive color adjustments"
              >
                Toned
              </span>
            )}
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[#5c5c58]">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
              style={{ backgroundColor: primaryHex }}
              title={material.metadata.primaryColor}
            />
            <span className="truncate">
              {material.metadata.category} · {material.metadata.finish}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#f2f2ef] pt-2 text-[10.5px] text-[#8a8a84] tabular-nums">
          <span>
            {activeVersion.generationParams.width}×{activeVersion.generationParams.height} ·{' '}
            {formatPhysicalScale(
              material.metadata.physicalScale.widthCm,
              material.metadata.physicalScale.heightCm,
              preferredUnit
            )}
          </span>
          {sourceImage && (
            <span
              className="inline-flex items-center gap-1 truncate"
              title={`Original reference attached: ${sourceImage.label}`}
            >
              <ImageIcon className="h-3 w-3 shrink-0" strokeWidth={1.6} />
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
