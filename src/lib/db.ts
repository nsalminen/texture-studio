import {
  DEFAULT_ADJUSTMENTS,
  getAllVersionBlobIds,
  makeTombstoneKey,
  type GenerationParams,
  type ImageAdjustments,
  type ImageBlobRecord,
  type MaterialMetadata,
  type MaterialRecord,
  type MaterialSummary,
  type MaterialVersionRecord,
  type PbrMapOrigin,
  type PbrMapOrigins,
  type PbrMapRefs,
  type PbrMapType,
  type SamplePoint,
  type SourceImageRecord,
  type StorageStats,
  type TombstoneRecord,
  type VersionKind,
} from '../types/material';
import { createThumbnailBlob, generateUuid, hashBlob } from './hash';

const DEFAULT_DB_NAME = 'surface-studio-db';
const DB_VERSION = 2;

const STORES = {
  SOURCE_IMAGES: 'sourceImages',
  IMAGE_BLOBS: 'imageBlobs',
  MATERIALS: 'materials',
  VERSIONS: 'versions',
  TOMBSTONES: 'tombstones',
  SYNC_META: 'syncMeta',
} as const;

type MutationListener = () => void;
const mutationListeners = new Set<MutationListener>();

export function subscribeLibraryMutations(listener: MutationListener): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

function notifyLibraryMutated(): void {
  for (const listener of mutationListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors so DB writes never fail
    }
  }
}

let activeDbName = DEFAULT_DB_NAME;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(dbName = activeDbName): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORES.SOURCE_IMAGES)) {
        const store = db.createObjectStore(STORES.SOURCE_IMAGES, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.IMAGE_BLOBS)) {
        const store = db.createObjectStore(STORES.IMAGE_BLOBS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.MATERIALS)) {
        const store = db.createObjectStore(STORES.MATERIALS, { keyPath: 'id' });
        store.createIndex('sourceImageId', 'sourceImageId', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.VERSIONS)) {
        const store = db.createObjectStore(STORES.VERSIONS, { keyPath: 'id' });
        store.createIndex('materialId', 'materialId', { unique: false });
        store.createIndex('baseBlobId', 'baseBlobId', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.TOMBSTONES)) {
        const store = db.createObjectStore(STORES.TOMBSTONES, { keyPath: 'key' });
        store.createIndex('deletedAt', 'deletedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SYNC_META)) {
        db.createObjectStore(STORES.SYNC_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB.'));
    };
  });

  return dbPromise;
}

