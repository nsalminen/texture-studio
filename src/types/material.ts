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
  /** Real-world repeat width in centimeters (canonical unit; converted to in/mm in UI & exports). */
  widthCm: number;
  /** Real-world repeat height in centimeters. */
  heightCm: number;
}

export type ReliefSource = 'normal' | 'height' | 'both';

export interface RenderHints {
  /** Suggested V-Ray / Enscape roughness (0.0 mirror smooth to 1.0 fully matte). */
  roughness: number;
  reflectivity: 'Low' | 'Medium' | 'High';
  bumpStrength: 'None' | 'Subtle' | 'Moderate' | 'Strong';
  /** Dielectric (0.0) to bare metal (1.0); defaults to 0.0 when omitted. */
  metalness?: number;
  /** Tuned 3D relief intensity (0.0 to 1.5); defaults from bumpStrength when omitted. */
  reliefAmount?: number;
  /** Preferred relief map source ('normal' | 'height' | 'both'). */
  reliefSource?: ReliefSource;
  /** Dielectric index of refraction (1.10 to 2.00; default 1.50 = 50% Enscape Specular). */
  ior?: number;
  /** Clearcoat varnish / glaze layer (0.0 to 1.0; default 0.0). */
  clearcoat?: number;
  notes?: string;
}

export interface SurfaceFinishState {
  roughness: number;
  metalness: number;
  reliefAmount: number;
  reliefSource: ReliefSource;
  ior: number;
  clearcoat: number;
}

export function getDefaultReliefAmount(bumpStrength: RenderHints['bumpStrength']): number {
  switch (bumpStrength) {
    case 'None':
      return 0.25;
    case 'Subtle':
      return 0.45;
    case 'Moderate':
      return 0.65;
    case 'Strong':
      return 0.9;
  }
}

/**
 * Converts a dielectric Index of Refraction (IOR) into Enscape's Specular percentage
 * using Schlick/Fresnel normal reflectance: F0 = ((ior - 1) / (ior + 1))^2, mapped to 0..100%
 * over [0, 0.08] so standard architectural dielectric IOR 1.50 equals 50%.
 */
export function iorToEnscapeSpecularPercent(ior: number): number {
  const safeIor = Math.max(1.0, ior);
  const ratio = (safeIor - 1) / (safeIor + 1);
  const f0 = ratio * ratio;
  const normalized = Math.max(0, Math.min(1, f0 / 0.08));
  return Math.round(normalized * 100);
}

export function resolveSurfaceFinish(hints: RenderHints): SurfaceFinishState {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return {
    roughness: clamp(Number.isFinite(hints.roughness) ? hints.roughness : 0.65, 0.05, 1.0),
    metalness: clamp(typeof hints.metalness === 'number' && Number.isFinite(hints.metalness) ? hints.metalness : 0, 0, 1),
    reliefAmount: clamp(
      typeof hints.reliefAmount === 'number' && Number.isFinite(hints.reliefAmount)
        ? hints.reliefAmount
        : getDefaultReliefAmount(hints.bumpStrength),
      0,
      1.5
    ),
    reliefSource: hints.reliefSource ?? 'both',
    ior: clamp(typeof hints.ior === 'number' && Number.isFinite(hints.ior) ? hints.ior : 1.5, 1.1, 2.0),
    clearcoat: clamp(
      typeof hints.clearcoat === 'number' && Number.isFinite(hints.clearcoat) ? hints.clearcoat : 0,
      0,
      1
    ),
  };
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

export type TextureRotation = 0 | 90 | 180 | 270;

export function normalizeTextureRotation(deg?: number): TextureRotation {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0;
  const snapped = ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as TextureRotation;
  return snapped === 90 || snapped === 180 || snapped === 270 ? snapped : 0;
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
  /** Toroidal low-frequency lighting equalization: 0 to 100 (optional for legacy compatibility). */
  evenLighting?: number;
  /** Lossless clockwise quarter-turn rotation: 0 | 90 | 180 | 270 (optional for legacy compatibility). */
  rotation?: TextureRotation;
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  hue: 0,
  saturation: 0,
  brightness: 0,
  contrast: 0,
  warmth: 0,
  exposure: 0,
  evenLighting: 0,
  rotation: 0,
};

export function areAdjustmentsDefault(adj: ImageAdjustments): boolean {
  return (
    adj.hue === 0 &&
    adj.saturation === 0 &&
    adj.brightness === 0 &&
    adj.contrast === 0 &&
    adj.warmth === 0 &&
    adj.exposure === 0 &&
    (adj.evenLighting ?? 0) === 0 &&
    normalizeTextureRotation(adj.rotation) === 0
  );
}

export function areAdjustmentsEqual(a: ImageAdjustments, b: ImageAdjustments): boolean {
  return (
    a.hue === b.hue &&
    a.saturation === b.saturation &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.warmth === b.warmth &&
    a.exposure === b.exposure &&
    (a.evenLighting ?? 0) === (b.evenLighting ?? 0) &&
    normalizeTextureRotation(a.rotation) === normalizeTextureRotation(b.rotation)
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
  if ((adj.evenLighting ?? 0) > 0) parts.push(`Even ${adj.evenLighting}%`);
  const rot = normalizeTextureRotation(adj.rotation);
  if (rot !== 0) parts.push(`Rot ${rot}°`);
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
  | 'heal-seams'
  | 'expand'
  | 'variation';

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
