import type { StudioThinkingLevel } from './settings';

export const MATERIAL_CATEGORIES = [
  'Wood',
  'Stone & Marble',
  'Fabric & Textile',
  'Tile & Ceramic',
  'Metal',
  'Plaster & Concrete',
  'Wallpaper',
  'Leather',
  'Carpet & Rug',
  'Glass',
  'Other',
] as const;

export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export const COLOR_FAMILIES = [
  'Whites & Creams',
  'Warm Neutrals',
  'Cool Grays',
  'Browns & Woods',
  'Blacks & Charcoals',
  'Greens',
  'Blues',
  'Terracotta & Reds',
  'Yellows & Ochres',
  'Metallics',
  'Multicolor',
] as const;

export type ColorFamily = (typeof COLOR_FAMILIES)[number];

export const COLOR_FAMILY_SWATCHES: Record<ColorFamily, string> = {
  'Whites & Creams': '#F5F2EB',
  'Warm Neutrals': '#D6C7B2',
  'Cool Grays': '#9DA3A8',
  'Browns & Woods': '#8B6244',
  'Blacks & Charcoals': '#2C2C2E',
  Greens: '#6B8269',
  Blues: '#5B7692',
  'Terracotta & Reds': '#B6634D',
  'Yellows & Ochres': '#C9A452',
  Metallics: '#B8A682',
  Multicolor: 'conic-gradient(#d4a373, #81b29a, #5b7692, #c97a63, #d4a373)',
};

export const SURFACE_FINISHES = [
  'Matte',
  'Honed',
  'Satin',
  'Polished',
  'Brushed',
  'Textured',
  'Woven',
  'Glossy',
] as const;

export type SurfaceFinish = (typeof SURFACE_FINISHES)[number];

export interface PhysicalScale {
  /** Real-world repeat width in centimeters (canonical unit; converted to in/mm in UI & .skm). */
  widthCm: number;
  /** Real-world repeat height in centimeters. */
  heightCm: number;
}

export interface RenderHints {
  /** Suggested V-Ray / Enscape roughness (0.0 mirror smooth to 1.0 fully matte). */
  roughness: number;
  reflectivity: 'Low' | 'Medium' | 'High';
  bumpStrength: 'None' | 'Subtle' | 'Moderate' | 'Strong';
  notes?: string;
}

export interface MaterialMetadata {
  category: MaterialCategory;
  subMaterial: string;
  primaryColor: string;
  colorFamily: ColorFamily;
  dominantHexes: string[];
  finish: SurfaceFinish;
  pattern: string;
  physicalScale: PhysicalScale;
  renderHints: RenderHints;
  tags: string[];
  description: string;
}

export interface SampleRegion {
  /** Normalized 0..1 coordinates relative to source image width/height. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SamplePoint {
  /** Normalized 0..1 click coordinate relative to source image width/height. */
  x: number;
  y: number;
  /** Optional bounding region dragged by the user around a patterned area. */
  region?: SampleRegion;
  /** Hex color sampled immediately under the click point. */
  sampledHex?: string;
}

export interface ImageAdjustments {
  /** Degrees: -180 to +180 */
  hue: number;
  /** Percent shift: -100 to +100 */
  saturation: number;
  /** Percent shift: -50 to +50 */
  brightness: number;
  /** Percent shift: -50 to +50 */
  contrast: number;
  /** Color temperature shift: -50 (cool) to +50 (warm) */
  warmth: number;
  /** Exposure compensation: -50 to +50 */
  exposure: number;
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  hue: 0,
  saturation: 0,
  brightness: 0,
  contrast: 0,
  warmth: 0,
  exposure: 0,
};

export function areAdjustmentsDefault(adj: ImageAdjustments): boolean {
  return (
    adj.hue === 0 &&
    adj.saturation === 0 &&
    adj.brightness === 0 &&
    adj.contrast === 0 &&
    adj.warmth === 0 &&
    adj.exposure === 0
  );
}

export function areAdjustmentsEqual(a: ImageAdjustments, b: ImageAdjustments): boolean {
  return (
    a.hue === b.hue &&
    a.saturation === b.saturation &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.warmth === b.warmth &&
    a.exposure === b.exposure
  );
}

export function summarizeAdjustments(adj: ImageAdjustments): string {
  const parts: string[] = [];
  if (adj.hue !== 0) parts.push(`Hue ${adj.hue > 0 ? '+' : ''}${adj.hue}°`);
  if (adj.saturation !== 0) parts.push(`Sat ${adj.saturation > 0 ? '+' : ''}${adj.saturation}`);
  if (adj.brightness !== 0) parts.push(`Bright ${adj.brightness > 0 ? '+' : ''}${adj.brightness}`);
  if (adj.contrast !== 0) parts.push(`Contrast ${adj.contrast > 0 ? '+' : ''}${adj.contrast}`);
  if (adj.warmth !== 0) parts.push(`Warmth ${adj.warmth > 0 ? '+' : ''}${adj.warmth}`);
  if (adj.exposure !== 0) parts.push(`Exp ${adj.exposure > 0 ? '+' : ''}${adj.exposure}`);
  return parts.length > 0 ? parts.join(' · ') : 'Default tone';
}

export interface GenerationParams {
  width: number;
  height: number;
  seamless: boolean;
  model: string;
  thinkingLevel?: StudioThinkingLevel;
  targetHex?: string;
}

