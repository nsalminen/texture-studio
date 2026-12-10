import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addMaterialVersion,
  attachPbrMapsToVersion,
  createMaterialWithVersion,
  deleteMaterial,
  deleteVersion,
  duplicateMaterial,
  getImageBlob,
  getMaterialVersions,
  getSourceImage,
  getStorageStats,
  listMaterialSummaries,
  putSourceImage,
  resetDatabaseForTesting,
  setActiveVersion,
} from '../db';
import { DEFAULT_ADJUSTMENTS, DEFAULT_MATERIAL_METADATA } from '../../types/material';

function makeBlob(text: string, type = 'image/png'): Blob {
  return new Blob([text], { type });
}

describe('Deduplicated IndexedDB storage & version control', () => {
  beforeEach(async () => {
    await resetDatabaseForTesting(`surface-studio-test-${Math.random().toString(36).slice(2)}`);
  });

  it('deduplicates identical source images by SHA-256 hash', async () => {
    const raw = 'room-photo-bytes-v1-living-room';
    const first = await putSourceImage({
      blob: makeBlob(raw, 'image/jpeg'),
      width: 2400,
      height: 1600,
      label: 'living-room.jpg',
      thumbnailBlob: makeBlob('thumb'),
    });
    const second = await putSourceImage({
      blob: makeBlob(raw, 'image/jpeg'),
      width: 2400,
      height: 1600,
      label: 'living-room-duplicate.jpg',
      thumbnailBlob: makeBlob('thumb'),
    });

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.record.id).toBe(first.record.id);

    const stats = await getStorageStats();
    expect(stats.uniqueSourceImageCount).toBe(1);
  });

  it('shares one source image across multiple extracted materials without duplication', async () => {
    const { record: source } = await putSourceImage({
      blob: makeBlob('large-room-photo-bytes'.repeat(50), 'image/jpeg'),
      width: 3000,
      height: 2000,
      label: 'kitchen.jpg',
      thumbnailBlob: makeBlob('thumb'),
    });

    await createMaterialWithVersion({
      name: 'Honed Calacatta Marble',
      sourceImageId: source.id,
      samplePoint: { x: 0.45, y: 0.62 },
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Stone & Marble' },
      textureBlob: makeBlob('marble-texture-png-bytes'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-2.1' },
    });

    await createMaterialWithVersion({
      name: 'Rift Cut White Oak',
      sourceImageId: source.id,
      samplePoint: { x: 0.2, y: 0.85 },
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Wood' },
      textureBlob: makeBlob('oak-texture-png-bytes'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-2.1' },
    });

    const stats = await getStorageStats();
    expect(stats.materialCount).toBe(2);
    expect(stats.uniqueSourceImageCount).toBe(1);
    expect(stats.uniqueTextureBlobCount).toBe(2);
    expect(stats.deduplicatedBytesSaved).toBe(source.byteSize);
  });

  it('creates zero-copy adjustment versions and zero-copy library duplicates', async () => {
    const { record: source } = await putSourceImage({
      blob: makeBlob('source-image-payload-12345', 'image/jpeg'),
      width: 1920,
      height: 1080,
      label: 'salon.jpg',
      thumbnailBlob: makeBlob('thumb'),
    });

    const { material, version: v1 } = await createMaterialWithVersion({
      name: 'Warm Boucle Linen',
      sourceImageId: source.id,
      samplePoint: { x: 0.5, y: 0.5 },
      metadata: { ...DEFAULT_MATERIAL_METADATA, category: 'Fabric & Textile' },
      textureBlob: makeBlob('boucle-texture-binary-payload-99999'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-2.1' },
    });

    // Save non-destructive color adjustment as v2 referencing the SAME baseBlobId
    const { version: v2 } = await addMaterialVersion({
      materialId: material.id,
      parentVersionId: v1.id,
      kind: 'adjust',
      note: 'Slightly warmer and brighter',
      generationParams: v1.generationParams,
      baseBlobId: v1.baseBlobId,
      adjustments: { ...DEFAULT_ADJUSTMENTS, warmth: 14, brightness: 8 },
    });

    expect(v2.versionNumber).toBe(2);
    expect(v2.baseBlobId).toBe(v1.baseBlobId);

    // Duplicate material in library (should share both sourceImageId and baseBlobId!)
    const { material: dupMat, version: dupV1 } = await duplicateMaterial(material.id);

    expect(dupMat.sourceImageId).toBe(source.id);
    expect(dupMat.duplicatedFromMaterialId).toBe(material.id);
    expect(dupMat.duplicatedFromVersionId).toBe(v2.id);
    expect(dupV1.baseBlobId).toBe(v1.baseBlobId);
    expect(dupV1.adjustments.warmth).toBe(14);

    const stats = await getStorageStats();
    expect(stats.materialCount).toBe(2);
    expect(stats.versionCount).toBe(3);
    expect(stats.uniqueSourceImageCount).toBe(1);
    expect(stats.uniqueTextureBlobCount).toBe(1);
    expect(stats.deduplicatedBytesSaved).toBeGreaterThan(0);
  });

  it('garbage collects blobs and source images only when reference count drops to zero', async () => {
    const { record: source } = await putSourceImage({
      blob: makeBlob('shared-source-photo', 'image/jpeg'),
      width: 1200,
      height: 800,
      label: 'study.jpg',
      thumbnailBlob: makeBlob('thumb'),
    });

    const { material: matA, version: matAV1 } = await createMaterialWithVersion({
      name: 'Walnut Veneer',
      sourceImageId: source.id,
      samplePoint: { x: 0.3, y: 0.4 },
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makeBlob('walnut-v1-blob'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-2.1' },
    });

    // Add a refined v2 with a distinct texture blob
    const { version: matAV2 } = await addMaterialVersion({
      materialId: matA.id,
      parentVersionId: matAV1.id,
      kind: 'refine',
      note: 'Less glossy grain',
      generationParams: matAV1.generationParams,
      textureBlob: makeBlob('walnut-v2-blob-distinct'),
    });

    // Duplicate matA from v1 so matAV1.baseBlobId & source.id are shared with matB
    const { material: matB } = await duplicateMaterial(matA.id, { fromVersionId: matAV1.id });

    // Switch active version back to v1, then delete v2 -> v2 blob MUST be reclaimed!
    await setActiveVersion(matA.id, matAV1.id);
    const delV2 = await deleteVersion(matAV2.id);
    expect(delV2.deletedBlobId).toBe(matAV2.baseBlobId);
    expect(await getImageBlob(matAV2.baseBlobId)).toBeNull();

    // Delete matA -> shared v1 blob and shared source image MUST SURVIVE for matB
    const delA = await deleteMaterial(matA.id);
    expect(delA.deletedBlobIds).toEqual([]);
    expect(delA.deletedSourceImageId).toBeNull();
    expect(await getImageBlob(matAV1.baseBlobId)).not.toBeNull();
    expect(await getSourceImage(source.id)).not.toBeNull();

    // Delete matB -> now zero references remain; both blob and source MUST be purged!
    const delB = await deleteMaterial(matB.id);
    expect(delB.deletedBlobIds).toEqual([matAV1.baseBlobId]);
    expect(delB.deletedSourceImageId).toBe(source.id);
    expect(await getImageBlob(matAV1.baseBlobId)).toBeNull();
    expect(await getSourceImage(source.id)).toBeNull();

    const stats = await getStorageStats();
    expect(stats.materialCount).toBe(0);
    expect(stats.versionCount).toBe(0);
    expect(stats.uniqueTextureBlobCount).toBe(0);
    expect(stats.uniqueSourceImageCount).toBe(0);
  });

  it('promotes the latest remaining version when the active version is deleted', async () => {
    const { material, version: v1 } = await createMaterialWithVersion({
      name: 'Travertine Tile',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makeBlob('travertine-v1'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-2.1' },
    });

    const { version: v2 } = await addMaterialVersion({
      materialId: material.id,
      parentVersionId: v1.id,
      kind: 'redo',
      note: 'Redo',
      generationParams: v1.generationParams,
      textureBlob: makeBlob('travertine-v2'),
    });

    const res = await deleteVersion(v2.id);
    expect(res.nextActiveVersionId).toBe(v1.id);

    const versions = await getMaterialVersions(material.id);
    expect(versions).toHaveLength(1);
    expect(versions[0].id).toBe(v1.id);

    const summaries = await listMaterialSummaries();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].activeVersion.id).toBe(v1.id);
  });

  it('deduplicates PBR companion maps across duplicates & adjustments and GCs orphaned PBR blobs', async () => {
    const { material, version: v1 } = await createMaterialWithVersion({
      name: 'Glazed Zellige Tile',
      sourceImageId: null,
      samplePoint: null,
      metadata: DEFAULT_MATERIAL_METADATA,
      textureBlob: makeBlob('zellige-albedo-v1'),
      generationParams: { width: 1000, height: 1000, seamless: true, model: 'gemini-nano-banana-3' },
    });

    const withPbr = await attachPbrMapsToVersion(v1.id, {
      normal: { blob: makeBlob('zellige-normal-blob'), width: 1000, height: 1000 },
      roughness: { blob: makeBlob('zellige-roughness-blob'), width: 1000, height: 1000 },
    });

    expect(withPbr.pbrMaps?.normalBlobId).toBeTruthy();
    expect(withPbr.pbrMaps?.roughnessBlobId).toBeTruthy();

    // Non-destructive color adjustment inherits PBR maps by reference (0 extra blobs)
    const { version: v2 } = await addMaterialVersion({
      materialId: material.id,
      parentVersionId: v1.id,
      kind: 'adjust',
      note: 'Slightly warmer',
      generationParams: v1.generationParams,
      baseBlobId: v1.baseBlobId,
      adjustments: { ...DEFAULT_ADJUSTMENTS, warmth: 10 },
    });
    expect(v2.pbrMaps).toEqual(withPbr.pbrMaps);

    // Duplicating shares all 3 blobs (albedo + normal + roughness)
    const { material: copyMat, version: copyV1 } = await duplicateMaterial(material.id);
    expect(copyV1.pbrMaps).toEqual(withPbr.pbrMaps);

    const statsBeforeDelete = await getStorageStats();
    expect(statsBeforeDelete.uniqueTextureBlobCount).toBe(3);
    expect(statsBeforeDelete.deduplicatedBytesSaved).toBeGreaterThan(0);

    // Deleting original material keeps PBR blobs alive for copyMat
    await deleteMaterial(material.id);
    expect(await getImageBlob(withPbr.pbrMaps!.normalBlobId!)).not.toBeNull();
    expect(await getImageBlob(withPbr.pbrMaps!.roughnessBlobId!)).not.toBeNull();

    // Deleting copyMat reclaims all 3 blobs cleanly
    const delCopy = await deleteMaterial(copyMat.id);
    expect(delCopy.deletedBlobIds).toHaveLength(3);
    expect(await getImageBlob(withPbr.pbrMaps!.normalBlobId!)).toBeNull();
    expect(await getImageBlob(withPbr.pbrMaps!.roughnessBlobId!)).toBeNull();
  });
});
