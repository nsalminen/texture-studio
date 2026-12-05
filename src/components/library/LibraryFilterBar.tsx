import { FolderKanban, Grid3X3, Search, Star, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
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
  const { t } = useI18n();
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
    <div className="space-y-2.5 rounded-xl border border-[#eaeae7] bg-white p-3">
      {/* Row 1: Search & Mode Toggles */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8a8a84]"
            strokeWidth={1.6}
          />
          <input
            type="text"
            value={filters.query}
            onChange={(e) => onChange({ ...filters, query: e.target.value })}
            placeholder={t.library.searchPlaceholder}
            className="w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] py-1.5 pr-8 pl-8 text-[12.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
          />
          {filters.query && (
            <button
              type="button"
              onClick={() => onChange({ ...filters, query: '' })}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[#8a8a84] hover:text-[#141414]"
              aria-label={t.library.clearSearch}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...filters, seamlessOnly: !filters.seamlessOnly })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              filters.seamlessOnly
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.library.seamlessOnly}
          </button>

          <button
            type="button"
            onClick={() => onChange({ ...filters, favoritesOnly: !filters.favoritesOnly })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              filters.favoritesOnly
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
          >
            <Star
              className="h-3.5 w-3.5"
              strokeWidth={1.6}
              fill={filters.favoritesOnly ? 'currentColor' : 'none'}
            />
            {t.library.favoritesOnly}
          </button>

          <button
            type="button"
            onClick={() => onChange({ ...filters, groupBySource: !filters.groupBySource })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              filters.groupBySource
                ? 'border-[#141414] bg-[#141414] text-white'
                : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#d4d4d0] hover:text-[#141414]'
            }`}
            title={t.library.bySourceTooltip}
          >
            <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.library.bySourcePhoto}
          </button>

          <select
            aria-label={t.library.sortLabel}
            value={filters.sortBy}
            onChange={(e) =>
              onChange({ ...filters, sortBy: e.target.value as LibrarySortOption })
            }
            className="rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1 text-[12px] font-medium text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          >
            <option value="updated">{t.library.sortUpdated}</option>
            <option value="created">{t.library.sortCreated}</option>
            <option value="name">{t.library.sortName}</option>
            <option value="category">{t.library.sortCategory}</option>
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
              className="rounded-lg px-2 py-1 text-[12px] font-medium text-[#5c5c58] underline decoration-[#d4d4d0] underline-offset-2 hover:text-[#141414]"
            >
              {t.library.resetFilters}
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Semantic Material Category & Color Family Chips */}
      {(activeCategories.length > 0 || activeColors.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#f2f2ef] pt-2">
          {activeCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
                {t.library.materialLabel}
              </span>
              <button
                type="button"
                onClick={() => onChange({ ...filters, category: 'ALL' })}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  filters.category === 'ALL'
                    ? 'bg-[#141414] text-white'
                    : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                {t.library.all}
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
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    filters.category === cat
                      ? 'bg-[#141414] text-white'
                      : 'bg-[#f4f4f2] text-[#5c5c58] hover:text-[#141414]'
                  }`}
                >
                  <span>{t.enums.categories[cat]}</span>
                  <span className="text-[10px] opacity-65 tabular-nums">
                    {categoryCounts.get(cat) ?? 0}
                  </span>
                </button>
              ))}
            </div>
          )}

          {activeColors.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
                {t.library.colorLabel}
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
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#eaeae7] bg-white text-[#5c5c58] hover:border-[#141414] hover:text-[#141414]'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-black/15"
                      style={{ background: COLOR_FAMILY_SWATCHES[cf] }}
                    />
                    <span>{t.enums.colorFamilies[cf]}</span>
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
