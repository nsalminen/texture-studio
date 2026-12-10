import {
  applySyncMerge,
  exportSyncState,
  type SyncMergeDelta,
} from '../db';
import { blobToArrayBuffer, createThumbnailBlob, readImageDimensions } from '../hash';
import {
  getAllVersionBlobIds,
  makeTombstoneKey,
  type ImageBlobRecord,
  type MaterialRecord,
  type MaterialVersionRecord,
  type SourceImageRecord,
  type TombstoneRecord,
} from '../../types/material';
import {
  SyncError,
  type LibraryMarkerFile,
  type SyncFileEntry,
  type SyncResult,
  type SyncTarget,
} from './syncTypes';

export const LIBRARY_MARKER_FILENAME = 'library.meta.json';

const IGNORED_OS_FILES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '.localized',
  'icon\r',
  '.spotlight-v100',
  '.fseventsd',
  '.trashes',
  '.tmp.drivedownload',
  '.tmp.driveupload',
]);

const KNOWN_SYNC_DIRS = new Set(['blobs', 'sources', 'materials', 'versions', 'tombstones']);

interface RemoteSourceMeta {
  id: string;
  label: string;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
  createdAt: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeJson(data: unknown): Uint8Array {
  return textEncoder.encode(JSON.stringify(data, null, 2));
}

function decodeJson<T>(bytes: Uint8Array | null): T | null {
  if (!bytes || bytes.byteLength === 0) return null;
  try {
    return JSON.parse(textDecoder.decode(bytes)) as T;
  } catch {
    return null;
  }
}

function mimeToExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('avif')) return 'avif';
  return 'png';
}

function extToMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/png';
}

function parseImageEntryId(filename: string): { id: string; ext: string } | null {
  const match = /^([a-f0-9]{16,128}|[a-zA-Z0-9_-]+)\.(png|jpg|jpeg|webp|avif)$/i.exec(filename);
  if (!match) return null;
  return { id: match[1], ext: match[2].toLowerCase() };
}

function isIgnoredOsEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return IGNORED_OS_FILES.has(lower) || lower.startsWith('._');
}

function versionUpdatedAt(v: MaterialVersionRecord): number {
  return v.updatedAt ?? v.createdAt;
}

/**
 * Lightweight PNG header parser for Node / headless test environments where DOM `Image`
 * isn't available; uses native browser `readImageDimensions` when running in a browser.
 */
async function readImageDimensionsSafe(
  blob: Blob,
  bytes: Uint8Array,
  fallbackWidth = 1024,
  fallbackHeight = 1024
): Promise<{ width: number; height: number }> {
  // Fast PNG IHDR check (works in both browser and Node with zero decode overhead)
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) {
      return { width, height };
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
      // Fall through to fallback
    }
  }

  return { width: fallbackWidth, height: fallbackHeight };
}

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Verifies that the target folder is either an existing Texture Studio Library folder
 * or an empty folder (ignoring OS hidden metadata files like `.DS_Store`), initializing
 * `library.meta.json` if empty. Refuses unrelated non-empty folders to prevent accidental clutter.
 */
export async function validateOrInitializeTarget(target: SyncTarget): Promise<LibraryMarkerFile> {
  const existingBytes = await target.readBytes(LIBRARY_MARKER_FILENAME);
  if (existingBytes) {
    const marker = decodeJson<LibraryMarkerFile>(existingBytes);
    if (!marker || marker.app !== 'texture-studio' || marker.schemaVersion !== 1) {
      throw new SyncError(
        'INVALID_LIBRARY_MARKER',
        'This folder contains an unrecognized library.meta.json file.'
      );
    }
    return marker;
  }

  const rootEntries = await target.listRoot();
  const unexpectedEntries = rootEntries.filter(
    (entry) =>
      !isIgnoredOsEntry(entry.name) &&
      !(entry.kind === 'directory' && KNOWN_SYNC_DIRS.has(entry.name))
  );

  if (unexpectedEntries.length > 0) {
    throw new SyncError(
      'FOLDER_NOT_EMPTY',
      'Please choose an empty folder or an existing Texture Studio Library folder.'
    );
  }

  const marker: LibraryMarkerFile = {
    schemaVersion: 1,
    app: 'texture-studio',
    createdAt: Date.now(),
  };
  await target.writeBytes(LIBRARY_MARKER_FILENAME, encodeJson(marker), 'application/json');
  return marker;
}

