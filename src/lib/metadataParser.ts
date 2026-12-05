import {
  COLOR_FAMILIES,
  DEFAULT_MATERIAL_METADATA,
  MATERIAL_CATEGORIES,
  SURFACE_FINISHES,
  finishToDefaultRoughness,
  type ColorFamily,
  type MaterialCategory,
  type MaterialMetadata,
  type SurfaceFinish,
} from '../types/material';

export interface ParsedMetadataResult {
  suggestedName: string | null;
  metadata: MaterialMetadata;
  hadStructuredJson: boolean;
}

function matchCategory(raw: unknown): MaterialCategory {
  if (typeof raw !== 'string') return 'Other';
  const trimmed = raw.trim();
  const exact = MATERIAL_CATEGORIES.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  if (/(wood|oak|walnut|timber|veneer|plywood|ash|maple|teak|cedar|pine|plank|parquet)/.test(lower))
    return 'Wood';
  if (/(stone|marble|granite|travertine|limestone|slate|quartz|onyx|terrazzo|basalt|soapstone)/.test(lower))
    return 'Stone & Marble';
  if (/(fabric|textile|linen|cotton|wool|velvet|boucl|tweed|canvas|upholster|silk|weave|drapery|cloth)/.test(lower))
    return 'Fabric & Textile';
  if (/(tile|ceramic|porcelain|zellige|mosaic|terracotta|brick|subway|grout)/.test(lower))
    return 'Tile & Ceramic';
  if (/(metal|brass|bronze|steel|copper|aluminum|iron|chrome|nickel|gold|pewter)/.test(lower))
    return 'Metal';
  if (/(plaster|concrete|stucco|limewash|microcement|cement|mortar|tadelakt|venetian)/.test(lower))
    return 'Plaster & Concrete';
  if (/(wallpaper|wallcovering|grasscloth|mural)/.test(lower)) return 'Wallpaper';
  if (/(leather|suede|hide|nubuck|saddle)/.test(lower)) return 'Leather';
  if (/(carpet|rug|sisal|jute|kilim|berber)/.test(lower)) return 'Carpet & Rug';
  if (/(glass|fluted glass|frosted|mirror|acrylic)/.test(lower)) return 'Glass';
  return 'Other';
}

function matchColorFamily(raw: unknown, primaryColor?: string): ColorFamily {
  const combined = `${typeof raw === 'string' ? raw : ''} ${primaryColor ?? ''}`.trim();
  const exact = COLOR_FAMILIES.find(
    (c) => typeof raw === 'string' && c.toLowerCase() === raw.trim().toLowerCase()
  );
  if (exact) return exact;

  const lower = combined.toLowerCase();
  if (/(white|ivory|cream|alabaster|chalk|off-white|snow|ecru|pearl)/.test(lower))
    return 'Whites & Creams';
  if (/(beige|taupe|sand|oat|greige|linen|stone|bone|putty|champagne|warm neutral|buff|ecru)/.test(lower))
    return 'Warm Neutrals';
  if (/(gray|grey|silver|slate|pewter|ash|fog|mist|dove)/.test(lower)) return 'Cool Grays';
  if (/(brown|walnut|oak|chestnut|espresso|mahogany|amber|cognac|camel|tan|caramel|umber|wood)/.test(lower))
    return 'Browns & Woods';
  if (/(black|charcoal|obsidian|onyx|ebony|graphite|noir|jet)/.test(lower))
    return 'Blacks & Charcoals';
  if (/(green|sage|olive|emerald|forest|moss|eucalyptus|jade|celadon|pine)/.test(lower))
    return 'Greens';
  if (/(blue|navy|indigo|cobalt|denim|slate blue|teal|cerulean|petrol|sky)/.test(lower))
    return 'Blues';
  if (/(terracotta|red|rust|burgundy|wine|clay|coral|blush|rose|pink|brick|sienna)/.test(lower))
    return 'Terracotta & Reds';
  if (/(yellow|ochre|mustard|gold|honey|saffron|butter|marigold)/.test(lower))
    return 'Yellows & Ochres';
  if (/(brass|bronze|copper|metallic|chrome|nickel)/.test(lower)) return 'Metallics';
  if (/(multi|pattern|colorful|polychrome)/.test(lower)) return 'Multicolor';
  return 'Warm Neutrals';
}

