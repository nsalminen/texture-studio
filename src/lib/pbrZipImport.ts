import { strFromU8, unzipSync } from 'fflate';
import { createMaterialWithVersion, putImageBlob } from './db';
import { blobToArrayBuffer, loadImageFromBlob, readImageDimensions } from './hash';
import {
  classifyHexToColorFamily,
  extractDominantHexesFromBlob,
} from './textureResampler';
import {
  DEFAULT_MATERIAL_METADATA,
  type MaterialCategory,
  type MaterialMetadata,
  type MaterialRecord,
  type MaterialVersionRecord,
  type PbrMapOrigins,
  type PbrMapRefs,
  type PbrMapType,
  type PhysicalScale,
  type SurfaceFinish,
} from '../types/material';

export type PbrZipImportErrorCode = 'IS_LIBRARY_BACKUP' | 'NO_DIFFUSE_FOUND' | 'INVALID_ZIP';

export class PbrZipImportError extends Error {
  readonly code: PbrZipImportErrorCode;

  constructor(code: PbrZipImportErrorCode, message: string) {
    super(message);
    this.name = 'PbrZipImportError';
    this.code = code;
  }
}

export type MatchedZipChannel = 'diffuse' | PbrMapType;

export interface ClassifiedZipFile {
  channel: MatchedZipChannel;
  priority: number;
  needsNormalYFlip?: boolean;
  needsRoughnessInvert?: boolean;
}

export interface ParsedPbrZipGroup {
  name: string;
  folderKey: string;
  diffusePath: string;
  maps: Partial<
    Record<
      PbrMapType,
      {
        path: string;
        needsNormalYFlip?: boolean;
        needsRoughnessInvert?: boolean;
      }
    >
  >;
  renderSetupTxt?: string;
}

export interface ImportedPbrMaterialResult {
  material: MaterialRecord;
  version: MaterialVersionRecord;
  importedMapTypes: PbrMapType[];
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif)$/i;
const PREVIEW_TOKEN_RE = /^(preview|render|thumb|thumbnail|sphere|ball|icon|contact|sheet)$/i;

function extToMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/png';
}

function isIgnoredZipPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/');
  if (normalized.endsWith('/')) return true;
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg) continue;
    if (seg === '__MACOSX' || seg.startsWith('._') || seg === '.DS_Store') {
      return true;
    }
  }
  return false;
}

/**
 * Splits a filename stem (without extension) into lowercase alphanumeric tokens,
 * handling snake_case, kebab-case, spaces, and camelCase (e.g. `NormalGL` -> `normal`, `gl`).
 */