/** Testing helper to isolate IndexedDB instances across unit tests. */
export async function resetDatabaseForTesting(customDbName?: string): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
  if (customDbName) {
    activeDbName = customDbName;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(activeDbName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export interface PutSourceImageInput {
  blob: Blob;
  width: number;
  height: number;
  label: string;
  thumbnailBlob?: Blob;
}

/**
 * Stores an original reference image keyed by SHA-256 content hash.
 * If the exact same image bytes already exist in cache, returns the existing record
 * without duplicating storage.
 */
export async function putSourceImage(
  input: PutSourceImageInput
): Promise<{ record: SourceImageRecord; deduplicated: boolean }> {
  const hash = await hashBlob(input.blob);
  const db = await openDatabase();

  const existing = await reqToPromise<SourceImageRecord | undefined>(
    db.transaction(STORES.SOURCE_IMAGES, 'readonly').objectStore(STORES.SOURCE_IMAGES).get(hash)
  );
  if (existing) {
    return { record: existing, deduplicated: true };
  }

  const thumbnailBlob = input.thumbnailBlob ?? (await createThumbnailBlob(input.blob, 360));
  const record: SourceImageRecord = {
    id: hash,
    blob: input.blob,
    thumbnailBlob,
    width: input.width,
    height: input.height,
    mimeType: input.blob.type || 'image/jpeg',
    label: input.label || 'Reference photo',
    byteSize: input.blob.size,
    createdAt: Date.now(),
  };

  const tx = db.transaction(STORES.SOURCE_IMAGES, 'readwrite');
  tx.objectStore(STORES.SOURCE_IMAGES).put(record);
  await txDone(tx);
  notifyLibraryMutated();

  return { record, deduplicated: false };
}

export interface PutImageBlobInput {
  blob: Blob;
  width: number;
  height: number;
  thumbnailBlob?: Blob;
}

/**
 * Stores a generated texture PNG keyed by SHA-256 content hash.
 * Shared across duplicates and non-destructive adjustment versions.
 */
export async function putImageBlob(
  input: PutImageBlobInput
): Promise<{ record: ImageBlobRecord; deduplicated: boolean }> {
  const hash = await hashBlob(input.blob);
  const db = await openDatabase();

  const existing = await reqToPromise<ImageBlobRecord | undefined>(
    db.transaction(STORES.IMAGE_BLOBS, 'readonly').objectStore(STORES.IMAGE_BLOBS).get(hash)
  );
  if (existing) {
    return { record: existing, deduplicated: true };
  }

  const thumbnailBlob = input.thumbnailBlob ?? (await createThumbnailBlob(input.blob, 420));
  const record: ImageBlobRecord = {
    id: hash,
    blob: input.blob,
    thumbnailBlob,
    width: input.width,
    height: input.height,
    mimeType: input.blob.type || 'image/png',
    byteSize: input.blob.size,
    createdAt: Date.now(),
  };

  const tx = db.transaction(STORES.IMAGE_BLOBS, 'readwrite');
  tx.objectStore(STORES.IMAGE_BLOBS).put(record);
  await txDone(tx);

  return { record, deduplicated: false };
}

export async function getSourceImage(id: string): Promise<SourceImageRecord | null> {
  const db = await openDatabase();
  const res = await reqToPromise<SourceImageRecord | undefined>(
    db.transaction(STORES.SOURCE_IMAGES, 'readonly').objectStore(STORES.SOURCE_IMAGES).get(id)
  );
  return res ?? null;
}

export async function listSourceImages(): Promise<SourceImageRecord[]> {
  const db = await openDatabase();
  const all = await reqToPromise<SourceImageRecord[]>(
    db.transaction(STORES.SOURCE_IMAGES, 'readonly').objectStore(STORES.SOURCE_IMAGES).getAll()
  );
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getImageBlob(id: string): Promise<ImageBlobRecord | null> {
  const db = await openDatabase();
  const res = await reqToPromise<ImageBlobRecord | undefined>(
    db.transaction(STORES.IMAGE_BLOBS, 'readonly').objectStore(STORES.IMAGE_BLOBS).get(id)
  );
  return res ?? null;
}

export interface CreateMaterialInput {
  name: string;
  sourceImageId: string | null;
  samplePoint: SamplePoint | null;
  metadata: MaterialMetadata;
  textureBlob: Blob;
  generationParams: GenerationParams;
  pbrMaps?: PbrMapRefs;
  pbrMapOrigins?: PbrMapOrigins;
  duplicatedFromMaterialId?: string;
  duplicatedFromVersionId?: string;
  versionKind?: VersionKind;
  note?: string;
  adjustments?: ImageAdjustments;
}

export async function createMaterialWithVersion(
  input: CreateMaterialInput
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord; imageBlob: ImageBlobRecord }> {
  const { record: imageBlob } = await putImageBlob({
    blob: input.textureBlob,
    width: input.generationParams.width,
    height: input.generationParams.height,
  });

  const now = Date.now();
  const materialId = generateUuid();
  const versionId = generateUuid();

  const version: MaterialVersionRecord = {
    id: versionId,
    materialId,
    versionNumber: 1,
    parentVersionId: null,
    kind: input.versionKind ?? 'initial',
    note: input.note?.trim() ?? '',
    generationParams: { ...input.generationParams },
    baseBlobId: imageBlob.id,
    ...(input.pbrMaps && Object.keys(input.pbrMaps).length > 0
      ? { pbrMaps: { ...input.pbrMaps } }
      : {}),
    ...(input.pbrMapOrigins && Object.keys(input.pbrMapOrigins).length > 0
      ? { pbrMapOrigins: { ...input.pbrMapOrigins } }
      : {}),
    adjustments: { ...(input.adjustments ?? DEFAULT_ADJUSTMENTS) },
    createdAt: now,
    updatedAt: now,
  };

  const material: MaterialRecord = {
    id: materialId,
    name: input.name.trim() || 'Untitled Material',
    sourceImageId: input.sourceImageId,
    samplePoint: input.samplePoint ? { ...input.samplePoint } : null,
    activeVersionId: versionId,
    metadata: structuredClone(input.metadata),
    ...(input.duplicatedFromMaterialId
      ? { duplicatedFromMaterialId: input.duplicatedFromMaterialId }
      : {}),
    ...(input.duplicatedFromVersionId
      ? { duplicatedFromVersionId: input.duplicatedFromVersionId }
      : {}),
    favorite: false,
    createdAt: now,
    updatedAt: now,
  };

  const db = await openDatabase();
  const tx = db.transaction([STORES.MATERIALS, STORES.VERSIONS], 'readwrite');
  tx.objectStore(STORES.MATERIALS).put(material);
  tx.objectStore(STORES.VERSIONS).put(version);
  await txDone(tx);
  notifyLibraryMutated();

  return { material, version, imageBlob };
}

export interface AddVersionInput {
  materialId: string;
  parentVersionId: string | null;
  kind: VersionKind;
  note: string;
  generationParams: GenerationParams;
  /** Provide either a new generated Blob OR an existing baseBlobId (zero-copy for adjustments). */
  textureBlob?: Blob;
  baseBlobId?: string;
  /** Optional PBR maps inherited by reference (e.g., on non-destructive color adjustments). */
  pbrMaps?: PbrMapRefs;
  pbrMapOrigins?: PbrMapOrigins;
  adjustments?: ImageAdjustments;
  metadataPatch?: Partial<MaterialMetadata>;
  nameOverride?: string;
}

export async function addMaterialVersion(
  input: AddVersionInput
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  let resolvedBlobId = input.baseBlobId;
  if (!resolvedBlobId) {
    if (!input.textureBlob) {
      throw new Error('Either textureBlob or baseBlobId is required to create a version.');
    }
    const { record } = await putImageBlob({
      blob: input.textureBlob,
      width: input.generationParams.width,
      height: input.generationParams.height,
    });
    resolvedBlobId = record.id;
  }

  const db = await openDatabase();
  const tx = db.transaction([STORES.MATERIALS, STORES.VERSIONS], 'readwrite');
  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);

  const material = await reqToPromise<MaterialRecord | undefined>(matStore.get(input.materialId));
  if (!material) {
    throw new Error(`Material ${input.materialId} not found.`);
  }

  const existingVersions = await reqToPromise<MaterialVersionRecord[]>(
    verStore.index('materialId').getAll(input.materialId)
  );
  const nextNumber =
    existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;

  const parentVersion = existingVersions.find(
    (v) => v.id === (input.parentVersionId ?? material.activeVersionId)
  );
  const inheritedPbrMaps =
    input.pbrMaps ??
    (input.kind === 'adjust' && parentVersion?.pbrMaps
      ? { ...parentVersion.pbrMaps }
      : undefined);
  const inheritedPbrOrigins =
    input.pbrMapOrigins ??
    (inheritedPbrMaps && parentVersion?.pbrMapOrigins
      ? { ...parentVersion.pbrMapOrigins }
      : undefined);

  const now = Date.now();
  const version: MaterialVersionRecord = {
    id: generateUuid(),
    materialId: input.materialId,
    versionNumber: nextNumber,
    parentVersionId: input.parentVersionId ?? material.activeVersionId,
    kind: input.kind,
    note: input.note.trim(),
    generationParams: { ...input.generationParams },
    baseBlobId: resolvedBlobId,
    ...(inheritedPbrMaps ? { pbrMaps: inheritedPbrMaps } : {}),
    ...(inheritedPbrOrigins ? { pbrMapOrigins: inheritedPbrOrigins } : {}),
    adjustments: { ...(input.adjustments ?? DEFAULT_ADJUSTMENTS) },
    createdAt: now,
    updatedAt: now,
  };

  const updatedMaterial: MaterialRecord = {
    ...material,
    name: input.nameOverride?.trim() || material.name,
    activeVersionId: version.id,
    metadata: input.metadataPatch
      ? { ...material.metadata, ...input.metadataPatch }
      : material.metadata,
    updatedAt: now,
  };

  verStore.put(version);
  matStore.put(updatedMaterial);
  await txDone(tx);
  notifyLibraryMutated();

  return { material: updatedMaterial, version };
}

export async function updateVersionAdjustments(
  versionId: string,
  adjustments: ImageAdjustments,
  note?: string
): Promise<MaterialVersionRecord> {
  const db = await openDatabase();
  const tx = db.transaction([STORES.VERSIONS, STORES.MATERIALS], 'readwrite');
  const verStore = tx.objectStore(STORES.VERSIONS);
  const matStore = tx.objectStore(STORES.MATERIALS);

  const existing = await reqToPromise<MaterialVersionRecord | undefined>(verStore.get(versionId));
  if (!existing) {
    throw new Error(`Version ${versionId} not found.`);
  }

  const now = Date.now();
  const updated: MaterialVersionRecord = {
    ...existing,
    adjustments: { ...adjustments },
    ...(note !== undefined ? { note } : {}),
    updatedAt: now,
  };
  verStore.put(updated);

  const mat = await reqToPromise<MaterialRecord | undefined>(matStore.get(existing.materialId));
  if (mat) {
    matStore.put({ ...mat, updatedAt: now });
  }

  await txDone(tx);
  notifyLibraryMutated();
  return updated;
}

/**
 * Attaches or replaces pixel-aligned PBR companion maps (`normal`, `roughness`, `height`)
 * on an existing version using content-addressed `imageBlobs`, garbage-collecting any
 * previously attached PBR map blobs that are no longer referenced anywhere.
 */
export async function attachPbrMapsToVersion(
  versionId: string,
  maps: Partial<Record<PbrMapType, { blob: Blob; width: number; height: number }>>,
  origin: PbrMapOrigin = 'ai'
): Promise<MaterialVersionRecord> {
  const storedRefs: PbrMapRefs = {};
  const addedOrigins: PbrMapOrigins = {};
  if (maps.normal) {
    const { record } = await putImageBlob(maps.normal);
    storedRefs.normalBlobId = record.id;
    addedOrigins.normal = origin;
  }
  if (maps.roughness) {
    const { record } = await putImageBlob(maps.roughness);
    storedRefs.roughnessBlobId = record.id;
    addedOrigins.roughness = origin;
  }
  if (maps.height) {
    const { record } = await putImageBlob(maps.height);
    storedRefs.heightBlobId = record.id;
    addedOrigins.height = origin;
  }
  if (maps.metalness) {
    const { record } = await putImageBlob(maps.metalness);
    storedRefs.metalnessBlobId = record.id;
    addedOrigins.metalness = origin;
  }
  if (maps.ao) {
    const { record } = await putImageBlob(maps.ao);
    storedRefs.aoBlobId = record.id;
    addedOrigins.ao = origin;
  }
  if (maps.opacity) {
    const { record } = await putImageBlob(maps.opacity);
    storedRefs.opacityBlobId = record.id;
    addedOrigins.opacity = origin;
  }

  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.VERSIONS, STORES.MATERIALS, STORES.IMAGE_BLOBS],
    'readwrite'
  );
  const verStore = tx.objectStore(STORES.VERSIONS);
  const matStore = tx.objectStore(STORES.MATERIALS);
  const blobStore = tx.objectStore(STORES.IMAGE_BLOBS);

  const existing = await reqToPromise<MaterialVersionRecord | undefined>(verStore.get(versionId));
  if (!existing) {
    throw new Error(`Version ${versionId} not found.`);
  }

  const prevBlobIds = new Set(getAllVersionBlobIds(existing));
  const nextPbrMaps: PbrMapRefs = {
    ...(existing.pbrMaps ?? {}),
    ...storedRefs,
  };
  const nextPbrOrigins: PbrMapOrigins = {
    ...(existing.pbrMapOrigins ?? {}),
    ...addedOrigins,
  };

  const now = Date.now();
  const updated: MaterialVersionRecord = {
    ...existing,
    pbrMaps: nextPbrMaps,
    ...(Object.keys(nextPbrOrigins).length > 0 ? { pbrMapOrigins: nextPbrOrigins } : {}),
    updatedAt: now,
  };
  verStore.put(updated);

  const mat = await reqToPromise<MaterialRecord | undefined>(matStore.get(existing.materialId));
  if (mat) {
    matStore.put({ ...mat, updatedAt: now });
  }

  // Reclaim any replaced PBR blobs that now have zero remaining references
  const nextBlobIds = new Set(getAllVersionBlobIds(updated));
  const replacedIds = Array.from(prevBlobIds).filter((id) => !nextBlobIds.has(id));
  if (replacedIds.length > 0) {
    const allVersions = await reqToPromise<MaterialVersionRecord[]>(verStore.getAll());
    const stillReferenced = new Set<string>();
    for (const v of allVersions) {
      for (const id of getAllVersionBlobIds(v)) {
        stillReferenced.add(id);
      }
    }
    for (const oldId of replacedIds) {
      if (!stillReferenced.has(oldId)) {
        blobStore.delete(oldId);
      }
    }
  }

  await txDone(tx);
  notifyLibraryMutated();
  return updated;
}

