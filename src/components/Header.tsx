import { Layers, PlusSquare, SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export type ActiveTab = 'create' | 'library';

interface HeaderProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  materialCount: number;
  hasApiKey: boolean;
  onOpenSettings: () => void;
}

export function Header({
  activeTab,
  onTabChange,
  materialCount,
  hasApiKey,
  onOpenSettings,
}: HeaderProps) {
  const { t } = useI18n();

  return (
    <header className="sticky top-0 z-30 h-12 border-b border-[#eaeae7] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto grid h-full max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 xl:px-6">
        {/* Left: Minimal Brand Mark */}
        <div className="flex items-center gap-2.5 justify-self-start">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-[5px] bg-[#141414] text-white"
            aria-hidden="true"
          >
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <rect x="3" y="3" width="6" height="6" />
              <rect x="11" y="3" width="6" height="6" />
              <rect x="3" y="11" width="6" height="6" />
              <rect x="11" y="11" width="6" height="6" fill="currentColor" />
            </svg>
          </div>
          <span className="text-[14.5px] font-medium tracking-[-0.02em] text-[#141414]">
            {t.brandName}
          </span>
        </div>

        {/* Center: Mathematically Centered Primary Navigation */}
        <nav
          className="flex items-center justify-self-center rounded-lg border border-[#eaeae7] bg-[#f7f7f5] p-0.5"
          aria-label="Primary workspaces"
        >
          <button
            type="button"
            onClick={() => onTabChange('create')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-medium transition-all ${
              activeTab === 'create'
                ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#6a6a65] hover:text-[#141414]'
            }`}
          >
            <PlusSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.nav.create}
          </button>
          <button
            type="button"
            onClick={() => onTabChange('library')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-medium transition-all ${
              activeTab === 'library'
                ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#6a6a65] hover:text-[#141414]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.6} />
            {t.nav.library}
            {materialCount > 0 && (
              <span className="ml-0.5 rounded-full bg-[#ebebea] px-1.5 py-0.25 text-[10.5px] font-medium text-[#5c5c58] tabular-nums">
                {materialCount}
              </span>
            )}
          </button>
        </nav>

        {/* Right: Settings */}
        <div className="flex items-center justify-self-end">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-2 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1 text-[12.5px] font-medium text-[#141414] transition-colors hover:border-[#d4d4d0] hover:bg-[#fafaf9]"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                hasApiKey ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
              title={hasApiKey ? t.nav.apiConfigured : t.nav.apiRequired}
            />
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            <span className="hidden sm:inline">{t.nav.settings}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