function tokenizeStem(filename: string): string[] {
  const base = filename.split('/').pop() ?? filename;
  const stem = base.replace(/\.[^.]+$/, '');
  const splitCamel = stem
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
  return splitCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Classifies a PBR texture filename across ambientCG, Poly Haven, Poliigon,
 * ShareTextures, Quixel, and Texture Studio naming conventions.
 */
export function classifyPbrFilename(filename: string): ClassifiedZipFile | null {
  if (!IMAGE_EXT_RE.test(filename)) return null;
  const tokens = tokenizeStem(filename);
  if (tokens.length === 0) return null;

  // Skip obvious preview renders (e.g. `preview.jpg`, `Fabric087_preview.png`)
  if (tokens.some((t) => PREVIEW_TOKEN_RE.test(t))) return null;

  // Skip packed multi-channel ARM/ORM textures (R=AO, G=Roughness, B=Metalness) unless standalone
  const joined = tokens.join('_');

  // Check compound tokens first (e.g. normal_gl, nor_gl, base_color, ambient_occlusion)
  if (
    /(^|_)(normal|nor|nrm|norm)_gl($|_)/.test(joined) ||
    tokens.includes('normalgl') ||
    tokens.includes('nrmgl')
  ) {
    return { channel: 'normal', priority: 3, needsNormalYFlip: false };
  }
  if (
    /(^|_)(normal|nor|nrm|norm)_dx($|_)/.test(joined) ||
    tokens.includes('normaldx') ||
    tokens.includes('nrmdx')
  ) {
    return { channel: 'normal', priority: 1, needsNormalYFlip: true };
  }
  if (
    /(^|_)(base_color|base_col|diffuse_color|albedo_color)($|_)/.test(joined) ||
    tokens.includes('basecolor')
  ) {
    return { channel: 'diffuse', priority: 3 };
  }
  if (/(^|_)(ambient_occlusion|ambientocclusion)($|_)/.test(joined)) {
    return { channel: 'ao', priority: 3 };
  }

  // Scan individual tokens (scan from the end since channel suffixes typically appear last)
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    if (tok === 'color' || tok === 'albedo' || tok === 'diffuse' || tok === 'col' || tok === 'diff' || tok === 'alb' || tok === 'bc') {
      return { channel: 'diffuse', priority: 2 };
    }
    if (tok === 'normal' || tok === 'nor' || tok === 'nrm' || tok === 'norm') {
      return { channel: 'normal', priority: 2, needsNormalYFlip: false };
    }
    if (tok === 'roughness' || tok === 'rough' || tok === 'rgh') {
      return { channel: 'roughness', priority: 2, needsRoughnessInvert: false };
    }
    if (tok === 'glossiness' || tok === 'gloss' || tok === 'gls') {
      return { channel: 'roughness', priority: 1, needsRoughnessInvert: true };
    }
    if (tok === 'displacement' || tok === 'disp') {
      return { channel: 'height', priority: 2 };
    }
    if (tok === 'height' || tok === 'hgt' || tok === 'bump' || tok === 'bmp') {
      return { channel: 'height', priority: 1 };
    }
    if (tok === 'metalness' || tok === 'metallic' || tok === 'metal' || tok === 'met') {
      // Guard against asset name prefixes like `Metal032_1K-JPG_Color.jpg` (only match if not the first token or if it's the channel suffix)
      if (i > 0 || tokens.length === 1) {
        return { channel: 'metalness', priority: 2 };
      }
    }
    if (tok === 'ao' || tok === 'occ' || tok === 'occlusion') {
      return { channel: 'ao', priority: 2 };
    }
    if (tok === 'opacity' || tok === 'alpha' || tok === 'mask' || tok === 'transparency' || tok === 'trans') {
      return { channel: 'opacity', priority: 2 };
    }
  }

  return null;
}

/**
 * Turns raw archive/folder stems like `Fabric087_1K-JPG.zip` or `WoodFloor051_2K-PNG`
 * into clean architectural material names (`Fabric 087`, `Wood Floor 051`).
 */