export type VersionKind =
  | 'initial'
  | 'redo'
  | 'refine'
  | 'adjust'
  | 'duplicate'
  | 'recolor'
  | 'upscale'
  | 'heal-seams';

export interface SourceImageRecord {
  /** SHA-256 content hash of original image bytes (deduplication key). */
  id: string;
  blob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  mimeType: string;
  label: string;
  byteSize: number;
  createdAt: number;
}

export interface ImageBlobRecord {
  /** SHA-256 content hash of generated exact-resolution texture bytes. */
  id: string;
  blob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
  createdAt: number;
}

export interface MaterialRecord {
  id: string;
  name: string;
  sourceImageId: string | null;
  samplePoint: SamplePoint | null;
  activeVersionId: string;
  metadata: MaterialMetadata;
  duplicatedFromMaterialId?: string;
  duplicatedFromVersionId?: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export type AiPbrMapType = 'normal' | 'roughness' | 'height';
export type ExtraPbrMapType = 'metalness' | 'ao' | 'opacity';
export type PbrMapType = AiPbrMapType | ExtraPbrMapType;

export type PbrMapOrigin = 'ai' | 'imported';
export type PbrMapOrigins = Partial<Record<PbrMapType, PbrMapOrigin>>;

export interface PbrMapRefs {
  normalBlobId?: string;
  roughnessBlobId?: string;
  heightBlobId?: string;
  metalnessBlobId?: string;
  aoBlobId?: string;
  opacityBlobId?: string;
}

export function getPbrMapBlobIds(pbrMaps?: PbrMapRefs): string[] {
  if (!pbrMaps) return [];
  const ids: string[] = [];
  if (pbrMaps.normalBlobId) ids.push(pbrMaps.normalBlobId);
  if (pbrMaps.roughnessBlobId) ids.push(pbrMaps.roughnessBlobId);
  if (pbrMaps.heightBlobId) ids.push(pbrMaps.heightBlobId);
  if (pbrMaps.metalnessBlobId) ids.push(pbrMaps.metalnessBlobId);
  if (pbrMaps.aoBlobId) ids.push(pbrMaps.aoBlobId);
  if (pbrMaps.opacityBlobId) ids.push(pbrMaps.opacityBlobId);
  return ids;
}

export function getAllVersionBlobIds(version: MaterialVersionRecord): string[] {
  return [version.baseBlobId, ...getPbrMapBlobIds(version.pbrMaps)];
}

export interface MaterialVersionRecord {
  id: string;
  materialId: string;
  versionNumber: number;
  parentVersionId: string | null;
  kind: VersionKind;
  note: string;
  generationParams: GenerationParams;
  /** Content-addressed reference into `imageBlobs` (shared across duplicates & adjustments). */
  baseBlobId: string;
  /** Optional pixel-aligned PBR companion maps (also content-addressed in `imageBlobs`). */
  pbrMaps?: PbrMapRefs;
  /** Tracks whether each attached PBR map came from an imported pack or AI generation. */
  pbrMapOrigins?: PbrMapOrigins;
  adjustments: ImageAdjustments;
  createdAt: number;
  /** Timestamp of last mutation (tone adjustments or PBR map attachment); falls back to createdAt. */
  updatedAt?: number;
}

export interface TombstoneRecord {
  /** Composite key: `mat_<id>`, `ver_<id>`, or `src_<id>` */
  key: string;
  entityType: 'material' | 'version' | 'source';
  id: string;
  deletedAt: number;
}

export function makeTombstoneKey(
  entityType: 'material' | 'version' | 'source',
  id: string
): string {
  const prefix = entityType === 'material' ? 'mat' : entityType === 'version' ? 'ver' : 'src';
  return `${prefix}_${id}`;
}

export interface MaterialSummary {
  material: MaterialRecord;
  activeVersion: MaterialVersionRecord;
  versionCount: number;
  activeBlob: ImageBlobRecord | null;
  sourceImage: SourceImageRecord | null;
}

export interface StorageStats {
  materialCount: number;
  versionCount: number;
  uniqueSourceImageCount: number;
  uniqueTextureBlobCount: number;
  sourceBytesStored: number;
  textureBytesStored: number;
  totalBytesStored: number;
  /** Bytes avoided because source images and base blobs are shared by reference. */
  deduplicatedBytesSaved: number;
}

export const DEFAULT_MATERIAL_METADATA: MaterialMetadata = {
  category: 'Other',
  subMaterial: 'Architectural Surface',
  primaryColor: 'Neutral',
  colorFamily: 'Warm Neutrals',
  dominantHexes: ['#D6D3CD'],
  finish: 'Matte',
  pattern: 'Subtle Texture',
  physicalScale: { widthCm: 60, heightCm: 60 },
  renderHints: {
    roughness: 0.65,
    reflectivity: 'Low',
    bumpStrength: 'Subtle',
  },
  tags: ['architectural', 'diffuse'],
  description: '',
};

export function finishToDefaultRoughness(finish: SurfaceFinish): number {
  switch (finish) {
    case 'Glossy':
    case 'Polished':
      return 0.14;
    case 'Satin':
      return 0.36;
    case 'Brushed':
      return 0.42;
    case 'Honed':
      return 0.5;
    case 'Textured':
      return 0.72;
    case 'Woven':
      return 0.86;
    case 'Matte':
    default:
      return 0.82;
  }
}
