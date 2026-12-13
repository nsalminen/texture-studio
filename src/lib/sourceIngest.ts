import { createMaterialWithVersion, putSourceImage } from './db';
import { readImageDimensions } from './hash';
import {
  importPbrZipPack,
  inferCategoryFromName,
  inferFinish,
  type ImportedPbrMaterialResult,
} from './pbrZipImport';
import { classifyHexToColorFamily, extractDominantHexesFromBlob } from './textureResampler';
import {
  DEFAULT_MATERIAL_METADATA,
  type MaterialRecord,
  type MaterialVersionRecord,
  type PhysicalScale,
  type SourceImageRecord,
} from '../types/material';

const MAX_UPLOAD_BYTES = 40 * 1024 * 1024; // 40 MB
const SUPPORTED_MIME_PREFIXES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
];

export interface IngestResult {
  record: SourceImageRecord;
  deduplicated: boolean;
}

async function validateLocalImage(file: File | Blob): Promise<{ width: number; height: number }> {
  if (file.size === 0) {
    throw new Error('The selected image file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 40 MB browser limit. Please use a smaller reference photo.');
  }

  const mime = file.type.toLowerCase();
  if (mime && !SUPPORTED_MIME_PREFIXES.some((allowed) => mime.startsWith(allowed))) {
    throw new Error(`Unsupported image format (${mime}). Use JPG, PNG, WebP, or AVIF.`);
  }

  const { width, height } = await readImageDimensions(file);
  if (width < 32 || height < 32) {
    throw new Error('Reference image is too small (minimum 32 × 32 px).');
  }
  return { width, height };
}

export async function ingestLocalImage(file: File | Blob, labelOverride?: string): Promise<IngestResult> {
  const { width, height } = await validateLocalImage(file);

  const label =
    labelOverride ||
    (file instanceof File && file.name ? file.name : `Pasted photo (${width}×${height})`);

  return putSourceImage({
    blob: file,
    width,
    height,
    label,
  });
}

export function extractImageFileFromClipboard(e: ClipboardEvent): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      return item.getAsFile();
    }
  }
  return null;
}

/**
 * Imports an existing diffuse texture image directly into the Material Library
 * so interior designers can inspect tiling, preview in 3D, tone-adjust, generate PBR maps,
 * export as a Material Pack (.zip), or refine with Nano Banana — without adding the texture
 * swatch into Create's Recent Reference Photos strip.
 */
export async function importExistingSwatch(
  file: File
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const { width, height } = await validateLocalImage(file);
  const dominantHexes = await extractDominantHexesFromBlob(file, 5);
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const title = baseName
    ? baseName.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : 'Imported Texture Swatch';
  const category = inferCategoryFromName(title);
  const roughness = category === 'Metal' ? 0.32 : 0.68;
  const finish = inferFinish(category, roughness);
  const defaultScale: PhysicalScale =
    category === 'Wood' || category === 'Stone & Marble' || category === 'Plaster & Concrete'
      ? { widthCm: 100, heightCm: 100 }
      : { widthCm: 60, heightCm: 60 };
  const colorFamily =
    dominantHexes.length > 0
      ? classifyHexToColorFamily(dominantHexes[0])
      : DEFAULT_MATERIAL_METADATA.colorFamily;

  const { material, version } = await createMaterialWithVersion({
    name: title,
    sourceImageId: null,
    samplePoint: null,
    metadata: {
      ...DEFAULT_MATERIAL_METADATA,
      category,
      subMaterial: title,
      primaryColor: dominantHexes[0] ?? DEFAULT_MATERIAL_METADATA.primaryColor,
      colorFamily,
      dominantHexes:
        dominantHexes.length > 0 ? dominantHexes : DEFAULT_MATERIAL_METADATA.dominantHexes,
      finish,
      physicalScale: defaultScale,
      renderHints: {
        ...DEFAULT_MATERIAL_METADATA.renderHints,
        roughness,
        reflectivity: roughness < 0.3 ? 'High' : roughness < 0.6 ? 'Medium' : 'Low',
      },
      tags: Array.from(
        new Set(['imported', 'diffuse', category.toLowerCase().split(/\s*&\s*/)[0]])
      ),
    },
    textureBlob: file,
    generationParams: {
      width,
      height,
      seamless: true,
      model: 'imported-swatch',
    },
    note: `Imported from ${file.name}`,
  });

  return { material, version };
}

/**
 * Unified Library material importer: routes `.zip` archives (ambientCG, Poly Haven,
 * Poliigon, or Texture Studio material packs) to the PBR zip importer, and plain
 * images to single-swatch import.
 */
export async function importMaterialFile(file: File): Promise<ImportedPbrMaterialResult[]> {
  const isZip =
    file.name.toLowerCase().endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed';

  if (isZip) {
    return importPbrZipPack(file);
  }

  const { material, version } = await importExistingSwatch(file);
  return [{ material, version, importedMapTypes: [] }];
}