/**
 * Conflict-safe, incremental two-way sync between IndexedDB and any `SyncTarget`.
 *
 * Guarantees:
 * - Content-addressed binary files (`blobs/`, `sources/`) are write-once and never overwritten.
 * - Per-entity JSON files (`materials/<id>.json`, `versions/<id>.json`) merge deterministically
 *   by `updatedAt`, preventing cloud-folder conflict copies on disjoint edits.
 * - Deletions propagate via `tombstones/` so deleted materials never resurrect from another device.
 * - Blobs/sources are always written BEFORE referencing JSON records so partial syncs never dangle.
 */
export async function runTwoWaySync(target: SyncTarget): Promise<SyncResult> {
  await validateOrInitializeTarget(target);

  const local = await exportSyncState();

  const [
    remoteTombEntries,
    remoteMatEntries,
    remoteVerEntries,
    remoteBlobEntries,
    remoteSourceEntries,
  ] = await Promise.all([
    target.listDir('tombstones'),
    target.listDir('materials'),
    target.listDir('versions'),
    target.listDir('blobs'),
    target.listDir('sources'),
  ]);

  // Index local records
  const localMatMap = new Map(local.materials.map((m) => [m.id, m]));
  const localVerMap = new Map(local.versions.map((v) => [v.id, v]));
  const localBlobMap = new Map(local.imageBlobs.map((b) => [b.id, b]));
  const localSourceMap = new Map(local.sourceImages.map((s) => [s.id, s]));
  const localTombMap = new Map(local.tombstones.map((t) => [t.key, t]));

  // Index remote binary listings by SHA-256 ID
  const remoteBlobFileById = new Map<string, SyncFileEntry>();
  for (const entry of remoteBlobEntries) {
    const parsed = parseImageEntryId(entry.name);
    if (parsed && !remoteBlobFileById.has(parsed.id)) {
      remoteBlobFileById.set(parsed.id, entry);
    }
  }

  const remoteSourceFileById = new Map<string, SyncFileEntry>();
  const remoteSourceMetaFileById = new Map<string, SyncFileEntry>();
  for (const entry of remoteSourceEntries) {
    if (entry.name.endsWith('.meta.json')) {
      const id = entry.name.slice(0, -'.meta.json'.length);
      if (id) remoteSourceMetaFileById.set(id, entry);
      continue;
    }
    const parsed = parseImageEntryId(entry.name);
    if (parsed && !remoteSourceFileById.has(parsed.id)) {
      remoteSourceFileById.set(parsed.id, entry);
    }
  }

  // 1. Read & merge tombstones
  const remoteTombJsonEntries = remoteTombEntries.filter((e) => e.name.endsWith('.json'));
  const remoteTombList = await mapConcurrent(remoteTombJsonEntries, 16, async (entry) => {
    const bytes = await target.readBytes(entry.path);
    const parsed = decodeJson<TombstoneRecord>(bytes);
    if (!parsed || !parsed.key || !parsed.id || typeof parsed.deletedAt !== 'number') return null;
    // Ignore cloud conflict duplicate filenames where filename doesn't match key
    if (entry.name !== `${parsed.key}.json`) return null;
    return parsed;
  });

  const remoteTombMap = new Map<string, TombstoneRecord>();
  for (const t of remoteTombList) {
    if (t) remoteTombMap.set(t.key, t);
  }

  const mergedTombMap = new Map<string, TombstoneRecord>();
  const putTombstones: TombstoneRecord[] = [];
  const pushTombstones: TombstoneRecord[] = [];

  const allTombKeys = new Set([...localTombMap.keys(), ...remoteTombMap.keys()]);
  for (const key of allTombKeys) {
    const lTomb = localTombMap.get(key);
    const rTomb = remoteTombMap.get(key);
    if (lTomb && rTomb) {
      if (rTomb.deletedAt > lTomb.deletedAt) {
        mergedTombMap.set(key, rTomb);
        putTombstones.push(rTomb);
      } else if (lTomb.deletedAt > rTomb.deletedAt) {
        mergedTombMap.set(key, lTomb);
        pushTombstones.push(lTomb);
      } else {
        mergedTombMap.set(key, lTomb);
      }
    } else if (rTomb) {
      mergedTombMap.set(key, rTomb);
      putTombstones.push(rTomb);
    } else if (lTomb) {
      mergedTombMap.set(key, lTomb);
      pushTombstones.push(lTomb);
    }
  }

  // 2. Read remote versions & materials JSON (skip non-matching conflict duplicates cleanly)
  const remoteVerJsonEntries = remoteVerEntries.filter((e) => e.name.endsWith('.json'));
  const remoteVerList = await mapConcurrent(remoteVerJsonEntries, 16, async (entry) => {
    const bytes = await target.readBytes(entry.path);
    const parsed = decodeJson<MaterialVersionRecord>(bytes);
    if (!parsed || !parsed.id || !parsed.materialId || !parsed.baseBlobId) return null;
    if (entry.name !== `${parsed.id}.json`) return null;
    return parsed;
  });
  const remoteVerMap = new Map<string, MaterialVersionRecord>();
  for (const v of remoteVerList) {
    if (v) remoteVerMap.set(v.id, v);
  }

  const remoteMatJsonEntries = remoteMatEntries.filter((e) => e.name.endsWith('.json'));
  const remoteMatList = await mapConcurrent(remoteMatJsonEntries, 16, async (entry) => {
    const bytes = await target.readBytes(entry.path);
    const parsed = decodeJson<MaterialRecord>(bytes);
    if (!parsed || !parsed.id || !parsed.activeVersionId) return null;
    if (entry.name !== `${parsed.id}.json`) return null;
    return parsed;
  });
  const remoteMatMap = new Map<string, MaterialRecord>();
  for (const m of remoteMatList) {
    if (m) remoteMatMap.set(m.id, m);
  }

  // 3. Diff versions
  const candidatePullVersions: MaterialVersionRecord[] = [];
  const pushVersions: MaterialVersionRecord[] = [];
  const deleteLocalVersionIds: string[] = [];
  const deleteRemotePaths: string[] = [];

  const allVerIds = new Set([...localVerMap.keys(), ...remoteVerMap.keys()]);
  for (const verId of allVerIds) {
    const lVer = localVerMap.get(verId);
    const rVer = remoteVerMap.get(verId);
    const materialId = (lVer ?? rVer)!.materialId;

    const verDelAt = mergedTombMap.get(makeTombstoneKey('version', verId))?.deletedAt ?? -1;
    const matDelAt = mergedTombMap.get(makeTombstoneKey('material', materialId))?.deletedAt ?? -1;
    const delAt = Math.max(verDelAt, matDelAt);

    const lTs = lVer ? versionUpdatedAt(lVer) : -1;
    const rTs = rVer ? versionUpdatedAt(rVer) : -1;
    const maxTs = Math.max(lTs, rTs);

    if (delAt >= maxTs) {
      if (lVer) deleteLocalVersionIds.push(verId);
      if (rVer) deleteRemotePaths.push(`versions/${verId}.json`);
      continue;
    }

    if (rVer && rTs > lTs) {
      candidatePullVersions.push(rVer);
    } else if (lVer && lTs > rTs) {
      pushVersions.push(lVer);
    }
  }

  // 4. Diff materials
  const candidatePullMaterials: MaterialRecord[] = [];
  const pushMaterials: MaterialRecord[] = [];
  const deleteLocalMaterialIds: string[] = [];
  let deletedRemoteMaterials = 0;

  const allMatIds = new Set([...localMatMap.keys(), ...remoteMatMap.keys()]);
  for (const matId of allMatIds) {
    const lMat = localMatMap.get(matId);
    const rMat = remoteMatMap.get(matId);

    const delAt = mergedTombMap.get(makeTombstoneKey('material', matId))?.deletedAt ?? -1;
    const lTs = lMat ? lMat.updatedAt : -1;
    const rTs = rMat ? rMat.updatedAt : -1;
    const maxTs = Math.max(lTs, rTs);

    if (delAt >= maxTs) {
      if (lMat) deleteLocalMaterialIds.push(matId);
      if (rMat) {
        deleteRemotePaths.push(`materials/${matId}.json`);
        deletedRemoteMaterials++;
      }
      continue;
    }

    if (rMat && rTs > lTs) {
      candidatePullMaterials.push(rMat);
    } else if (lMat && lTs > rTs) {
      pushMaterials.push(lMat);
    }
  }

  // 5. Determine which remote blobs must be pulled for incoming versions
  const neededPullBlobDims = new Map<string, { w: number; h: number; createdAt: number }>();
  for (const ver of candidatePullVersions) {
    for (const blobId of getAllVersionBlobIds(ver)) {
      if (!localBlobMap.has(blobId) && !neededPullBlobDims.has(blobId)) {
        neededPullBlobDims.set(blobId, {
          w: ver.generationParams.width || 1024,
          h: ver.generationParams.height || 1024,
          createdAt: ver.createdAt,
        });
      }
    }
  }

  const pulledBlobRecords: ImageBlobRecord[] = [];
  const availableBlobIds = new Set(localBlobMap.keys());

  await mapConcurrent(Array.from(neededPullBlobDims.entries()), 4, async ([blobId, hint]) => {
    const entry = remoteBlobFileById.get(blobId);
    if (!entry) return; // Remote cloud sync might still be uploading this binary; retry next pass
    const bytes = await target.readBytes(entry.path);
    if (!bytes || bytes.byteLength === 0) return;

    const mimeType = extToMime(entry.name);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType });
    const dims = await readImageDimensionsSafe(blob, copy, hint.w, hint.h);
    const thumbnailBlob = await createThumbnailBlob(blob, 420);

    pulledBlobRecords.push({
      id: blobId,
      blob,
      thumbnailBlob,
      width: dims.width,
      height: dims.height,
      mimeType,
      byteSize: blob.size,
      createdAt: hint.createdAt,
    });
    availableBlobIds.add(blobId);
  });

  // Only commit pulled versions once their base + PBR blobs are available locally
  const readyPullVersions = candidatePullVersions.filter((v) =>
    getAllVersionBlobIds(v).every((blobId) => availableBlobIds.has(blobId))
  );
  const readyPullVersionIds = new Set(readyPullVersions.map((v) => v.id));
  const candidatePullVersionIds = new Set(candidatePullVersions.map((v) => v.id));

  // Track which materials will have at least one valid version after merge
  const survivingVersionIdsByMat = new Map<string, Set<string>>();
  for (const v of local.versions) {
    if (deleteLocalVersionIds.includes(v.id)) continue;
    const set = survivingVersionIdsByMat.get(v.materialId) ?? new Set<string>();
    set.add(v.id);
    survivingVersionIdsByMat.set(v.materialId, set);
  }
  for (const v of readyPullVersions) {
    const set = survivingVersionIdsByMat.get(v.materialId) ?? new Set<string>();
    set.add(v.id);
    survivingVersionIdsByMat.set(v.materialId, set);
  }

  const readyPullMaterials = candidatePullMaterials.filter((m) => {
    const vers = survivingVersionIdsByMat.get(m.id);
    if (!vers || vers.size === 0) return false;
    // Defer updating the material if its active version's binary is still syncing from cloud storage
    if (
      candidatePullVersionIds.has(m.activeVersionId) &&
      !readyPullVersionIds.has(m.activeVersionId)
    ) {
      return false;
    }
    return true;
  });

  // 6. Sync source images (both material-referenced AND standalone uploaded reference photos)
  const referencedSurvivingSourceIds = new Set<string>();
  for (const m of local.materials) {
    if (!deleteLocalMaterialIds.includes(m.id) && m.sourceImageId) {
      referencedSurvivingSourceIds.add(m.sourceImageId);
    }
  }
  for (const m of readyPullMaterials) {
    if (m.sourceImageId) referencedSurvivingSourceIds.add(m.sourceImageId);
  }

  const deleteLocalSourceIds: string[] = [];
  const neededPullSourceIds = new Set<string>();
  const pushSourceRecords: SourceImageRecord[] = [];

  const allSourceIds = new Set([...localSourceMap.keys(), ...remoteSourceFileById.keys()]);
  for (const srcId of allSourceIds) {
    const lSrc = localSourceMap.get(srcId);
    const rEntry = remoteSourceFileById.get(srcId);
    const delAt = mergedTombMap.get(makeTombstoneKey('source', srcId))?.deletedAt ?? -1;
    const isReferencedBySurvivingMat = referencedSurvivingSourceIds.has(srcId);

    if (lSrc) {
      if (!isReferencedBySurvivingMat && delAt >= lSrc.createdAt) {
        deleteLocalSourceIds.push(srcId);
        if (rEntry) {
          deleteRemotePaths.push(rEntry.path);
          const metaEntry = remoteSourceMetaFileById.get(srcId);
          if (metaEntry) deleteRemotePaths.push(metaEntry.path);
        }
      } else if (!rEntry || !remoteSourceMetaFileById.has(srcId)) {
        pushSourceRecords.push(lSrc);
      }
    } else if (rEntry) {
      // Pull if referenced by a surviving material OR not superseded by a tombstone
      if (isReferencedBySurvivingMat || delAt < 0) {
        neededPullSourceIds.add(srcId);
      } else {
        // Check remote meta createdAt against tombstone in case it was re-uploaded newer
        const metaEntry = remoteSourceMetaFileById.get(srcId);
        const meta = metaEntry ? decodeJson<RemoteSourceMeta>(await target.readBytes(metaEntry.path)) : null;
        if (meta && meta.createdAt > delAt) {
          neededPullSourceIds.add(srcId);
        } else {
          deleteRemotePaths.push(rEntry.path);
          if (metaEntry) deleteRemotePaths.push(metaEntry.path);
        }
      }
    }
  }

  const pulledSourceRecords: SourceImageRecord[] = [];
  await mapConcurrent(Array.from(neededPullSourceIds), 4, async (srcId) => {
    const entry = remoteSourceFileById.get(srcId);
    if (!entry) return;
    const bytes = await target.readBytes(entry.path);
    if (!bytes || bytes.byteLength === 0) return;

    const metaEntry = remoteSourceMetaFileById.get(srcId);
    const meta = metaEntry
      ? decodeJson<RemoteSourceMeta>(await target.readBytes(metaEntry.path))
      : null;

    const mimeType = meta?.mimeType || extToMime(entry.name);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType });
    const dims =
      meta && meta.width > 0 && meta.height > 0
        ? { width: meta.width, height: meta.height }
        : await readImageDimensionsSafe(blob, copy, 1024, 1024);
    const thumbnailBlob = await createThumbnailBlob(blob, 360);

    pulledSourceRecords.push({
      id: srcId,
      blob,
      thumbnailBlob,
      width: dims.width,
      height: dims.height,
      mimeType,
      label: meta?.label || 'Reference photo',
      byteSize: blob.size,
      createdAt: meta?.createdAt ?? Date.now(),
    });
  });

  // 7. Apply local IndexedDB merge atomically
  const delta: SyncMergeDelta = {
    putSourceImages: pulledSourceRecords,
    putImageBlobs: pulledBlobRecords,
    putMaterials: readyPullMaterials,
    putVersions: readyPullVersions,
    putTombstones,
    deleteMaterialIds: deleteLocalMaterialIds,
    deleteVersionIds: deleteLocalVersionIds,
    deleteSourceImageIds: deleteLocalSourceIds,
  };
  const { changed } = await applySyncMerge(delta);

  // 8. Push missing immutable binaries BEFORE referencing JSON records
  const blobsToPush: ImageBlobRecord[] = [];
  const seenPushBlobIds = new Set<string>();
  for (const ver of pushVersions) {
    for (const blobId of getAllVersionBlobIds(ver)) {
      if (!remoteBlobFileById.has(blobId) && !seenPushBlobIds.has(blobId)) {
        const rec = localBlobMap.get(blobId);
        if (rec) {
          blobsToPush.push(rec);
          seenPushBlobIds.add(blobId);
        }
      }
    }
  }
  // Also ensure any existing local version whose blob somehow went missing remotely gets healed
  for (const ver of local.versions) {
    if (deleteLocalVersionIds.includes(ver.id)) continue;
    for (const blobId of getAllVersionBlobIds(ver)) {
      if (!remoteBlobFileById.has(blobId) && !seenPushBlobIds.has(blobId)) {
        const rec = localBlobMap.get(blobId);
        if (rec) {
          blobsToPush.push(rec);
          seenPushBlobIds.add(blobId);
        }
      }
    }
  }

  await mapConcurrent(blobsToPush, 4, async (rec) => {
    const ext = mimeToExt(rec.mimeType);
    const bytes = new Uint8Array(await blobToArrayBuffer(rec.blob));
    await target.writeBytes(`blobs/${rec.id}.${ext}`, bytes, rec.mimeType || 'image/png');
  });

  await mapConcurrent(pushSourceRecords, 4, async (src) => {
    const ext = mimeToExt(src.mimeType);
    if (!remoteSourceFileById.has(src.id)) {
      const bytes = new Uint8Array(await blobToArrayBuffer(src.blob));
      await target.writeBytes(`sources/${src.id}.${ext}`, bytes, src.mimeType || 'image/jpeg');
    }
    if (!remoteSourceMetaFileById.has(src.id)) {
      const meta: RemoteSourceMeta = {
        id: src.id,
        label: src.label,
        width: src.width,
        height: src.height,
        mimeType: src.mimeType,
        byteSize: src.byteSize,
        createdAt: src.createdAt,
      };
      await target.writeBytes(
        `sources/${src.id}.meta.json`,
        encodeJson(meta),
        'application/json'
      );
    }
  });

  // 9. Push versions, materials, and tombstones JSON
  await mapConcurrent(pushVersions, 8, async (ver) => {
    await target.writeBytes(`versions/${ver.id}.json`, encodeJson(ver), 'application/json');
  });

  await mapConcurrent(pushMaterials, 8, async (mat) => {
    await target.writeBytes(`materials/${mat.id}.json`, encodeJson(mat), 'application/json');
  });

  await mapConcurrent(pushTombstones, 8, async (tomb) => {
    await target.writeBytes(`tombstones/${tomb.key}.json`, encodeJson(tomb), 'application/json');
  });

  // 10. Clean up tombstoned remote entity JSON files
  await mapConcurrent(deleteRemotePaths, 8, async (path) => {
    await target.deleteFile(path);
  });

  return {
    pulledMaterials: readyPullMaterials.length,
    pushedMaterials: pushMaterials.length,
    deletedLocalMaterials: deleteLocalMaterialIds.length,
    deletedRemoteMaterials,
    pulledBlobs: pulledBlobRecords.length,
    pushedBlobs: blobsToPush.length,
    pulledSources: pulledSourceRecords.length,
    pushedSources: pushSourceRecords.length,
    changed,
    syncedAt: Date.now(),
  };
}