/**
 * Duplicates a material in the library with ZERO image blob or source image duplication.
 * Both `sourceImageId` and `baseBlobId` are shared by reference.
 */
export async function duplicateMaterial(
  materialId: string,
  options?: { fromVersionId?: string; newName?: string }
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const db = await openDatabase();
  const tx = db.transaction([STORES.MATERIALS, STORES.VERSIONS], 'readwrite');
  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);

  const sourceMat = await reqToPromise<MaterialRecord | undefined>(matStore.get(materialId));
  if (!sourceMat) {
    throw new Error(`Material ${materialId} not found.`);
  }

  const targetVersionId = options?.fromVersionId ?? sourceMat.activeVersionId;
  const sourceVer = await reqToPromise<MaterialVersionRecord | undefined>(
    verStore.get(targetVersionId)
  );
  if (!sourceVer) {
    throw new Error(`Version ${targetVersionId} not found.`);
  }

  const now = Date.now();
  const newMaterialId = generateUuid();
  const newVersionId = generateUuid();

  const newVersion: MaterialVersionRecord = {
    id: newVersionId,
    materialId: newMaterialId,
    versionNumber: 1,
    parentVersionId: null,
    kind: 'duplicate',
    note: `Duplicated from ${sourceMat.name} (v${sourceVer.versionNumber})`,
    generationParams: { ...sourceVer.generationParams },
    baseBlobId: sourceVer.baseBlobId,
    ...(sourceVer.pbrMaps ? { pbrMaps: { ...sourceVer.pbrMaps } } : {}),
    ...(sourceVer.pbrMapOrigins ? { pbrMapOrigins: { ...sourceVer.pbrMapOrigins } } : {}),
    adjustments: { ...sourceVer.adjustments },
    createdAt: now,
    updatedAt: now,
  };

  const newMaterial: MaterialRecord = {
    id: newMaterialId,
    name: options?.newName?.trim() || `${sourceMat.name} (Copy)`,
    sourceImageId: sourceMat.sourceImageId,
    samplePoint: sourceMat.samplePoint ? structuredClone(sourceMat.samplePoint) : null,
    activeVersionId: newVersionId,
    metadata: structuredClone(sourceMat.metadata),
    duplicatedFromMaterialId: sourceMat.id,
    duplicatedFromVersionId: sourceVer.id,
    favorite: false,
    createdAt: now,
    updatedAt: now,
  };

  matStore.put(newMaterial);
  verStore.put(newVersion);
  await txDone(tx);
  notifyLibraryMutated();

  return { material: newMaterial, version: newVersion };
}

