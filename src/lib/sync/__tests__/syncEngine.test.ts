// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addMaterialVersion,
  attachPbrMapsToVersion,
  createMaterialWithVersion,
  deleteMaterial,
  deleteUnusedSourceImage,
  exportLibrarySnapshot,
  getImageBlob,
  getMaterialVersions,
  importLibrarySnapshot,
  listMaterialSummaries,
  listSourceImages,
  putSourceImage,
  resetDatabaseForTesting,
  updateMaterial,
  updateVersionAdjustments,
} from '../../db';
import { DEFAULT_ADJUSTMENTS, DEFAULT_MATERIAL_METADATA } from '../../../types/material';
import {
  LocalFolderSyncAdapter,
  type FsaDirectoryHandle,
  type FsaFileHandle,
} from '../localFolderAdapter';
import { runTwoWaySync, validateOrInitializeTarget } from '../syncEngine';
import {
  SyncError,
  type SyncFileEntry,
  type SyncRootEntry,
  type SyncSubdir,
  type SyncTarget,
} from '../syncTypes';

/**
 * In-memory implementation of SyncTarget simulating a shared folder
 * (e.g., Google Drive for Desktop / iCloud Drive / local disk).
 */
class MemorySyncTarget implements SyncTarget {
  readonly provider = 'local-folder' as const;
  readonly label = 'Studio Library';
  readonly files = new Map<string, { bytes: Uint8Array; modifiedAt: number }>();
  writeCount = 0;
  deleteCount = 0;

  async ensureReady(): Promise<'ready'> {
    return 'ready';
  }

  async listRoot(): Promise<SyncRootEntry[]> {
    const seen = new Map<string, 'file' | 'directory'>();
    for (const path of this.files.keys()) {
      const slash = path.indexOf('/');
      if (slash === -1) {
        seen.set(path, 'file');
      } else {
        seen.set(path.slice(0, slash), 'directory');
      }
    }
    return Array.from(seen.entries()).map(([name, kind]) => ({ name, kind }));
  }

  async listDir(subdir: SyncSubdir): Promise<SyncFileEntry[]> {
    const prefix = `${subdir}/`;
    const entries: SyncFileEntry[] = [];
    for (const [path, record] of this.files.entries()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/')) continue;
      entries.push({
        name: rest,
        path,
        modifiedAt: record.modifiedAt,
        size: record.bytes.byteLength,
      });
    }
    return entries;
  }

  async readBytes(path: string): Promise<Uint8Array | null> {
    const rec = this.files.get(path);
    return rec ? new Uint8Array(rec.bytes) : null;
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    this.writeCount++;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    this.files.set(path, { bytes: copy, modifiedAt: Date.now() });
  }

  async deleteFile(path: string): Promise<void> {
    if (this.files.delete(path)) {
      this.deleteCount++;
    }
  }

  resetCounters(): void {
    this.writeCount = 0;
    this.deleteCount = 0;
  }
}

function makeFakePngBytes(seed: number, width = 64, height = 64): Uint8Array {
  // Valid PNG signature + IHDR chunk header so readImageDimensionsSafe parses exact dimensions
  const out = new Uint8Array(32);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  out.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
  const view = new DataView(out.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  view.setUint32(24, seed, false);
  view.setUint32(28, seed * 31 + 7, false);
  return out;
}

function makePngBlob(seed: number, width = 64, height = 64): Blob {
  const bytes = makeFakePngBytes(seed, width, height);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'image/png' });
}

