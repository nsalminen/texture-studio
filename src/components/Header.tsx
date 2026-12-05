import { Layers, PlusSquare, SlidersHorizontal } from 'lucide-react';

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
  return (
    <header className="sticky top-0 z-30 h-14 border-b border-[#e6e6e3] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between px-5">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[#141414] bg-[#141414] text-white"
            aria-hidden="true"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="3" width="6" height="6" />
              <rect x="11" y="3" width="6" height="6" />
              <rect x="3" y="11" width="6" height="6" />
              <rect x="11" y="11" width="6" height="6" fill="currentColor" />
            </svg>
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="text-[15px] font-medium tracking-[-0.015em] text-[#141414]">
              Surface Studio
            </span>
            <span className="hidden text-[11px] font-normal tracking-[0.04em] text-[#8a8a84] uppercase sm:inline">
              SketchUp · V-Ray · Enscape
            </span>
          </div>
        </div>

        {/* Center Primary Mode Switcher */}
        <nav
          className="flex items-center rounded-lg border border-[#e6e6e3] bg-[#fafaf9] p-0.5"
          aria-label="Primary workspaces"
        >
          <button
            type="button"
            onClick={() => onTabChange('create')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
              activeTab === 'create'
                ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#5c5c58] hover:text-[#141414]'
            }`}
          >
            <PlusSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
            Sample &amp; Create
          </button>
          <button
            type="button"
            onClick={() => onTabChange('library')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
              activeTab === 'library'
                ? 'bg-white text-[#141414] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-[#5c5c58] hover:text-[#141414]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.6} />
            Material Library
            {materialCount > 0 && (
              <span className="ml-0.5 rounded-full bg-[#efefec] px-1.5 py-0.25 text-[11px] font-medium text-[#5c5c58] tabular-nums">
                {materialCount}
              </span>
            )}
          </button>
        </nav>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-2 rounded-lg border border-[#e6e6e3] bg-white px-3 py-1.5 text-[13px] font-medium text-[#141414] transition-colors hover:border-[#d4d4d0] hover:bg-[#fafaf9]"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                hasApiKey ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
              title={hasApiKey ? 'Gemini API configured' : 'API key required'}
            />
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#5c5c58]" strokeWidth={1.6} />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>
      </div>
    </header>
  );
}