export async function setActiveVersion(
  materialId: string,
  versionId: string
): Promise<MaterialRecord> {
  const db = await openDatabase();
  const tx = db.transaction([STORES.MATERIALS, STORES.VERSIONS], 'readwrite');
  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);

  const mat = await reqToPromise<MaterialRecord | undefined>(matStore.get(materialId));
  if (!mat) throw new Error(`Material ${materialId} not found.`);

  const ver = await reqToPromise<MaterialVersionRecord | undefined>(verStore.get(versionId));
  if (!ver || ver.materialId !== materialId) {
    throw new Error(`Version ${versionId} does not belong to material ${materialId}.`);
  }

  const updated: MaterialRecord = {
    ...mat,
    activeVersionId: versionId,
    updatedAt: Date.now(),
  };
  matStore.put(updated);
  await txDone(tx);
  notifyLibraryMutated();
  return updated;
}

export async function updateMaterial(
  materialId: string,
  patch: Partial<Pick<MaterialRecord, 'name' | 'favorite' | 'metadata' | 'samplePoint'>>
): Promise<MaterialRecord> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.MATERIALS, 'readwrite');
  const store = tx.objectStore(STORES.MATERIALS);

  const existing = await reqToPromise<MaterialRecord | undefined>(store.get(materialId));
  if (!existing) throw new Error(`Material ${materialId} not found.`);

  const updated: MaterialRecord = {
    ...existing,
    ...patch,
    metadata: patch.metadata ? structuredClone(patch.metadata) : existing.metadata,
    updatedAt: Date.now(),
  };
  store.put(updated);
  await txDone(tx);
  notifyLibraryMutated();
  return updated;
}

export async function getMaterial(materialId: string): Promise<MaterialRecord | null> {
  const db = await openDatabase();
  const mat = await reqToPromise<MaterialRecord | undefined>(
    db.transaction(STORES.MATERIALS, 'readonly').objectStore(STORES.MATERIALS).get(materialId)
  );
  return mat ?? null;
}

export async function getMaterialVersions(materialId: string): Promise<MaterialVersionRecord[]> {
  const db = await openDatabase();
  const versions = await reqToPromise<MaterialVersionRecord[]>(
    db
      .transaction(STORES.VERSIONS, 'readonly')
      .objectStore(STORES.VERSIONS)
      .index('materialId')
      .getAll(materialId)
  );
  return versions.sort((a, b) => b.versionNumber - a.versionNumber);
}

