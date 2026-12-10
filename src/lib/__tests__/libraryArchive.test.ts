// @vitest-environment node
import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MATERIAL_METADATA } from '../../types/material';
import {
  addMaterialVersion,
  attachPbrMapsToVersion,
  createMaterialWithVersion,
  duplicateMaterial,
  listMaterialSummaries,
  putSourceImage,
  resetDatabaseForTesting,
} from '../db';
import { blobToArrayBuffer } from '../hash';
import { buildLibraryArchiveZipBlob, importLibraryArchiveZip } from '../libraryArchive';

function fakeBlob(label: string, type = 'image/png'): Blob {
  return new Blob([`binary-payload:${label}`], { type });
}

describe('Library Export All & Import All archive (.zip)', () => {
  beforeEach(async () => {
    await resetDatabaseForTesting(`archive-test-${Math.random().toString(36).slice(2)}`);
  });

  it('exports a deduplicated ZIP archive and restores all materials, versions, PBR maps, and sources cleanly', async () => {
    const sharedPhoto = await putSourceImage({
      blob: fakeBlob('living-room-photo', 'image/jpeg'),
      width: 2000,
      height: 1500,
      label: 'living-room.jpg',
    });

    const { material: oak, version: oakV1 } = await createMaterialWithVersion({
      name: 'Natural White Oak',
      sourceImageId: sharedPhoto.record.id,
      samplePoint: { x: 0.4, y: 0.7 },
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Wood' },
      textureBlob: fakeBlob('oak-diffuse-v1'),
      generationParams: { width: 1024, height: 1024, seamless: true, model: 'gemini-nano-banana-3' },
    });

    await attachPbrMapsToVersion(oakV1.id, {
      normal: { blob: fakeBlob('oak-normal'), width: 1024, height: 1024 },
      roughness: { blob: fakeBlob('oak-roughness'), width: 1024, height: 1024 },
      height: { blob: fakeBlob('oak-height'), width: 1024, height: 1024 },
    });

    await addMaterialVersion({
      materialId: oak.id,
      parentVersionId: oakV1.id,
      kind: 'adjust',
      note: 'Warmer +12',
      generationParams: oakV1.generationParams,
      baseBlobId: oakV1.baseBlobId,
      adjustments: { hue: 0, saturation: 4, brightness: 0, contrast: 0, warmth: 12, exposure: 0 },
    });

    await duplicateMaterial(oak.id, { newName: 'Smoked Oak Variant' });

    // Export entire library to ZIP
    const archive = await buildLibraryArchiveZipBlob();
    expect(archive.materialCount).toBe(2);
    expect(archive.filename).toMatch(/^texture-studio-library-\d{4}-\d{2}-\d{2}\.zip$/);

    // Inspect ZIP entries: deduplicated (1 source photo + 4 unique image blobs: diffuse + 3 PBR maps)
    const entries = unzipSync(new Uint8Array(await blobToArrayBuffer(archive.blob)));
    const keys = Object.keys(entries);
    expect(keys).toContain('manifest.json');
    expect(keys.filter((k) => k.startsWith('sources/'))).toHaveLength(1);
    expect(keys.filter((k) => k.startsWith('blobs/'))).toHaveLength(4);

    // Wipe IndexedDB completely and restore from archive
    await resetDatabaseForTesting(`archive-restore-${Math.random().toString(36).slice(2)}`);
    expect(await listMaterialSummaries()).toHaveLength(0);

    const firstImport = await importLibraryArchiveZip(archive.blob);
    expect(firstImport.importedMaterials).toBe(2);
    expect(firstImport.skippedMaterials).toBe(0);
    expect(firstImport.importedVersions).toBe(3);
    expect(firstImport.importedSources).toBe(1);

    const restored = await listMaterialSummaries();
    expect(restored).toHaveLength(2);
    const restoredOak = restored.find((s) => s.material.name === 'Natural White Oak');
    expect(restoredOak?.versionCount).toBe(2);
    expect(restoredOak?.activeVersion.adjustments.warmth).toBe(12);
    expect(restoredOak?.activeVersion.pbrMaps?.normalBlobId).toBeTruthy();
    expect(restoredOak?.sourceImage?.label).toBe('living-room.jpg');

    // Re-importing the exact same archive skips duplicates gracefully
    const secondImport = await importLibraryArchiveZip(archive.blob);
    expect(secondImport.importedMaterials).toBe(0);
    expect(secondImport.skippedMaterials).toBe(2);
    expect(await listMaterialSummaries()).toHaveLength(2);
  });
});