export function cleanMaterialPackTitle(raw: string): string {
  const withoutExt = raw.replace(/\.zip$/i, '').trim();
  const stripped = withoutExt
    .replace(/[_-]?(512px|1k|2k|3k|4k|8k)[_-]?(jpg|jpeg|png|webp|exr)?/gi, '')
    .replace(/[_-]?(jpg|jpeg|png|webp|pbr|seamless|v\d+)$/gi, '')
    .replace(/[_-]?\d{3,4}x\d{3,4}/gi, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-zA-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return 'Imported Material';
  return stripped.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function inferCategoryFromName(name: string): MaterialCategory {
  const lower = name.toLowerCase();
  if (/(fabric|cloth|linen|velvet|boucle|cotton|wool|denim|felt|canvas|textile|tweed|silk|knit|weave)/.test(lower)) {
    return 'Fabric & Textile';
  }
  if (/(wood|plank|oak|cedar|walnut|pine|maple|birch|ash|teak|parquet|timber|veneer|lumber|bark|bamboo)/.test(lower)) {
    return 'Wood';
  }
  if (/(marble|travertine|granite|slate|stone|rock|terrazzo|limestone|onyx|quartz|sandstone|basalt|pebble|gravel)/.test(lower)) {
    return 'Stone & Marble';
  }
  if (/(tile|brick|paving|ceramic|porcelain|mosaic|zellige|terracotta|cobble|flagstone)/.test(lower)) {
    return 'Tile & Ceramic';
  }
  if (/(metal|steel|brass|bronze|copper|gold|silver|iron|aluminum|chrome|foil|rust|diamond\s*plate|corrugated)/.test(lower)) {
    return 'Metal';
  }
  if (/(plaster|concrete|cement|stucco|asphalt|mortar|gypsum|limewash|clay)/.test(lower)) {
    return 'Plaster & Concrete';
  }
  if (/(leather|suede|hide)/.test(lower)) {
    return 'Leather';
  }
  if (/(carpet|rug|mat)/.test(lower)) {
    return 'Carpet & Rug';
  }
  if (/(wallpaper|wallcovering)/.test(lower)) {
    return 'Wallpaper';
  }
  if (/(glass|frosted|crystal)/.test(lower)) {
    return 'Glass';
  }
  return 'Other';
}

export function parsePhysicalScaleFromRenderSetup(txt?: string): PhysicalScale | null {
  if (!txt) return null;
  const cmMatch = /Centimeters:\s*([\d.]+)\s*[×x]\s*([\d.]+)\s*cm/i.exec(txt);
  if (!cmMatch) return null;
  const widthCm = Number(cmMatch[1]);
  const heightCm = Number(cmMatch[2]);
  if (Number.isFinite(widthCm) && Number.isFinite(heightCm) && widthCm > 0 && heightCm > 0) {
    return { widthCm, heightCm };
  }
  return null;
}

/**
 * Parses any `.zip` file table (ambientCG, Poly Haven, Poliigon, or Texture Studio
 * single/group `.zip` bundles) into one or more structured material groups.
 */
export function parsePbrZipEntries(
  entries: Record<string, Uint8Array>,
  zipFilename: string
): ParsedPbrZipGroup[] {
  // 1. Guard against importing a full Texture Studio library backup into the Material Library
  const manifestBytes = entries['manifest.json'];
  if (manifestBytes) {
    try {
      const parsed = JSON.parse(strFromU8(manifestBytes)) as { app?: string; schemaVersion?: number };
      if (parsed?.app === 'texture-studio') {
        throw new PbrZipImportError(
          'IS_LIBRARY_BACKUP',
          'This archive is a full Texture Studio library backup. Import it in Settings → Library Backup & Device Transfer.'
        );
      }
    } catch (err) {
      if (err instanceof PbrZipImportError) throw err;
    }
  }

  // 2. Group files by parent folder
  const folderFiles = new Map<string, string[]>();
  for (const rawPath of Object.keys(entries)) {
    if (isIgnoredZipPath(rawPath)) continue;
    const norm = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const lastSlash = norm.lastIndexOf('/');
    const folder = lastSlash >= 0 ? norm.slice(0, lastSlash) : '';
    const list = folderFiles.get(folder) ?? [];
    list.push(norm);
    folderFiles.set(folder, list);
  }

  const groups: ParsedPbrZipGroup[] = [];

  for (const [folderKey, paths] of folderFiles.entries()) {
    const bestByChannel = new Map<
      MatchedZipChannel,
      { path: string; priority: number; needsNormalYFlip?: boolean; needsRoughnessInvert?: boolean }
    >();
    const unclassifiedImages: string[] = [];
    let renderSetupPath: string | undefined;

    for (const path of paths) {
      const bare = path.split('/').pop() ?? path;
      if (bare.toLowerCase() === 'render-setup.txt') {
        renderSetupPath = path;
        continue;
      }
      if (!IMAGE_EXT_RE.test(bare)) continue;

      const match = classifyPbrFilename(bare);
      if (!match) {
        unclassifiedImages.push(path);
        continue;
      }

      const existing = bestByChannel.get(match.channel);
      if (!existing || match.priority > existing.priority) {
        bestByChannel.set(match.channel, {
          path,
          priority: match.priority,
          needsNormalYFlip: match.needsNormalYFlip,
          needsRoughnessInvert: match.needsRoughnessInvert,
        });
      }
    }

    let diffuse = bestByChannel.get('diffuse');

    // Fallback: if no explicit `_Color`/`_Albedo` exists, pick the largest non-preview image
    // ONLY when there are no other maps or the file isn't a small sphere preview icon
    if (!diffuse && unclassifiedImages.length > 0) {
      const nonPreview = unclassifiedImages.filter((p) => {
        const toks = tokenizeStem(p);
        return !toks.some((t) => PREVIEW_TOKEN_RE.test(t));
      });
      if (nonPreview.length > 0) {
        nonPreview.sort((a, b) => (entries[b]?.byteLength ?? 0) - (entries[a]?.byteLength ?? 0));
        diffuse = { path: nonPreview[0], priority: 0 };
      }
    }

    if (!diffuse) continue;

    const maps: ParsedPbrZipGroup['maps'] = {};
    const pbrKeys: PbrMapType[] = ['normal', 'roughness', 'height', 'metalness', 'ao', 'opacity'];
    for (const key of pbrKeys) {
      const found = bestByChannel.get(key);
      if (found) {
        maps[key] = {
          path: found.path,
          needsNormalYFlip: found.needsNormalYFlip,
          needsRoughnessInvert: found.needsRoughnessInvert,
        };
      }
    }

    const folderLeaf = folderKey ? folderKey.split('/').pop() ?? folderKey : '';
    const displayName = cleanMaterialPackTitle(folderLeaf || zipFilename);
    const renderSetupTxt = renderSetupPath ? strFromU8(entries[renderSetupPath]) : undefined;

    groups.push({
      name: displayName,
      folderKey,
      diffusePath: diffuse.path,
      maps,
      renderSetupTxt,
    });
  }

  return groups;
}

/**
 * Fast binary PNG/JPEG dimension reader with browser `Image` fallback (safe in both browser and Node).
 */
async function readImageDimensionsSafe(
  blob: Blob,
  bytes: Uint8Array
): Promise<{ width: number; height: number }> {
  // PNG IHDR header
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  // JPEG SOF0 / SOF2 header
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const h = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const w = (bytes[offset + 7] << 8) | bytes[offset + 8];
        if (w > 0 && h > 0) return { width: w, height: h };
        break;
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  if (
    typeof Image !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    (typeof navigator === 'undefined' || !/jsdom/i.test(navigator.userAgent))
  ) {
    try {
      return await readImageDimensions(blob);
    } catch {
      // Fall through
    }
  }

  return { width: 1024, height: 1024 };
}

async function transformMapBlobInBrowser(
  blob: Blob,
  mode: 'flip-normal-y' | 'invert-grayscale'
): Promise<Blob> {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  ) {
    return blob;
  }

  try {
    const img = await loadImageFromBlob(blob);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return blob;
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    if (mode === 'flip-normal-y') {
      for (let i = 0; i < data.length; i += 4) {
        data[i + 1] = 255 - data[i + 1];
      }
    } else {
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
        const inv = 255 - lum;
        data[i] = inv;
        data[i + 1] = inv;
        data[i + 2] = inv;
        data[i + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return out ?? blob;
  } catch {
    return blob;
  }
}

async function measureMeanRoughness(blob: Blob): Promise<number | null> {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  ) {
    return null;
  }
  try {
    const img = await loadImageFromBlob(blob);
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    let sum = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    const avg = sum / Math.max(1, count) / 255;
    return Number(Math.max(0.08, Math.min(0.95, avg)).toFixed(2));
  } catch {
    return null;
  }
}

function inferFinish(category: MaterialCategory, roughness: number): SurfaceFinish {
  if (category === 'Fabric & Textile' || category === 'Carpet & Rug') return 'Woven';
  if (category === 'Metal') return roughness < 0.25 ? 'Polished' : 'Brushed';
  if (roughness < 0.22) return 'Polished';
  if (roughness < 0.45) return 'Satin';
  if (roughness < 0.65) return 'Honed';
  return 'Matte';
}

function bytesToBlob(bytes: Uint8Array, mimeType: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mimeType });
}