export async function getMaterialsBySourceImage(sourceImageId: string): Promise<MaterialRecord[]> {
  const db = await openDatabase();
  const mats = await reqToPromise<MaterialRecord[]>(
    db
      .transaction(STORES.MATERIALS, 'readonly')
      .objectStore(STORES.MATERIALS)
      .index('sourceImageId')
      .getAll(sourceImageId)
  );
  return mats.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Deletes a single version from a material and garbage-collects its `baseBlobId`
 * only if no other version across the entire library still references that blob.
 */
export async function deleteVersion(
  versionId: string
): Promise<{ deletedBlobId: string | null; nextActiveVersionId: string }> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.MATERIALS, STORES.VERSIONS, STORES.IMAGE_BLOBS, STORES.TOMBSTONES],
    'readwrite'
  );
  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);
  const blobStore = tx.objectStore(STORES.IMAGE_BLOBS);
  const tombStore = tx.objectStore(STORES.TOMBSTONES);

  const target = await reqToPromise<MaterialVersionRecord | undefined>(verStore.get(versionId));
  if (!target) {
    throw new Error(`Version ${versionId} not found.`);
  }

  const siblings = await reqToPromise<MaterialVersionRecord[]>(
    verStore.index('materialId').getAll(target.materialId)
  );
  if (siblings.length <= 1) {
    throw new Error('Cannot delete the only remaining version. Delete the material instead.');
  }

  const now = Date.now();
  verStore.delete(versionId);
  const verTombstone: TombstoneRecord = {
    key: makeTombstoneKey('version', versionId),
    entityType: 'version',
    id: versionId,
    deletedAt: now,
  };
  tombStore.put(verTombstone);

  const remainingSiblings = siblings
    .filter((v) => v.id !== versionId)
    .sort((a, b) => b.versionNumber - a.versionNumber);

  const mat = await reqToPromise<MaterialRecord | undefined>(matStore.get(target.materialId));
  let nextActiveVersionId = mat?.activeVersionId ?? remainingSiblings[0].id;
  if (mat && mat.activeVersionId === versionId) {
    nextActiveVersionId = remainingSiblings[0].id;
    matStore.put({
      ...mat,
      activeVersionId: nextActiveVersionId,
      updatedAt: now,
    });
  }

  // Reference-count check for baseBlobId AND any attached PBR map blobs across ALL remaining versions
  const candidateBlobIds = new Set(getAllVersionBlobIds(target));
  const allRemainingVersions = await reqToPromise<MaterialVersionRecord[]>(verStore.getAll());
  const stillReferenced = new Set<string>();
  for (const v of allRemainingVersions) {
    for (const id of getAllVersionBlobIds(v)) {
      stillReferenced.add(id);
    }
  }

  let deletedBlobId: string | null = null;
  for (const blobId of candidateBlobIds) {
    if (!stillReferenced.has(blobId)) {
      blobStore.delete(blobId);
      if (blobId === target.baseBlobId) {
        deletedBlobId = blobId;
      }
    }
  }

  await txDone(tx);
  notifyLibraryMutated();
  return { deletedBlobId, nextActiveVersionId };
}

/**
 * Deletes a material and all its versions, garbage-collecting orphaned `imageBlobs`
 * (including PBR companion maps) and its `sourceImage` only when zero other records reference them.
 */
export async function deleteMaterial(
  materialId: string
): Promise<{ deletedBlobIds: string[]; deletedSourceImageId: string | null }> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.MATERIALS, STORES.VERSIONS, STORES.IMAGE_BLOBS, STORES.SOURCE_IMAGES, STORES.TOMBSTONES],
    'readwrite'
  );
  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);
  const blobStore = tx.objectStore(STORES.IMAGE_BLOBS);
  const sourceStore = tx.objectStore(STORES.SOURCE_IMAGES);
  const tombStore = tx.objectStore(STORES.TOMBSTONES);

  const mat = await reqToPromise<MaterialRecord | undefined>(matStore.get(materialId));
  if (!mat) {
    await txDone(tx);
    return { deletedBlobIds: [], deletedSourceImageId: null };
  }

  const now = Date.now();
  const versions = await reqToPromise<MaterialVersionRecord[]>(
    verStore.index('materialId').getAll(materialId)
  );
  const candidateBlobIds = new Set<string>();
  for (const ver of versions) {
    for (const blobId of getAllVersionBlobIds(ver)) {
      candidateBlobIds.add(blobId);
    }
    verStore.delete(ver.id);
    const verTombstone: TombstoneRecord = {
      key: makeTombstoneKey('version', ver.id),
      entityType: 'version',
      id: ver.id,
      deletedAt: now,
    };
    tombStore.put(verTombstone);
  }
  matStore.delete(materialId);
  const matTombstone: TombstoneRecord = {
    key: makeTombstoneKey('material', materialId),
    entityType: 'material',
    id: materialId,
    deletedAt: now,
  };
  tombStore.put(matTombstone);

  const remainingVersions = await reqToPromise<MaterialVersionRecord[]>(verStore.getAll());
  const stillReferenced = new Set<string>();
  for (const v of remainingVersions) {
    for (const id of getAllVersionBlobIds(v)) {
      stillReferenced.add(id);
    }
  }

  const deletedBlobIds: string[] = [];
  for (const blobId of candidateBlobIds) {
    if (!stillReferenced.has(blobId)) {
      blobStore.delete(blobId);
      deletedBlobIds.push(blobId);
    }
  }

  let deletedSourceImageId: string | null = null;
  if (mat.sourceImageId) {
    const remainingSourceRefs = await reqToPromise<MaterialRecord[]>(
      matStore.index('sourceImageId').getAll(mat.sourceImageId)
    );
    if (remainingSourceRefs.length === 0) {
      sourceStore.delete(mat.sourceImageId);
      deletedSourceImageId = mat.sourceImageId;
      tombStore.put({
        key: makeTombstoneKey('source', mat.sourceImageId),
        entityType: 'source',
        id: mat.sourceImageId,
        deletedAt: now,
      } satisfies TombstoneRecord);
    }
  }

  await txDone(tx);
  notifyLibraryMutated();
  return { deletedBlobIds, deletedSourceImageId };
}

/**
 * Removes an unused source photo directly from cache if no materials reference it.
 */
export async function deleteUnusedSourceImage(sourceImageId: string): Promise<boolean> {
  const db = await openDatabase();
  const tx = db.transaction([STORES.MATERIALS, STORES.SOURCE_IMAGES, STORES.TOMBSTONES], 'readwrite');
  const refs = await reqToPromise<MaterialRecord[]>(
    tx.objectStore(STORES.MATERIALS).index('sourceImageId').getAll(sourceImageId)
  );
  if (refs.length > 0) {
    await txDone(tx);
    return false;
  }
  tx.objectStore(STORES.SOURCE_IMAGES).delete(sourceImageId);
  tx.objectStore(STORES.TOMBSTONES).put({
    key: makeTombstoneKey('source', sourceImageId),
    entityType: 'source',
    id: sourceImageId,
    deletedAt: Date.now(),
  } satisfies TombstoneRecord);
  await txDone(tx);
  notifyLibraryMutated();
  return true;
}

