import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import {
  COLOR_FAMILIES,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
  type ColorFamily,
  type MaterialCategory,
  type MaterialMetadata,
  type MaterialRecord,
  type SurfaceFinish,
} from '../../types/material';

interface MaterialSpecPanelProps {
  material: MaterialRecord;
  onUpdate: (patch: { name?: string; metadata?: MaterialMetadata }) => Promise<void>;
}

export function MaterialSpecPanel({ material, onUpdate }: MaterialSpecPanelProps) {
  const { t } = useI18n();
  const [nameDraft, setNameDraft] = useState(material.name);
  const [metaDraft, setMetaDraft] = useState<MaterialMetadata>(material.metadata);
  const [tagInput, setTagInput] = useState('');
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  useEffect(() => {
    setNameDraft(material.name);
    setMetaDraft(material.metadata);
  }, [material.id, material.name, material.metadata]);

  const commitMeta = (nextMeta: MaterialMetadata) => {
    setMetaDraft(nextMeta);
    void onUpdate({ metadata: nextMeta });
  };

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== material.name) {
      void onUpdate({ name: trimmed });
    } else {
      setNameDraft(material.name);
    }
  };

  const copyHex = (hex: string) => {
    void navigator.clipboard?.writeText(hex);
    setCopiedHex(hex);
    window.setTimeout(() => setCopiedHex((cur) => (cur === hex ? null : cur)), 1400);
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned) return;
    if (!metaDraft.tags.includes(cleaned)) {
      commitMeta({ ...metaDraft, tags: [...metaDraft.tags, cleaned] });
    }
    setTagInput('');
  };

  return (
    <div className="space-y-4">
      {/* Material Name */}
      <div>
        <label
          htmlFor="spec-name"
          className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase"
        >
          {t.spec.materialName}
        </label>
        <input
          id="spec-name"
          type="text"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          className="mt-1.5 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-3 py-1.5 text-[13px] font-medium text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
        />
      </div>

      {/* Extracted Color Swatches */}
      <div>
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
            {t.spec.colorPalette}
          </span>
          <span className="text-[11px] text-[#5c5c58]">{metaDraft.primaryColor}</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {metaDraft.dominantHexes.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => copyHex(hex)}
              title={hex}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#eaeae7] bg-white px-2 py-1 font-mono text-[10.5px] text-[#141414] transition-colors hover:border-[#141414]"
            >
              <span
                className="h-2.5 w-2.5 rounded-full border border-black/15"
                style={{ backgroundColor: hex }}
              />
              <span>{copiedHex === hex ? t.spec.copied : hex}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Classification Grid */}
      <div className="grid grid-cols-2 gap-2.5 border-t border-[#eaeae7] pt-4">
        <div>
          <label className="text-[10.5px] font-medium text-[#8a8a84]">{t.spec.category}</label>
          <select
            value={metaDraft.category}
            onChange={(e) =>
              commitMeta({ ...metaDraft, category: e.target.value as MaterialCategory })
            }
            className="mt-1 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[12px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          >
            {MATERIAL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t.enums.categories[c]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10.5px] font-medium text-[#8a8a84]">{t.spec.colorFamily}</label>
          <select
            value={metaDraft.colorFamily}
            onChange={(e) =>
              commitMeta({ ...metaDraft, colorFamily: e.target.value as ColorFamily })
            }
            className="mt-1 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[12px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          >
            {COLOR_FAMILIES.map((cf) => (
              <option key={cf} value={cf}>
                {t.enums.colorFamilies[cf]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10.5px] font-medium text-[#8a8a84]">{t.spec.finish}</label>
          <select
            value={metaDraft.finish}
            onChange={(e) =>
              commitMeta({ ...metaDraft, finish: e.target.value as SurfaceFinish })
            }
            className="mt-1 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[12px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          >
            {SURFACE_FINISHES.map((f) => (
              <option key={f} value={f}>
                {t.enums.finishes[f]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10.5px] font-medium text-[#8a8a84]">{t.spec.pattern}</label>
          <input
            type="text"
            value={metaDraft.pattern}
            onChange={(e) => setMetaDraft({ ...metaDraft, pattern: e.target.value })}
            onBlur={() => commitMeta(metaDraft)}
            className="mt-1 w-full rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2 py-1.5 text-[12px] text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Tags */}
      <div className="border-t border-[#eaeae7] pt-4">
        <span className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
          {t.spec.semanticTags}
        </span>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {metaDraft.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full border border-[#eaeae7] bg-[#fafaf9] py-0.5 pr-1.5 pl-2 text-[11px] text-[#141414]"
            >
              <span>#{tag}</span>
              <button
                type="button"
                onClick={() =>
                  commitMeta({
                    ...metaDraft,
                    tags: metaDraft.tags.filter((tg) => tg !== tag),
                  })
                }
                className="rounded-full p-0.5 text-[#8a8a84] hover:bg-[#e6e6e3] hover:text-[#141414]"
                aria-label={tag}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>

        <form onSubmit={handleAddTag} className="mt-2.5 flex gap-1.5">
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder={t.spec.addTagPlaceholder}
            className="min-w-0 flex-1 rounded-lg border border-[#eaeae7] bg-[#fafaf9] px-2.5 py-1.5 text-[11.5px] text-[#141414] placeholder:text-[#8a8a84] focus:border-[#141414] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!tagInput.trim()}
            className="inline-flex items-center gap-1 rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#141414] hover:border-[#141414] disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            {t.spec.addBtn}
          </button>
        </form>
      </div>
    </div>
  );
}