function matchFinish(raw: unknown): SurfaceFinish {
  if (typeof raw !== 'string') return 'Matte';
  const trimmed = raw.trim();
  const exact = SURFACE_FINISHES.find((f) => f.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  if (/polish/.test(lower)) return 'Polished';
  if (/gloss/.test(lower)) return 'Glossy';
  if (/honed/.test(lower)) return 'Honed';
  if (/satin|semi-gloss|eggshell/.test(lower)) return 'Satin';
  if (/brush/.test(lower)) return 'Brushed';
  if (/wov|knit|boucl|loop/.test(lower)) return 'Woven';
  if (/textur|rough|flut|rib|emboss|raw/.test(lower)) return 'Textured';
  return 'Matte';
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  if (!text || !text.trim()) return null;

  // 1. Try ```json ... ``` fenced block first
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }

  // 2. Try first balanced outermost { ... }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeTags(raw: unknown, category: MaterialCategory, finish: SurfaceFinish, color: string): string[] {
  const set = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const cleaned = item.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim();
        if (cleaned.length >= 2 && cleaned.length <= 28) {
          set.add(cleaned);
        }
      }
    }
  }
  if (set.size < 2) {
    set.add(category.toLowerCase().split(' ')[0]);
    set.add(finish.toLowerCase());
    if (color) set.add(color.toLowerCase());
  }
  return Array.from(set).slice(0, 10);
}

export function parseMaterialMetadata(
  rawText: string,
  extractedHexes: string[] = []
): ParsedMetadataResult {
  const obj = extractJsonObject(rawText);
  if (!obj) {
    return {
      suggestedName: null,
      metadata: {
        ...DEFAULT_MATERIAL_METADATA,
        dominantHexes:
          extractedHexes.length > 0 ? extractedHexes : DEFAULT_MATERIAL_METADATA.dominantHexes,
      },
      hadStructuredJson: false,
    };
  }

  const suggestedName =
    typeof obj.suggestedName === 'string' && obj.suggestedName.trim().length > 0
      ? obj.suggestedName.trim().slice(0, 64)
      : null;

  const subMaterial =
    typeof obj.subMaterial === 'string' && obj.subMaterial.trim().length > 0
      ? obj.subMaterial.trim().slice(0, 48)
      : 'Architectural Surface';

  const category = matchCategory(obj.category ?? subMaterial);
  const primaryColor =
    typeof obj.primaryColor === 'string' && obj.primaryColor.trim().length > 0
      ? obj.primaryColor.trim().slice(0, 40)
      : 'Warm Neutral';
  const colorFamily = matchColorFamily(obj.colorFamily, primaryColor);
  const finish = matchFinish(obj.finish);
  const pattern =
    typeof obj.pattern === 'string' && obj.pattern.trim().length > 0
      ? obj.pattern.trim().slice(0, 40)
      : 'Subtle Texture';

  const rawScale = (obj.physicalScale as Record<string, unknown> | undefined) ?? {};
  const widthCm = Math.round(clampNumber(rawScale.widthCm, 5, 500, 60));
  const heightCm = Math.round(clampNumber(rawScale.heightCm, 5, 500, widthCm));

  const rawHints = (obj.renderHints as Record<string, unknown> | undefined) ?? {};
  const roughness = Number(
    clampNumber(rawHints.roughness, 0.02, 1.0, finishToDefaultRoughness(finish)).toFixed(2)
  );
  const reflectivity =
    rawHints.reflectivity === 'High' ||
    rawHints.reflectivity === 'Medium' ||
    rawHints.reflectivity === 'Low'
      ? rawHints.reflectivity
      : roughness < 0.25
        ? 'High'
        : roughness < 0.55
          ? 'Medium'
          : 'Low';

  const bumpStrength =
    rawHints.bumpStrength === 'None' ||
    rawHints.bumpStrength === 'Subtle' ||
    rawHints.bumpStrength === 'Moderate' ||
    rawHints.bumpStrength === 'Strong'
      ? rawHints.bumpStrength
      : 'Subtle';

  const notes =
    typeof rawHints.notes === 'string' && rawHints.notes.trim().length > 0
      ? rawHints.notes.trim().slice(0, 200)
      : undefined;

  const description =
    typeof obj.description === 'string' && obj.description.trim().length > 0
      ? obj.description.trim().slice(0, 240)
      : '';

  const tags = sanitizeTags(obj.tags, category, finish, primaryColor);

  return {
    suggestedName,
    hadStructuredJson: true,
    metadata: {
      category,
      subMaterial,
      primaryColor,
      colorFamily,
      dominantHexes:
        extractedHexes.length > 0 ? extractedHexes : DEFAULT_MATERIAL_METADATA.dominantHexes,
      finish,
      pattern,
      physicalScale: { widthCm, heightCm },
      renderHints: {
        roughness,
        reflectivity,
        bumpStrength,
        notes,
      },
      tags,
      description,
    },
  };
}
