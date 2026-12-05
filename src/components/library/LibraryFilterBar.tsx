import { FolderKanban, Grid3X3, Search, Star, X } from 'lucide-react';
import {
  COLOR_FAMILIES,
  COLOR_FAMILY_SWATCHES,
  MATERIAL_CATEGORIES,
  type ColorFamily,
  type MaterialCategory,
  type MaterialSummary,
} from '../../types/material';

export type LibrarySortOption = 'updated' | 'created' | 'name' | 'category';

export interface LibraryFilters {
  query: string;
  category: MaterialCategory | 'ALL';
  colorFamily: ColorFamily | 'ALL';
  seamlessOnly: boolean;
  favoritesOnly: boolean;
  groupBySource: boolean;
  sortBy: LibrarySortOption;
}

export const DEFAULT_LIBRARY_FILTERS: LibraryFilters = {
  query: '',
  category: 'ALL',
  colorFamily: 'ALL',
  seamlessOnly: false,
  favoritesOnly: false,
  groupBySource: false,
  sortBy: 'updated',
};

interface LibraryFilterBarProps {
  filters: LibraryFilters;
  onChange: (next: LibraryFilters) => void;
  allItems: MaterialSummary[];
}

export function LibraryFilterBar({ filters, onChange, allItems }: LibraryFilterBarProps) {
  const categoryCounts = new Map<MaterialCategory, number>();
  const colorCounts = new Map<ColorFamily, number>();

  for (const item of allItems) {
    categoryCounts.set(
      item.material.metadata.category,
      (categoryCounts.get(item.material.metadata.category) ?? 0) + 1
    );
    colorCounts.set(
      item.material.metadata.colorFamily,
      (colorCounts.get(item.material.metadata.colorFamily) ?? 0) + 1
    );
  }

  const activeCategories = MATERIAL_CATEGORIES.filter(
    (cat) => (categoryCounts.get(cat) ?? 0) > 0 || filters.category === cat
  );
  const activeColors = COLOR_FAMILIES.filter(
    (cf) => (colorCounts.get(cf) ?? 0) > 0 || filters.colorFamily === cf
  );

  const hasActiveFilters =
    filters.query.trim().length > 0 ||
    filters.category !== 'ALL' ||
    filters.colorFamily !== 'ALL' ||
    filters.seamlessOnly ||
    filters.favoritesOnly;

  return (
    <div className="space-y-3 rounded-xl border border-[#e6e6e3] bg-white p-3.5">
      {/* Row 1: Search & Mode Toggles */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8a8a84]"
            strokeWidth={1.6}
          />
          <input
            type="text"
            value={filters.query}
            onChange={(e) => onChange({ ...filters, query: e.target.value })}
            placeholder="Search materials, colors, finishes, semantic tags…"
            className="w-full rounded-lg border border-[#e6e6e3] bg-[#fafaf9] py-1.5 pr-8 pl-8.5 text-[13px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
          />
          {filters.query && (
            <button
              type="button"
              onClick={() => onChange({ ...filters, query: '' })}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-[#8a8a84] hover:text-[#141414]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...filters, seamlessOnly: !filters.seamlessOnly })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              filters.seamlessOnly
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#e6e6e3] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" strokeWidth={1.6} />
            Seamless
          </button>

          <button
            type="button"
            onClick={() => onChange({ ...filters, favoritesOnly: !filters.favoritesOnly })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              filters.favoritesOnly
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#e6e6e3] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
          >
            <Star
              className="h-3.5 w-3.5"
              strokeWidth={1.6}
              fill={filters.favoritesOnly ? 'currentColor' : 'none'}
            />
            Favorites
          </button>

          <button
            type="button"
            onClick={() => onChange({ ...filters, groupBySource: !filters.groupBySource })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              filters.groupBySource
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#e6e6e3] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
            title="Group extracted materials by their shared original reference photo"
          >
            <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.6} />
            By Source Photo
          </button>

          <select
            aria-label="Sort materials"
            value={filters.sortBy}
            onChange={(e) =>
              onChange({ ...filters, sortBy: e.target.value as LibrarySortOption })
            }
            className="rounded-lg border border-[#e6e6e3] bg-[#fafaf9] px-2.5 py-1.5 text-[12px] font-medium text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          >
            <option value="updated">Recently Updated</option>
            <option value="created">Newest Created</option>
            <option value="name">Name (A–Z)</option>
            <option value="category">Material Category</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...DEFAULT_LIBRARY_FILTERS,
                  groupBySource: filters.groupBySource,
                  sortBy: filters.sortBy,
                })
              }
              className="rounded-lg px-2 py-1.5 text-[12px] font-medium text-[#5c5c58] underline decoration-[#d4d4d0] underline-offset-2 hover:text-[#141414]"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Semantic Material Category & Color Family Chips */}
      {(activeCategories.length > 0 || activeColors.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#f0f0ed] pt-2.5">
          {activeCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
                Material
              </span>
              <button
                type="button"
                onClick={() => onChange({ ...filters, category: 'ALL' })}
                className={`rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                  filters.category === 'ALL'
                    ? 'bg-[#141414] text-white'
                    : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                All
              </button>
              {activeCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...filters,
                      category: filters.category === cat ? 'ALL' : cat,
                    })
                  }
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                    filters.category === cat
                      ? 'bg-[#141414] text-white'
                      : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
                  }`}
                >
                  <span>{cat}</span>
                  <span className="text-[10.5px] opacity-65 tabular-nums">
                    {categoryCounts.get(cat) ?? 0}
                  </span>
                </button>
              ))}
            </div>
          )}

          {activeColors.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
                Color
              </span>
              {activeColors.map((cf) => {
                const active = filters.colorFamily === cf;
                return (
                  <button
                    key={cf}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...filters,
                        colorFamily: active ? 'ALL' : cf,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                      active
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#e6e6e3] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-black/15"
                      style={{ background: COLOR_FAMILY_SWATCHES[cf] }}
                    />
                    <span>{cf}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