export async function listMaterialSummaries(): Promise<MaterialSummary[]> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.MATERIALS, STORES.VERSIONS, STORES.IMAGE_BLOBS, STORES.SOURCE_IMAGES],
    'readonly'
  );

  const [materials, versions, blobs, sources] = await Promise.all([
    reqToPromise<MaterialRecord[]>(tx.objectStore(STORES.MATERIALS).getAll()),
    reqToPromise<MaterialVersionRecord[]>(tx.objectStore(STORES.VERSIONS).getAll()),
    reqToPromise<ImageBlobRecord[]>(tx.objectStore(STORES.IMAGE_BLOBS).getAll()),
    reqToPromise<SourceImageRecord[]>(tx.objectStore(STORES.SOURCE_IMAGES).getAll()),
  ]);

  const blobMap = new Map(blobs.map((b) => [b.id, b]));
  const sourceMap = new Map(sources.map((s) => [s.id, s]));
  const versionsByMaterial = new Map<string, MaterialVersionRecord[]>();

  for (const v of versions) {
    const list = versionsByMaterial.get(v.materialId) ?? [];
    list.push(v);
    versionsByMaterial.set(v.materialId, list);
  }

  const summaries: MaterialSummary[] = [];
  for (const material of materials) {
    const matVersions = versionsByMaterial.get(material.id) ?? [];
    if (matVersions.length === 0) continue;

    const activeVersion =
      matVersions.find((v) => v.id === material.activeVersionId) ??
      matVersions.sort((a, b) => b.versionNumber - a.versionNumber)[0];

    summaries.push({
      material,
      activeVersion,
      versionCount: matVersions.length,
      activeBlob: blobMap.get(activeVersion.baseBlobId) ?? null,
      sourceImage: material.sourceImageId ? sourceMap.get(material.sourceImageId) ?? null : null,
    });
  }

  return summaries.sort((a, b) => b.material.updatedAt - a.material.updatedAt);
}

export async function getStorageStats(): Promise<StorageStats> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.MATERIALS, STORES.VERSIONS, STORES.IMAGE_BLOBS, STORES.SOURCE_IMAGES],
    'readonly'
  );

  const [materials, versions, blobs, sources] = await Promise.all([
    reqToPromise<MaterialRecord[]>(tx.objectStore(STORES.MATERIALS).getAll()),
    reqToPromise<MaterialVersionRecord[]>(tx.objectStore(STORES.VERSIONS).getAll()),
    reqToPromise<ImageBlobRecord[]>(tx.objectStore(STORES.IMAGE_BLOBS).getAll()),
    reqToPromise<SourceImageRecord[]>(tx.objectStore(STORES.SOURCE_IMAGES).getAll()),
  ]);

  const sourceMap = new Map(sources.map((s) => [s.id, s]));
  const blobMap = new Map(blobs.map((b) => [b.id, b]));

  const sourceBytesStored = sources.reduce((sum, s) => sum + s.byteSize, 0);
  const textureBytesStored = blobs.reduce((sum, b) => sum + b.byteSize, 0);
  const totalBytesStored = sourceBytesStored + textureBytesStored;

  // Calculate what naive storage (copying source image per material + blob per version) would have cost
  let naiveSourceBytes = 0;
  for (const m of materials) {
    if (m.sourceImageId) {
      naiveSourceBytes += sourceMap.get(m.sourceImageId)?.byteSize ?? 0;
    }
  }
  let naiveBlobBytes = 0;
  for (const v of versions) {
    for (const blobId of getAllVersionBlobIds(v)) {
      naiveBlobBytes += blobMap.get(blobId)?.byteSize ?? 0;
    }
  }

  const deduplicatedBytesSaved = Math.max(
    0,
    naiveSourceBytes - sourceBytesStored + (naiveBlobBytes - textureBytesStored)
  );

  return {
    materialCount: materials.length,
    versionCount: versions.length,
    uniqueSourceImageCount: sources.length,
    uniqueTextureBlobCount: blobs.length,
    sourceBytesStored,
    textureBytesStored,
    totalBytesStored,
    deduplicatedBytesSaved,
  };
}

export interface LibrarySnapshot {
  materials: MaterialRecord[];
  versions: MaterialVersionRecord[];
  imageBlobs: ImageBlobRecord[];
  sourceImages: SourceImageRecord[];
}

export interface LibraryImportSummary {
  importedMaterials: number;
  skippedMaterials: number;
  importedVersions: number;
  importedSources: number;
}

/**
 * Reads the entire deduplicated library (materials, versions, unique texture/PBR blobs,
 * and unique reference photos) in a single consistent IndexedDB snapshot.
 */
export async function exportLibrarySnapshot(): Promise<LibrarySnapshot> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.MATERIALS, STORES.VERSIONS, STORES.IMAGE_BLOBS, STORES.SOURCE_IMAGES],
    'readonly'
  );

  const [materials, versions, imageBlobs, sourceImages] = await Promise.all([
    reqToPromise<MaterialRecord[]>(tx.objectStore(STORES.MATERIALS).getAll()),
    reqToPromise<MaterialVersionRecord[]>(tx.objectStore(STORES.VERSIONS).getAll()),
    reqToPromise<ImageBlobRecord[]>(tx.objectStore(STORES.IMAGE_BLOBS).getAll()),
    reqToPromise<SourceImageRecord[]>(tx.objectStore(STORES.SOURCE_IMAGES).getAll()),
  ]);

  return { materials, versions, imageBlobs, sourceImages };
}

/**
 * Restores and merges a library snapshot into IndexedDB without duplicating existing
 * SHA-256 blobs, source photos, materials, or versions.
 */
