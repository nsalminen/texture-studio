import { createMaterialWithVersion, putSourceImage } from './db';
import { readImageDimensions } from './hash';
import { importPbrZipPack, type ImportedPbrMaterialResult } from './pbrZipImport';
import { classifyHexToColorFamily, extractDominantHexesFromBlob } from './textureResampler';
import {
  DEFAULT_MATERIAL_METADATA,
  type MaterialRecord,
  type MaterialVersionRecord,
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

export async function ingestLocalImage(file: File | Blob, labelOverride?: string): Promise<IngestResult> {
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
 * so interior designers can inspect tiling, preview on the 3D cube, tone-adjust,
 * export to SketchUp .skm, or refine with Nano Banana.
 */
export async function importExistingSwatch(
  file: File
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const { record: source } = await ingestLocalImage(file);
  const dominantHexes = await extractDominantHexesFromBlob(file, 5);
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const title = baseName
    ? baseName.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : 'Imported Texture Swatch';
  const colorFamily =
    dominantHexes.length > 0
      ? classifyHexToColorFamily(dominantHexes[0])
      : DEFAULT_MATERIAL_METADATA.colorFamily;

  const { material, version } = await createMaterialWithVersion({
    name: title,
    sourceImageId: source.id,
    samplePoint: { x: 0.5, y: 0.5, sampledHex: dominantHexes[0] },
    metadata: {
      ...DEFAULT_MATERIAL_METADATA,
      colorFamily,
      dominantHexes:
        dominantHexes.length > 0 ? dominantHexes : DEFAULT_MATERIAL_METADATA.dominantHexes,
      tags: ['imported', 'diffuse'],
    },
    textureBlob: file,
    generationParams: {
      width: source.width,
      height: source.height,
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
