import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
  exportLibrarySnapshot,
  importLibrarySnapshot,
  type LibraryImportSummary,
} from './db';
import { blobToArrayBuffer, createThumbnailBlob } from './hash';
import type {
  ImageBlobRecord,
  MaterialRecord,
  MaterialVersionRecord,
  SourceImageRecord,
} from '../types/material';

interface ArchivedSourceMeta {
  id: string;
  width: number;
  height: number;
  mimeType: string;
  label: string;
  byteSize: number;
  createdAt: number;
  file: string;
}

interface ArchivedBlobMeta {
  id: string;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
  createdAt: number;
  file: string;
}

export interface LibraryArchiveManifest {
  schemaVersion: 1;
  app: 'texture-studio';
  exportedAt: number;
  materials: MaterialRecord[];
  versions: MaterialVersionRecord[];
  sourceImages: ArchivedSourceMeta[];
  imageBlobs: ArchivedBlobMeta[];
}

function mimeToExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('avif')) return 'avif';
  return 'png';
}

/**
 * Packs the entire Texture Studio library (materials, version history, PBR companion maps,
 * and attached reference photos) into a single deduplicated `.zip` archive Blob.
 */
export async function buildLibraryArchiveZipBlob(): Promise<{
  blob: Blob;
  materialCount: number;
  filename: string;
}> {
  const snapshot = await exportLibrarySnapshot();
  const entries: Zippable = {};

  const archivedSources: ArchivedSourceMeta[] = [];
  for (const src of snapshot.sourceImages) {
    const ext = mimeToExt(src.mimeType);
    const file = `sources/${src.id}.${ext}`;
    const bytes = new Uint8Array(await blobToArrayBuffer(src.blob));
    // Binary images are already compressed — store at level 0 for fast, low-memory exports
    entries[file] = [bytes, { level: 0 }];
    archivedSources.push({
      id: src.id,
      width: src.width,
      height: src.height,
      mimeType: src.mimeType,
      label: src.label,
      byteSize: src.byteSize,
      createdAt: src.createdAt,
      file,
    });
  }

  const archivedBlobs: ArchivedBlobMeta[] = [];
  for (const rec of snapshot.imageBlobs) {
    const ext = mimeToExt(rec.mimeType);
    const file = `blobs/${rec.id}.${ext}`;
    const bytes = new Uint8Array(await blobToArrayBuffer(rec.blob));
    entries[file] = [bytes, { level: 0 }];
    archivedBlobs.push({
      id: rec.id,
      width: rec.width,
      height: rec.height,
      mimeType: rec.mimeType,
      byteSize: rec.byteSize,
      createdAt: rec.createdAt,
      file,
    });
  }

  const manifest: LibraryArchiveManifest = {
    schemaVersion: 1,
    app: 'texture-studio',
    exportedAt: Date.now(),
    materials: snapshot.materials,
    versions: snapshot.versions,
    sourceImages: archivedSources,
    imageBlobs: archivedBlobs,
  };

  entries['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }];

  const zipped = zipSync(entries);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);

  const dateStamp = new Date().toISOString().slice(0, 10);
  return {
    blob: new Blob([copy], { type: 'application/zip' }),
    materialCount: snapshot.materials.length,
    filename: `texture-studio-library-${dateStamp}.zip`,
  };
}

/** Exports the entire library as a browser download `.zip` archive. */
export async function exportAllLibraryToZip(): Promise<{
  filename: string;
  materialCount: number;
}> {
  const { blob, filename, materialCount } = await buildLibraryArchiveZipBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename, materialCount };
}

/**
 * Imports and merges a Texture Studio library backup `.zip` archive into IndexedDB,
 * regenerating thumbnails cleanly and skipping already-present materials & blobs.
 */
export async function importLibraryArchiveZip(file: Blob): Promise<LibraryImportSummary> {
  const bytes = new Uint8Array(await blobToArrayBuffer(file));
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('Invalid ZIP archive.');
  }

  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) {
    throw new Error('Archive is missing manifest.json.');
  }

  let manifest: LibraryArchiveManifest;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes)) as LibraryArchiveManifest;
  } catch {
    throw new Error('Archive manifest.json is corrupted.');
  }

  if (
    manifest.app !== 'texture-studio' ||
    manifest.schemaVersion !== 1 ||
    !Array.isArray(manifest.materials) ||
    !Array.isArray(manifest.versions) ||
    !Array.isArray(manifest.imageBlobs) ||
    !Array.isArray(manifest.sourceImages)
  ) {
    throw new Error('Unsupported Texture Studio backup archive format.');
  }

  const sourceImages: SourceImageRecord[] = [];
  for (const meta of manifest.sourceImages) {
    const raw = files[meta.file];
    if (!raw) continue;
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const blob = new Blob([copy], { type: meta.mimeType || 'image/jpeg' });
    const thumbnailBlob = await createThumbnailBlob(blob, 360);
    sourceImages.push({
      id: meta.id,
      blob,
      thumbnailBlob,
      width: meta.width,
      height: meta.height,
      mimeType: meta.mimeType || 'image/jpeg',
      label: meta.label || 'Reference photo',
      byteSize: blob.size,
      createdAt: meta.createdAt || Date.now(),
    });
  }

  const imageBlobs: ImageBlobRecord[] = [];
  for (const meta of manifest.imageBlobs) {
    const raw = files[meta.file];
    if (!raw) continue;
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const blob = new Blob([copy], { type: meta.mimeType || 'image/png' });
    const thumbnailBlob = await createThumbnailBlob(blob, 420);
    imageBlobs.push({
      id: meta.id,
      blob,
      thumbnailBlob,
      width: meta.width,
      height: meta.height,
      mimeType: meta.mimeType || 'image/png',
      byteSize: blob.size,
      createdAt: meta.createdAt || Date.now(),
    });
  }

  return importLibrarySnapshot({
    materials: manifest.materials,
    versions: manifest.versions,
    imageBlobs,
    sourceImages,
  });
}