describe('Conflict-safe two-way Library Sync Engine', () => {
  let dbCounter = 0;

  async function switchToDeviceDb(label: string) {
    dbCounter++;
    await resetDatabaseForTesting(`sync-test-${label}-${dbCounter}-${Date.now()}`);
  }

  beforeEach(async () => {
    await switchToDeviceDb('init');
  });

  it('rejects non-empty unrelated folders while tolerating OS hidden files like .DS_Store', async () => {
    const unrelated = new MemorySyncTarget();
    await unrelated.writeBytes('client-invoice.pdf', new Uint8Array([1, 2, 3]));

    await expect(validateOrInitializeTarget(unrelated)).rejects.toMatchObject({
      name: 'SyncError',
      code: 'FOLDER_NOT_EMPTY',
    } satisfies Partial<SyncError>);

    const emptyWithDsStore = new MemorySyncTarget();
    await emptyWithDsStore.writeBytes('.DS_Store', new Uint8Array([0, 1]));
    const marker = await validateOrInitializeTarget(emptyWithDsStore);
    expect(marker.app).toBe('texture-studio');
    expect(marker.schemaVersion).toBe(1);
    expect(emptyWithDsStore.files.has('library.meta.json')).toBe(true);
  });

  it('pushes full material with source photo & PBR maps and hydrates an empty second device cleanly', async () => {
    const sharedFolder = new MemorySyncTarget();

    // Device A: create source photo, material, and attach PBR maps
    const { record: src } = await putSourceImage({
      blob: makePngBlob(101, 800, 600),
      width: 800,
      height: 600,
      label: 'living-room-oak.png',
    });
    const { material, version } = await createMaterialWithVersion({
      name: 'Smoked European Oak',
      sourceImageId: src.id,
      samplePoint: { x: 0.4, y: 0.6, sampledHex: '#8E6B4C' },
      metadata: {
        ...DEFAULT_MATERIAL_METADATA,
        category: 'Wood',
        finish: 'Matte',
        tags: ['oak', 'smoked', 'flooring'],
      },
      textureBlob: makePngBlob(201, 1024, 1024),
      generationParams: {
        width: 1024,
        height: 1024,
        seamless: true,
        model: 'gemini-nano-banana-3',
      },
    });
    const updatedVer = await attachPbrMapsToVersion(version.id, {
      normal: { blob: makePngBlob(202, 1024, 1024), width: 1024, height: 1024 },
      roughness: { blob: makePngBlob(203, 1024, 1024), width: 1024, height: 1024 },
      height: { blob: makePngBlob(204, 1024, 1024), width: 1024, height: 1024 },
    });

    const pushRes = await runTwoWaySync(sharedFolder);
    expect(pushRes.pushedMaterials).toBe(1);
    expect(pushRes.pushedBlobs).toBe(4); // base + normal + roughness + height
    expect(pushRes.pushedSources).toBe(1);
    expect(sharedFolder.files.has(`materials/${material.id}.json`)).toBe(true);
    expect(sharedFolder.files.has(`versions/${version.id}.json`)).toBe(true);

    // Re-running sync immediately should be 100% idempotent (0 writes, 0 deletes)
    sharedFolder.resetCounters();
    const noopRes = await runTwoWaySync(sharedFolder);
    expect(noopRes.changed).toBe(false);
    expect(sharedFolder.writeCount).toBe(0);
    expect(sharedFolder.deleteCount).toBe(0);

    // Device B: brand-new empty IndexedDB hydrates from shared folder
    await switchToDeviceDb('deviceB');
    expect(await listMaterialSummaries()).toHaveLength(0);

    const pullRes = await runTwoWaySync(sharedFolder);
    expect(pullRes.changed).toBe(true);
    expect(pullRes.pulledMaterials).toBe(1);
    expect(pullRes.pulledBlobs).toBe(4);
    expect(pullRes.pulledSources).toBe(1);

    const bSummaries = await listMaterialSummaries();
    expect(bSummaries).toHaveLength(1);
    expect(bSummaries[0].material.name).toBe('Smoked European Oak');
    expect(bSummaries[0].sourceImage?.label).toBe('living-room-oak.png');
    expect(bSummaries[0].activeVersion.pbrMaps?.normalBlobId).toBe(updatedVer.pbrMaps?.normalBlobId);

    const normalBlob = await getImageBlob(updatedVer.pbrMaps!.normalBlobId!);
    expect(normalBlob?.width).toBe(1024);
    expect(normalBlob?.height).toBe(1024);
  });

  it('merges disjoint edits and resolves same-material edits via latest updatedAt', async () => {
    const sharedFolder = new MemorySyncTarget();

    // Device A creates Material 1 and syncs
    const { material: m1, version: v1 } = await createMaterialWithVersion({
      name: 'Honed Limestone',
      sourceImageId: null,
      samplePoint: null,
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Stone & Marble' },
      textureBlob: makePngBlob(301, 1024, 1024),
      generationParams: {
        width: 1024,
        height: 1024,
        seamless: true,
        model: 'gemini-nano-banana-3',
      },
    });
    await runTwoWaySync(sharedFolder);

    // Device B pulls Material 1, creates Material 2, and renames Material 1 later
    await switchToDeviceDb('deviceB-merge');
    await runTwoWaySync(sharedFolder);
    await new Promise((r) => setTimeout(r, 10));
    await updateMaterial(m1.id, { name: 'Honed French Limestone', favorite: true });
    await updateVersionAdjustments(v1.id, { ...DEFAULT_ADJUSTMENTS, warmth: 18, brightness: -4 });
    await createMaterialWithVersion({
      name: 'Brushed Brass',
      sourceImageId: null,
      samplePoint: null,
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Metal' },
      textureBlob: makePngBlob(302, 1024, 1024),
      generationParams: {
        width: 1024,
        height: 1024,
        seamless: true,
        model: 'gemini-nano-banana-3',
      },
    });
    await runTwoWaySync(sharedFolder);

    // Device C pulls merged state and verifies both materials & updated adjustments
    await switchToDeviceDb('deviceC-verify');
    await runTwoWaySync(sharedFolder);
    const summaries = await listMaterialSummaries();
    expect(summaries).toHaveLength(2);
    const limestone = summaries.find((s) => s.material.id === m1.id)!;
    expect(limestone.material.name).toBe('Honed French Limestone');
    expect(limestone.material.favorite).toBe(true);
    expect(limestone.activeVersion.adjustments.warmth).toBe(18);
    expect(summaries.some((s) => s.material.name === 'Brushed Brass')).toBe(true);
  });

  it('propagates material deletions via tombstones without resurrecting deleted items', async () => {
    const sharedFolder = new MemorySyncTarget();

    // Device A creates two materials and syncs
    const { material: mKeep } = await createMaterialWithVersion({
      name: 'Keep Travertine',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makePngBlob(401, 512, 512),
      generationParams: { width: 512, height: 512, seamless: true, model: 'gemini-nano-banana-3' },
    });
    const { material: mDelete } = await createMaterialWithVersion({
      name: 'Delete Plaster',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makePngBlob(402, 512, 512),
      generationParams: { width: 512, height: 512, seamless: true, model: 'gemini-nano-banana-3' },
    });
    await runTwoWaySync(sharedFolder);

    // Take a snapshot of the shared folder BEFORE deletion to simulate offline Device B
    const preDeleteFolder = new MemorySyncTarget();
    for (const [k, v] of sharedFolder.files.entries()) {
      preDeleteFolder.files.set(k, { bytes: new Uint8Array(v.bytes), modifiedAt: v.modifiedAt });
    }

    // Device A deletes mDelete and syncs to sharedFolder
    await new Promise((r) => setTimeout(r, 10));
    await deleteMaterial(mDelete.id);
    const delSync = await runTwoWaySync(sharedFolder);
    expect(delSync.deletedRemoteMaterials).toBe(1);
    expect(sharedFolder.files.has(`materials/${mDelete.id}.json`)).toBe(false);
    expect(sharedFolder.files.has(`tombstones/mat_${mDelete.id}.json`)).toBe(true);

    // Offline Device B starts with BOTH materials synced from before the deletion
    await switchToDeviceDb('deviceB-offline-tomb');
    await runTwoWaySync(preDeleteFolder);
    expect(await listMaterialSummaries()).toHaveLength(2);

    // Device B comes back online and syncs against sharedFolder -> deletes mDelete locally, no resurrection!
    const bRes = await runTwoWaySync(sharedFolder);
    expect(bRes.deletedLocalMaterials).toBe(1);
    const afterSummaries = await listMaterialSummaries();
    expect(afterSummaries).toHaveLength(1);
    expect(afterSummaries[0].material.id).toBe(mKeep.id);
    expect(sharedFolder.files.has(`materials/${mDelete.id}.json`)).toBe(false);
  });

  it('defers pulling an active version update cleanly while its remote binary is still mid-download', async () => {
    const sharedFolder = new MemorySyncTarget();

    // Device A creates v1 and syncs
    const { material: m1, version: v1 } = await createMaterialWithVersion({
      name: 'Walnut Veneer',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makePngBlob(501, 1024, 1024),
      generationParams: { width: 1024, height: 1024, seamless: true, model: 'gemini-nano-banana-3' },
    });
    await runTwoWaySync(sharedFolder);

    // Device A adds v2 and syncs
    await new Promise((r) => setTimeout(r, 10));
    const { version: v2 } = await addMaterialVersion({
      materialId: m1.id,
      parentVersionId: v1.id,
      kind: 'refine',
      note: 'Deeper walnut tone',
      textureBlob: makePngBlob(502, 1024, 1024),
      generationParams: { width: 1024, height: 1024, seamless: true, model: 'gemini-nano-banana-3' },
    });
    await runTwoWaySync(sharedFolder);

    // Simulate cloud folder mid-sync: temporarily hide v2's binary blob while keeping v2.json & m1.json
    const v2BlobPath = `blobs/${v2.baseBlobId}.png`;
    const hiddenBlob = sharedFolder.files.get(v2BlobPath)!;
    sharedFolder.files.delete(v2BlobPath);

    // Device B syncs: should pull v1 cleanly, deferring v2 & m1 activeVersion switch without corruption
    await switchToDeviceDb('deviceB-partial');
    await runTwoWaySync(sharedFolder);
    let bVers = await getMaterialVersions(m1.id);
    expect(bVers.map((v) => v.id)).toEqual([v1.id]);

    // Now v2 binary finishes downloading in Google Drive Desktop
    sharedFolder.files.set(v2BlobPath, hiddenBlob);
    const secondPass = await runTwoWaySync(sharedFolder);
    expect(secondPass.changed).toBe(true);

    bVers = await getMaterialVersions(m1.id);
    expect(bVers).toHaveLength(2);
    const summaries = await listMaterialSummaries();
    expect(summaries[0].material.activeVersionId).toBe(v2.id);
  });

  it('syncs standalone uploaded reference photos and propagates their deletion cleanly', async () => {
    const sharedFolder = new MemorySyncTarget();

    const { record: src } = await putSourceImage({
      blob: makePngBlob(601, 640, 480),
      width: 640,
      height: 480,
      label: 'kitchen-island-inspiration.png',
    });
    await runTwoWaySync(sharedFolder);

    await switchToDeviceDb('deviceB-src');
    await runTwoWaySync(sharedFolder);
    let bSources = await listSourceImages();
    expect(bSources).toHaveLength(1);
    expect(bSources[0].label).toBe('kitchen-island-inspiration.png');

    await new Promise((r) => setTimeout(r, 10));
    expect(await deleteUnusedSourceImage(src.id)).toBe(true);
    await runTwoWaySync(sharedFolder);
    expect(sharedFolder.files.has(`tombstones/src_${src.id}.json`)).toBe(true);

    await switchToDeviceDb('deviceC-src');
    await runTwoWaySync(sharedFolder);
    bSources = await listSourceImages();
    expect(bSources).toHaveLength(0);
  });

  it('exercises LocalFolderSyncAdapter end-to-end (permissions, nested writes, reads, and deletes)', async () => {
    class MockFsaFile implements FsaFileHandle {
      readonly kind = 'file' as const;
      readonly name: string;
      private data = new Uint8Array(0);
      constructor(name: string) {
        this.name = name;
      }
      async getFile(): Promise<File> {
        const copy = new Uint8Array(this.data.byteLength);
        copy.set(this.data);
        return new File([copy], this.name);
      }
      async createWritable() {
        let next = new Uint8Array(0);
        return {
          write: async (chunk: Uint8Array | Blob | string) => {
            if (chunk instanceof Blob) {
              next = new Uint8Array(await chunk.arrayBuffer());
            } else if (typeof chunk === 'string') {
              next = new TextEncoder().encode(chunk);
            } else {
              next = new Uint8Array(chunk);
            }
          },
          close: async () => {
            this.data = next;
          },
        };
      }
    }

    class MockFsaDir implements FsaDirectoryHandle {
      readonly kind = 'directory' as const;
      readonly name: string;
      permState: 'granted' | 'denied' | 'prompt' = 'prompt';
      requestOutcome: 'granted' | 'denied' = 'granted';
      private children = new Map<string, MockFsaFile | MockFsaDir>();

      constructor(name: string) {
        this.name = name;
      }
      async queryPermission() {
        return this.permState;
      }
      async requestPermission() {
        this.permState = this.requestOutcome;
        return this.permState;
      }
      async getDirectoryHandle(name: string, options?: { create?: boolean }) {
        const existing = this.children.get(name);
        if (existing && existing.kind === 'directory') return existing;
        if (!options?.create) throw new DOMException('Not found', 'NotFoundError');
        const created = new MockFsaDir(name);
        this.children.set(name, created);
        return created;
      }
      async getFileHandle(name: string, options?: { create?: boolean }) {
        const existing = this.children.get(name);
        if (existing && existing.kind === 'file') return existing;
        if (!options?.create) throw new DOMException('Not found', 'NotFoundError');
        const created = new MockFsaFile(name);
        this.children.set(name, created);
        return created;
      }
      async removeEntry(name: string) {
        if (!this.children.delete(name)) {
          throw new DOMException('Not found', 'NotFoundError');
        }
      }
      async *entries(): AsyncIterableIterator<[string, FsaFileHandle | FsaDirectoryHandle]> {
        for (const entry of this.children.entries()) {
          yield entry;
        }
      }
    }

    const rootDir = new MockFsaDir('Texture Studio Library');
    const adapter = new LocalFolderSyncAdapter(rootDir);

    // Non-interactive check returns needs-permission; interactive check grants it
    expect(await adapter.ensureReady(false)).toBe('needs-permission');
    expect(await adapter.ensureReady(true)).toBe('ready');
    expect(adapter.label).toBe('Texture Studio Library');

    const { material } = await createMaterialWithVersion({
      name: 'Venetian Plaster',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makePngBlob(701, 512, 512),
      generationParams: { width: 512, height: 512, seamless: true, model: 'gemini-nano-banana-3' },
    });

    const pushRes = await runTwoWaySync(adapter);
    expect(pushRes.pushedMaterials).toBe(1);
    expect(pushRes.pushedBlobs).toBe(1);

    // Hydrate a second device through the exact same LocalFolderSyncAdapter
    await switchToDeviceDb('deviceB-fsa');
    const pullRes = await runTwoWaySync(adapter);
    expect(pullRes.pulledMaterials).toBe(1);
    const summaries = await listMaterialSummaries();
    expect(summaries[0].material.id).toBe(material.id);
    expect(summaries[0].material.name).toBe('Venetian Plaster');
  });

  it('allows explicitly restoring a previously deleted material from an older backup snapshot and syncs it back across devices', async () => {
    const sharedFolder = new MemorySyncTarget();

    // 1. Device A creates a material with a source photo, takes a backup snapshot, and syncs
    const { record: src } = await putSourceImage({
      blob: makePngBlob(801, 640, 480),
      width: 640,
      height: 480,
      label: 'bedroom-linen.png',
    });
    const { material } = await createMaterialWithVersion({
      name: 'Belgian Flax Linen',
      sourceImageId: src.id,
      samplePoint: { x: 0.5, y: 0.5, sampledHex: '#D8CFC2' },
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Fabric & Textile' },
      textureBlob: makePngBlob(802, 1024, 1024),
      generationParams: { width: 1024, height: 1024, seamless: true, model: 'gemini-nano-banana-3' },
    });
    const backupSnapshot = await exportLibrarySnapshot();
    await runTwoWaySync(sharedFolder);

    // 2. Device A deletes the material and syncs (creating tombstones locally & remotely)
    await new Promise((r) => setTimeout(r, 10));
    await deleteMaterial(material.id);
    await runTwoWaySync(sharedFolder);
    expect(await listMaterialSummaries()).toHaveLength(0);
    expect(sharedFolder.files.has(`tombstones/mat_${material.id}.json`)).toBe(true);

    // 3. Device A intentionally restores the older backup snapshot and syncs again
    await new Promise((r) => setTimeout(r, 10));
    const importSummary = await importLibrarySnapshot(backupSnapshot);
    expect(importSummary.importedMaterials).toBe(1);

    const postRestoreSync = await runTwoWaySync(sharedFolder);
    expect(postRestoreSync.deletedLocalMaterials).toBe(0);
    expect(postRestoreSync.pushedMaterials).toBe(1);
    expect(await listMaterialSummaries()).toHaveLength(1);

    // 4. Device B syncs and receives the restored material & source photo cleanly
    await switchToDeviceDb('deviceB-restored');
    await runTwoWaySync(sharedFolder);
    const bSummaries = await listMaterialSummaries();
    expect(bSummaries).toHaveLength(1);
    expect(bSummaries[0].material.id).toBe(material.id);
    expect(bSummaries[0].material.name).toBe('Belgian Flax Linen');
    expect(bSummaries[0].sourceImage?.label).toBe('bedroom-linen.png');
  });
});
