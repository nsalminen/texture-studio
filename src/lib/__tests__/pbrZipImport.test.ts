// @vitest-environment node
import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  listMaterialSummaries,
  listSourceImages,
  resetDatabaseForTesting,
} from '../db';
import { buildMaterialsBundleZipBlob, buildPbrPackZipBlob } from '../exportTexture';
import {
  classifyPbrFilename,
  cleanMaterialPackTitle,
  importPbrZipPack,
  inferCategoryFromName,
  parsePbrZipEntries,
  parsePhysicalScaleFromRenderSetup,
  parseSurfaceSettingsFromRenderSetup,
  PbrZipImportError,
  unpackArmRgba,
} from '../pbrZipImport';

function makeFakePngBytes(seed: number, width = 1024, height = 1024): Uint8Array {
  const out = new Uint8Array(32);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  out.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
  const view = new DataView(out.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  view.setUint32(24, seed, false);
  view.setUint32(28, seed * 17 + 3, false);
  return out;
}

describe('PBR .zip pack importer (ambientCG, Poly Haven, Poliigon & Texture Studio)', () => {
  beforeEach(async () => {
    await resetDatabaseForTesting(`pbr-zip-test-${Date.now()}-${Math.random()}`);
  });

  it('classifies filenames accurately across ambientCG, Poly Haven, and Poliigon conventions', () => {
    // ambientCG Fabric087_1K-JPG.zip
    expect(classifyPbrFilename('Fabric087_1K-JPG_Color.jpg')?.channel).toBe('diffuse');
    expect(classifyPbrFilename('Fabric087_1K-JPG_NormalGL.jpg')).toMatchObject({
      channel: 'normal',
      needsNormalYFlip: false,
    });
    expect(classifyPbrFilename('Fabric087_1K-JPG_NormalDX.jpg')).toMatchObject({
      channel: 'normal',
      needsNormalYFlip: true,
    });
    expect(classifyPbrFilename('Fabric087_1K-JPG_Roughness.jpg')).toMatchObject({
      channel: 'roughness',
      needsRoughnessInvert: false,
    });
    expect(classifyPbrFilename('Fabric087_1K-JPG_Displacement.jpg')?.channel).toBe('height');
    expect(classifyPbrFilename('Fabric087_1K-JPG_Opacity.jpg')?.channel).toBe('opacity');
    expect(classifyPbrFilename('Fabric087.png')).toBeNull(); // preview render ignored

    // Poly Haven & Poliigon conventions
    expect(classifyPbrFilename('oak_veneer_01_diff_2k.jpg')?.channel).toBe('diffuse');
    expect(classifyPbrFilename('oak_veneer_01_nor_gl_2k.png')?.channel).toBe('normal');
    expect(classifyPbrFilename('oak_veneer_01_ao_2k.jpg')?.channel).toBe('ao');
    expect(classifyPbrFilename('Metal032_1K-JPG_Color.jpg')?.channel).toBe('diffuse');
    expect(classifyPbrFilename('Metal032_1K-JPG_Metalness.jpg')?.channel).toBe('metalness');
    expect(classifyPbrFilename('Plaster_GLOSS_2K.jpg')).toMatchObject({
      channel: 'roughness',
      needsRoughnessInvert: true,
    });
    expect(classifyPbrFilename('oak_veneer_01_arm_2k.jpg')?.channel).toBe('arm');
    expect(classifyPbrFilename('brick_wall_ORM_1k.png')?.channel).toBe('arm');
    expect(classifyPbrFilename('stone_ao_rough_metal.png')?.channel).toBe('arm');
  });

  it('resolves Poly Haven nested textures/ folder names accurately and unpacks ARM channels cleanly', () => {
    const nested = parsePbrZipEntries(
      {
        'oak_veneer_01_2k/textures/oak_veneer_01_diff_2k.jpg': makeFakePngBytes(31),
        'oak_veneer_01_2k/textures/oak_veneer_01_nor_gl_2k.png': makeFakePngBytes(32),
        'oak_veneer_01_2k/textures/oak_veneer_01_arm_2k.jpg': makeFakePngBytes(33),
      },
      'download.zip'
    );
    expect(nested).toHaveLength(1);
    expect(nested[0].name).toBe('Oak Veneer 01');
    expect(nested[0].armPath).toBe('oak_veneer_01_2k/textures/oak_veneer_01_arm_2k.jpg');

    const rootTextures = parsePbrZipEntries(
      {
        'textures/limestone_diff_1k.jpg': makeFakePngBytes(34),
      },
      'honed_limestone_1k.zip'
    );
    expect(rootTextures).toHaveLength(1);
    expect(rootTextures[0].name).toBe('Honed Limestone');

    // Dielectric ARM (B=0) produces AO & Roughness only (no fake black metalness map)
    const dielectricArm = new Uint8ClampedArray([220, 180, 0, 255, 190, 210, 4, 255]);
    const unpackedDielectric = unpackArmRgba(dielectricArm);
    expect(unpackedDielectric.ao[0]).toBe(220);
    expect(unpackedDielectric.roughness[0]).toBe(180);
    expect(unpackedDielectric.metalness).toBeNull();

    // Metallic ARM (B>8) produces AO, Roughness, AND Metalness
    const metallicArm = new Uint8ClampedArray([240, 80, 230, 255]);
    const unpackedMetal = unpackArmRgba(metallicArm);
    expect(unpackedMetal.ao[0]).toBe(240);
    expect(unpackedMetal.roughness[0]).toBe(80);
    expect(unpackedMetal.metalness?.[0]).toBe(230);
  });

  it('cleans archive names, infers interior categories, and parses physical scale from render-setup.txt', () => {
    expect(cleanMaterialPackTitle('Fabric087_1K-JPG.zip')).toBe('Fabric 087');
    expect(cleanMaterialPackTitle('WoodFloor051_2K-PNG.zip')).toBe('Wood Floor 051');
    expect(inferCategoryFromName('Fabric 087')).toBe('Fabric & Textile');
    expect(inferCategoryFromName('Wood Floor 051')).toBe('Wood');
    expect(inferCategoryFromName('Calacatta Marble')).toBe('Stone & Marble');
    expect(inferCategoryFromName('Brushed Brass Metal')).toBe('Metal');

    const scale = parsePhysicalScaleFromRenderSetup(
      'Physical Tile Scale:\n  - Inches: 47.2" × 23.6"\n  - Centimeters: 120 × 60 cm\n'
    );
    expect(scale).toEqual({ widthCm: 120, heightCm: 60 });
  });

  it('imports an ambientCG-style zip preferring NormalGL over NormalDX, ignoring preview renders, and locking predefined maps', async () => {
    const zipped = zipSync({
      'Fabric087.png': makeFakePngBytes(1, 512, 512), // preview sphere - must be ignored
      'Fabric087_1K-JPG_Color.jpg': makeFakePngBytes(2, 1024, 1024),
      'Fabric087_1K-JPG_NormalDX.jpg': makeFakePngBytes(3, 1024, 1024),
      'Fabric087_1K-JPG_NormalGL.jpg': makeFakePngBytes(4, 1024, 1024),
      'Fabric087_1K-JPG_Roughness.jpg': makeFakePngBytes(5, 1024, 1024),
      'Fabric087_1K-JPG_Displacement.jpg': makeFakePngBytes(6, 1024, 1024),
      'Fabric087_1K-JPG_Opacity.jpg': makeFakePngBytes(7, 1024, 1024),
      'Fabric087_1K-JPG.mtlx': strToU8('<materialx/>'),
      'Fabric087_1K-JPG.usdc': strToU8('usdc'),
    });

    const parsed = parsePbrZipEntries(
      {
        'Fabric087.png': makeFakePngBytes(1, 512, 512),
        'Fabric087_1K-JPG_Color.jpg': makeFakePngBytes(2, 1024, 1024),
        'Fabric087_1K-JPG_NormalDX.jpg': makeFakePngBytes(3, 1024, 1024),
        'Fabric087_1K-JPG_NormalGL.jpg': makeFakePngBytes(4, 1024, 1024),
        'Fabric087_1K-JPG_Roughness.jpg': makeFakePngBytes(5, 1024, 1024),
        'Fabric087_1K-JPG_Displacement.jpg': makeFakePngBytes(6, 1024, 1024),
        'Fabric087_1K-JPG_Opacity.jpg': makeFakePngBytes(7, 1024, 1024),
      },
      'Fabric087_1K-JPG.zip'
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].diffusePath).toBe('Fabric087_1K-JPG_Color.jpg');
    expect(parsed[0].maps.normal?.path).toBe('Fabric087_1K-JPG_NormalGL.jpg');
    expect(parsed[0].maps.normal?.needsNormalYFlip).toBe(false);
    expect(parsed[0].maps.opacity?.path).toBe('Fabric087_1K-JPG_Opacity.jpg');

    const copy = new Uint8Array(zipped.byteLength);
    copy.set(zipped);
    const results = await importPbrZipPack(
      new Blob([copy], { type: 'application/zip' }),
      'Fabric087_1K-JPG.zip'
    );
    expect(results).toHaveLength(1);
    expect(results[0].material.name).toBe('Fabric 087');
    expect(results[0].material.metadata.category).toBe('Fabric & Textile');
    expect(results[0].material.sourceImageId).toBeNull();
    expect(results[0].importedMapTypes.sort()).toEqual([
      'height',
      'normal',
      'opacity',
      'roughness',
    ]);
    expect(results[0].version.pbrMapOrigins).toEqual({
      normal: 'imported',
      roughness: 'imported',
      height: 'imported',
      opacity: 'imported',
    });

    // Confirm no fake reference photo was added to Create's Recent Reference Photos
    expect(await listSourceImages()).toHaveLength(0);
    expect(await listMaterialSummaries()).toHaveLength(1);
  });

  it('rejects full Texture Studio library backups with a clear IS_LIBRARY_BACKUP error', async () => {
    const backupZip = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({ schemaVersion: 1, app: 'texture-studio', materials: [] })
      ),
    });
    const copy = new Uint8Array(backupZip.byteLength);
    copy.set(backupZip);

    await expect(
      importPbrZipPack(new Blob([copy], { type: 'application/zip' }), 'texture-studio-library.zip')
    ).rejects.toMatchObject({
      name: 'PbrZipImportError',
      code: 'IS_LIBRARY_BACKUP',
    } satisfies Partial<PbrZipImportError>);
  });

  it('round-trips Texture Studio single and multi-material exported .zip packs seamlessly', async () => {
    const singleZip = await buildPbrPackZipBlob({
      materialName: 'Brushed Antique Brass',
      albedoBlob: new Blob([new Uint8Array(makeFakePngBytes(11, 1024, 1024))], { type: 'image/png' }),
      normalBlob: new Blob([new Uint8Array(makeFakePngBytes(12, 1024, 1024))], { type: 'image/png' }),
      roughnessBlob: new Blob([new Uint8Array(makeFakePngBytes(13, 1024, 1024))], { type: 'image/png' }),
      metalnessBlob: new Blob([new Uint8Array(makeFakePngBytes(14, 1024, 1024))], { type: 'image/png' }),
      aoBlob: new Blob([new Uint8Array(makeFakePngBytes(15, 1024, 1024))], { type: 'image/png' }),
      physicalScale: { widthCm: 80, heightCm: 40 },
      renderHints: {
        roughness: 0.28,
        reflectivity: 'High',
        bumpStrength: 'Subtle',
        metalness: 0.9,
        ior: 1.65,
        clearcoat: 0.35,
        reliefAmount: 0.8,
        reliefSource: 'normal',
      },
    });

    const singleImported = await importPbrZipPack(singleZip, 'brushed-antique-brass_1024x1024.zip');
    expect(singleImported).toHaveLength(1);
    expect(singleImported[0].material.name).toBe('Brushed Antique Brass');
    expect(singleImported[0].material.metadata.category).toBe('Metal');
    expect(singleImported[0].material.metadata.physicalScale).toEqual({ widthCm: 80, heightCm: 40 });
    expect(singleImported[0].material.metadata.renderHints).toMatchObject({
      roughness: 0.28,
      metalness: 0.9,
      ior: 1.65,
      clearcoat: 0.35,
      reliefAmount: 0.8,
      reliefSource: 'normal',
    });
    expect(singleImported[0].importedMapTypes.sort()).toEqual([
      'ao',
      'metalness',
      'normal',
      'roughness',
    ]);

    const parsedSettings = parseSurfaceSettingsFromRenderSetup(
      'Surface Settings: Roughness: 0.32 (32%) | Metallic: 85% | IOR: 1.60 (Enscape Specular 67%) | Clearcoat: 45% | Relief: 0.75 (height)'
    );
    expect(parsedSettings).toEqual({
      roughness: 0.32,
      metalness: 0.85,
      ior: 1.6,
      clearcoat: 0.45,
      reliefAmount: 0.75,
      reliefSource: 'height',
    });

    // Multi-material group bundle
    const bundle = await buildMaterialsBundleZipBlob([
      {
        materialName: 'Warm Oak Plank',
        albedoBlob: new Blob([new Uint8Array(makeFakePngBytes(21, 1024, 1024))], { type: 'image/png' }),
        normalBlob: new Blob([new Uint8Array(makeFakePngBytes(22, 1024, 1024))], { type: 'image/png' }),
      },
      {
        materialName: 'Honed Travertine',
        albedoBlob: new Blob([new Uint8Array(makeFakePngBytes(23, 1024, 1024))], { type: 'image/png' }),
        heightBlob: new Blob([new Uint8Array(makeFakePngBytes(24, 1024, 1024))], { type: 'image/png' }),
      },
    ]);
    const bundleImported = await importPbrZipPack(bundle.blob, bundle.filename);
    expect(bundleImported).toHaveLength(2);
    expect(bundleImported.map((r) => r.material.name).sort()).toEqual([
      'Honed Travertine',
      'Warm Oak Plank',
    ]);
  });
});