/**
 * Imports one or more PBR material packs from a `.zip` file (ambientCG, Poly Haven,
 * Poliigon, or Texture Studio's own exported single/group `.zip` archives) directly
 * into IndexedDB with all predefined PBR maps preserved losslessly and marked `'imported'`.
 */
export async function importPbrZipPack(file: File | Blob, filenameOverride?: string): Promise<ImportedPbrMaterialResult[]> {
  const filename =
    filenameOverride || (file instanceof File && file.name ? file.name : 'material-pack.zip');

  let entries: Record<string, Uint8Array>;
  try {
    const buffer = await blobToArrayBuffer(file);
    entries = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new PbrZipImportError('INVALID_ZIP', 'Could not read the selected .zip archive.');
  }

  const groups = parsePbrZipEntries(entries, filename);
  if (groups.length === 0) {
    throw new PbrZipImportError(
      'NO_DIFFUSE_FOUND',
      'No Color / Albedo / Diffuse texture image was found inside this .zip file.'
    );
  }

  const imported: ImportedPbrMaterialResult[] = [];

  for (const group of groups) {
    const diffuseBytes = entries[group.diffusePath];
    const diffuseMime = extToMime(group.diffusePath);
    const diffuseBlob = bytesToBlob(diffuseBytes, diffuseMime);
    const diffuseDims = await readImageDimensionsSafe(diffuseBlob, diffuseBytes);

    const pbrMaps: PbrMapRefs = {};
    const pbrMapOrigins: PbrMapOrigins = {};
    const importedMapTypes: PbrMapType[] = [];
    let roughnessBlobForStats: Blob | null = null;

    const mapKeys: PbrMapType[] = ['normal', 'roughness', 'height', 'metalness', 'ao', 'opacity'];
    for (const key of mapKeys) {
      const spec = group.maps[key];
      if (!spec) continue;
      const mapBytes = entries[spec.path];
      if (!mapBytes || mapBytes.byteLength === 0) continue;

      let mapBlob = bytesToBlob(mapBytes, extToMime(spec.path));
      if (key === 'normal' && spec.needsNormalYFlip) {
        mapBlob = await transformMapBlobInBrowser(mapBlob, 'flip-normal-y');
      } else if (key === 'roughness' && spec.needsRoughnessInvert) {
        mapBlob = await transformMapBlobInBrowser(mapBlob, 'invert-grayscale');
      }

      if (key === 'roughness') {
        roughnessBlobForStats = mapBlob;
      }

      const mapDims = await readImageDimensionsSafe(mapBlob, mapBytes);
      const { record } = await putImageBlob({
        blob: mapBlob,
        width: mapDims.width,
        height: mapDims.height,
      });

      if (key === 'normal') pbrMaps.normalBlobId = record.id;
      else if (key === 'roughness') pbrMaps.roughnessBlobId = record.id;
      else if (key === 'height') pbrMaps.heightBlobId = record.id;
      else if (key === 'metalness') pbrMaps.metalnessBlobId = record.id;
      else if (key === 'ao') pbrMaps.aoBlobId = record.id;
      else if (key === 'opacity') pbrMaps.opacityBlobId = record.id;

      pbrMapOrigins[key] = 'imported';
      importedMapTypes.push(key);
    }

    const dominantHexes = await extractDominantHexesFromBlob(diffuseBlob, 5);
    const category = inferCategoryFromName(group.name);
    const measuredRoughness = roughnessBlobForStats
      ? await measureMeanRoughness(roughnessBlobForStats)
      : null;
    const roughness = measuredRoughness ?? (category === 'Metal' ? 0.32 : 0.68);
    const finish = inferFinish(category, roughness);
    const colorFamily =
      dominantHexes.length > 0
        ? classifyHexToColorFamily(dominantHexes[0])
        : DEFAULT_MATERIAL_METADATA.colorFamily;
    const parsedScale = parsePhysicalScaleFromRenderSetup(group.renderSetupTxt);
    const defaultScale: PhysicalScale =
      category === 'Wood' || category === 'Stone & Marble' || category === 'Plaster & Concrete'
        ? { widthCm: 100, heightCm: 100 }
        : { widthCm: 60, heightCm: 60 };

    const tags = Array.from(
      new Set([
        'imported',
        ...(importedMapTypes.length > 0 ? ['pbr'] : []),
        category.toLowerCase().split(/\s*&\s*/)[0],
      ])
    );

    const metadata: MaterialMetadata = {
      ...DEFAULT_MATERIAL_METADATA,
      category,
      subMaterial: group.name,
      primaryColor: dominantHexes[0] ?? DEFAULT_MATERIAL_METADATA.primaryColor,
      colorFamily,
      dominantHexes:
        dominantHexes.length > 0 ? dominantHexes : DEFAULT_MATERIAL_METADATA.dominantHexes,
      finish,
      pattern: 'Seamless PBR Pack',
      physicalScale: parsedScale ?? defaultScale,
      renderHints: {
        roughness,
        reflectivity: roughness < 0.3 ? 'High' : roughness < 0.6 ? 'Medium' : 'Low',
        bumpStrength: pbrMaps.normalBlobId || pbrMaps.heightBlobId ? 'Moderate' : 'Subtle',
      },
      tags,
      description:
        importedMapTypes.length > 0
          ? `Imported PBR material pack with ${importedMapTypes.length} predefined companion maps.`
          : `Imported material texture from ${filename}.`,
    };

    const { material, version } = await createMaterialWithVersion({
      name: group.name,
      // Do not attach imported PBR packs to Create's "Recent Reference Photos" strip
      sourceImageId: null,
      samplePoint: null,
      metadata,
      textureBlob: diffuseBlob,
      pbrMaps,
      pbrMapOrigins,
      generationParams: {
        width: diffuseDims.width,
        height: diffuseDims.height,
        seamless: true,
        model: 'imported-pbr-zip',
      },
      note: `Imported from ${filename}`,
    });

    imported.push({ material, version, importedMapTypes });
  }

  return imported;
}