export async function importLibrarySnapshot(
  snapshot: LibrarySnapshot
): Promise<LibraryImportSummary> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.MATERIALS,
      STORES.VERSIONS,
      STORES.IMAGE_BLOBS,
      STORES.SOURCE_IMAGES,
      STORES.TOMBSTONES,
    ],
    'readwrite'
  );

  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);
  const blobStore = tx.objectStore(STORES.IMAGE_BLOBS);
  const sourceStore = tx.objectStore(STORES.SOURCE_IMAGES);
  const tombStore = tx.objectStore(STORES.TOMBSTONES);

  const [existingMats, existingVers, existingBlobs, existingSources, existingTombs] =
    await Promise.all([
      reqToPromise<MaterialRecord[]>(matStore.getAll()),
      reqToPromise<MaterialVersionRecord[]>(verStore.getAll()),
      reqToPromise<ImageBlobRecord[]>(blobStore.getAll()),
      reqToPromise<SourceImageRecord[]>(sourceStore.getAll()),
      reqToPromise<TombstoneRecord[]>(tombStore.getAll()),
    ]);

  const matIds = new Set(existingMats.map((m) => m.id));
  const verIds = new Set(existingVers.map((v) => v.id));
  const blobIds = new Set(existingBlobs.map((b) => b.id));
  const sourceIds = new Set(existingSources.map((s) => s.id));
  const tombMap = new Map(existingTombs.map((t) => [t.key, t]));
  const now = Date.now();

  let importedSources = 0;
  for (const src of snapshot.sourceImages) {
    if (!sourceIds.has(src.id)) {
      const srcTombKey = makeTombstoneKey('source', src.id);
      const srcTomb = tombMap.get(srcTombKey);
      const resolvedSrc: SourceImageRecord = srcTomb
        ? { ...src, createdAt: Math.max(src.createdAt, srcTomb.deletedAt + 1, now) }
        : src;
      if (srcTomb) {
        tombStore.delete(srcTombKey);
      }
      sourceStore.put(resolvedSrc);
      sourceIds.add(src.id);
      importedSources++;
    }
  }

  for (const blobRec of snapshot.imageBlobs) {
    if (!blobIds.has(blobRec.id)) {
      blobStore.put(blobRec);
      blobIds.add(blobRec.id);
    }
  }

  let importedVersions = 0;
  const importedVersionsByMat = new Map<string, MaterialVersionRecord[]>();
  for (const ver of snapshot.versions) {
    if (!blobIds.has(ver.baseBlobId)) continue;
    if (!verIds.has(ver.id)) {
      const verTombKey = makeTombstoneKey('version', ver.id);
      const matTombKey = makeTombstoneKey('material', ver.materialId);
      const verTomb = tombMap.get(verTombKey);
      const matTomb = tombMap.get(matTombKey);
      const maxTombAt = Math.max(verTomb?.deletedAt ?? -1, matTomb?.deletedAt ?? -1);
      const currentVerTs = ver.updatedAt ?? ver.createdAt;
      const resolvedVer: MaterialVersionRecord =
        maxTombAt >= 0
          ? { ...ver, updatedAt: Math.max(currentVerTs, maxTombAt + 1, now) }
          : ver;
      if (verTomb) {
        tombStore.delete(verTombKey);
      }
      verStore.put(resolvedVer);
      verIds.add(ver.id);
      importedVersions++;
    }
    const list = importedVersionsByMat.get(ver.materialId) ?? [];
    list.push(ver);
    importedVersionsByMat.set(ver.materialId, list);
  }

  let importedMaterials = 0;
  let skippedMaterials = 0;
  for (const mat of snapshot.materials) {
    if (matIds.has(mat.id)) {
      skippedMaterials++;
      continue;
    }
    const matVers = importedVersionsByMat.get(mat.id) ?? [];
    if (matVers.length === 0) continue;
    const activeValid = matVers.some((v) => v.id === mat.activeVersionId);
    const matTombKey = makeTombstoneKey('material', mat.id);
    const matTomb = tombMap.get(matTombKey);
    const resolvedMat: MaterialRecord = {
      ...mat,
      sourceImageId:
        mat.sourceImageId && sourceIds.has(mat.sourceImageId) ? mat.sourceImageId : null,
      activeVersionId: activeValid ? mat.activeVersionId : matVers[0].id,
      ...(matTomb
        ? { updatedAt: Math.max(mat.updatedAt, matTomb.deletedAt + 1, now) }
        : {}),
    };
    if (matTomb) {
      tombStore.delete(matTombKey);
    }
    matStore.put(resolvedMat);
    matIds.add(resolvedMat.id);
    importedMaterials++;
  }

  await txDone(tx);
  if (importedMaterials > 0 || importedVersions > 0 || importedSources > 0) {
    notifyLibraryMutated();
  }
  return {
    importedMaterials,
    skippedMaterials,
    importedVersions,
    importedSources,
  };
}

export interface SyncMetadataEntry<T = unknown> {
  key: string;
  value: T;
}

export async function getSyncMeta<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  const res = await reqToPromise<SyncMetadataEntry<T> | undefined>(
    db.transaction(STORES.SYNC_META, 'readonly').objectStore(STORES.SYNC_META).get(key)
  );
  return res ? res.value : null;
}

export async function setSyncMeta<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.SYNC_META, 'readwrite');
  tx.objectStore(STORES.SYNC_META).put({ key, value });
  await txDone(tx);
}

export async function deleteSyncMeta(key: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.SYNC_META, 'readwrite');
  tx.objectStore(STORES.SYNC_META).delete(key);
  await txDone(tx);
}

export interface SyncLibraryState extends LibrarySnapshot {
  tombstones: TombstoneRecord[];
}

export async function exportSyncState(): Promise<SyncLibraryState> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.MATERIALS,
      STORES.VERSIONS,
      STORES.IMAGE_BLOBS,
      STORES.SOURCE_IMAGES,
      STORES.TOMBSTONES,
    ],
    'readonly'
  );

  const [materials, versions, imageBlobs, sourceImages, tombstones] = await Promise.all([
    reqToPromise<MaterialRecord[]>(tx.objectStore(STORES.MATERIALS).getAll()),
    reqToPromise<MaterialVersionRecord[]>(tx.objectStore(STORES.VERSIONS).getAll()),
    reqToPromise<ImageBlobRecord[]>(tx.objectStore(STORES.IMAGE_BLOBS).getAll()),
    reqToPromise<SourceImageRecord[]>(tx.objectStore(STORES.SOURCE_IMAGES).getAll()),
    reqToPromise<TombstoneRecord[]>(tx.objectStore(STORES.TOMBSTONES).getAll()),
  ]);

  return { materials, versions, imageBlobs, sourceImages, tombstones };
}

export interface SyncMergeDelta {
  putSourceImages: SourceImageRecord[];
  putImageBlobs: ImageBlobRecord[];
  putMaterials: MaterialRecord[];
  putVersions: MaterialVersionRecord[];
  putTombstones: TombstoneRecord[];
  deleteMaterialIds: string[];
  deleteVersionIds: string[];
  deleteSourceImageIds?: string[];
}

/**
 * Applies a conflict-resolved sync delta atomically into IndexedDB without firing
 * mutation listeners (preventing feedback loops). Also runs orphan blob/source GC
 * when remote tombstones delete local materials or versions.
 */
export async function applySyncMerge(delta: SyncMergeDelta): Promise<{ changed: boolean }> {
  const hasAnyWork =
    delta.putSourceImages.length > 0 ||
    delta.putImageBlobs.length > 0 ||
    delta.putMaterials.length > 0 ||
    delta.putVersions.length > 0 ||
    delta.putTombstones.length > 0 ||
    delta.deleteMaterialIds.length > 0 ||
    delta.deleteVersionIds.length > 0 ||
    (delta.deleteSourceImageIds?.length ?? 0) > 0;

  if (!hasAnyWork) {
    return { changed: false };
  }

  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.MATERIALS,
      STORES.VERSIONS,
      STORES.IMAGE_BLOBS,
      STORES.SOURCE_IMAGES,
      STORES.TOMBSTONES,
    ],
    'readwrite'
  );

  const matStore = tx.objectStore(STORES.MATERIALS);
  const verStore = tx.objectStore(STORES.VERSIONS);
  const blobStore = tx.objectStore(STORES.IMAGE_BLOBS);
  const sourceStore = tx.objectStore(STORES.SOURCE_IMAGES);
  const tombStore = tx.objectStore(STORES.TOMBSTONES);

  for (const src of delta.putSourceImages) {
    sourceStore.put(src);
  }
  for (const blob of delta.putImageBlobs) {
    blobStore.put(blob);
  }
  for (const tomb of delta.putTombstones) {
    tombStore.put(tomb);
  }
  for (const ver of delta.putVersions) {
    verStore.put(ver);
  }
  for (const mat of delta.putMaterials) {
    matStore.put(mat);
  }

  const candidateBlobIds = new Set<string>();
  const candidateSourceIds = new Set<string>();

  for (const verId of delta.deleteVersionIds) {
    const existing = await reqToPromise<MaterialVersionRecord | undefined>(verStore.get(verId));
    if (existing) {
      for (const blobId of getAllVersionBlobIds(existing)) {
        candidateBlobIds.add(blobId);
      }
      verStore.delete(verId);
    }
  }

  for (const matId of delta.deleteMaterialIds) {
    const existingMat = await reqToPromise<MaterialRecord | undefined>(matStore.get(matId));
    if (existingMat) {
      if (existingMat.sourceImageId) {
        candidateSourceIds.add(existingMat.sourceImageId);
      }
      const matVersions = await reqToPromise<MaterialVersionRecord[]>(
        verStore.index('materialId').getAll(matId)
      );
      for (const v of matVersions) {
        for (const blobId of getAllVersionBlobIds(v)) {
          candidateBlobIds.add(blobId);
        }
        verStore.delete(v.id);
      }
      matStore.delete(matId);
    }
  }

  for (const srcId of delta.deleteSourceImageIds ?? []) {
    candidateSourceIds.add(srcId);
  }

  // Ensure every remaining material has a valid activeVersionId (fall back if active version was deleted)
  if (delta.deleteVersionIds.length > 0 || delta.putMaterials.length > 0) {
    const allMats = await reqToPromise<MaterialRecord[]>(matStore.getAll());
    const allVers = await reqToPromise<MaterialVersionRecord[]>(verStore.getAll());
    const versByMat = new Map<string, MaterialVersionRecord[]>();
    for (const v of allVers) {
      const list = versByMat.get(v.materialId) ?? [];
      list.push(v);
      versByMat.set(v.materialId, list);
    }
    for (const mat of allMats) {
      const mVers = versByMat.get(mat.id) ?? [];
      if (mVers.length === 0) {
        if (mat.sourceImageId) candidateSourceIds.add(mat.sourceImageId);
        matStore.delete(mat.id);
      } else if (!mVers.some((v) => v.id === mat.activeVersionId)) {
        const newest = [...mVers].sort((a, b) => b.versionNumber - a.versionNumber)[0];
        matStore.put({ ...mat, activeVersionId: newest.id });
      }
    }
  }

  // Garbage-collect orphaned blobs/sources left behind by remote tombstones
  if (candidateBlobIds.size > 0) {
    const remainingVers = await reqToPromise<MaterialVersionRecord[]>(verStore.getAll());
    const stillRef = new Set<string>();
    for (const v of remainingVers) {
      for (const blobId of getAllVersionBlobIds(v)) {
        stillRef.add(blobId);
      }
    }
    for (const blobId of candidateBlobIds) {
      if (!stillRef.has(blobId)) {
        blobStore.delete(blobId);
      }
    }
  }

  if (candidateSourceIds.size > 0) {
    const remainingMats = await reqToPromise<MaterialRecord[]>(matStore.getAll());
    const stillRefSources = new Set<string>();
    for (const m of remainingMats) {
      if (m.sourceImageId) stillRefSources.add(m.sourceImageId);
    }
    for (const srcId of candidateSourceIds) {
      if (!stillRefSources.has(srcId)) {
        sourceStore.delete(srcId);
      }
    }
  }

  await txDone(tx);
  return { changed: true };
}
