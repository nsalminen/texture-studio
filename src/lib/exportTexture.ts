import { strToU8, zipSync, type Zippable } from 'fflate';
import { getImageBlob } from './db';
import { blobToArrayBuffer } from './hash';
import { bakeAdjustedBlob } from './imageAdjustments';
import { rotateBlobQuarterTurn, rotatePhysicalScale } from './pbrTransform';
import { formatPhysicalScale } from './units';
import {
  iorToEnscapeSpecularPercent,
  normalizeTextureRotation,
  resolveSurfaceFinish,
  type ImageAdjustments,
  type MaterialRecord,
  type MaterialSummary,
  type MaterialVersionRecord,
  type PhysicalScale,
  type RenderHints,
  type TextureRotation,
} from '../types/material';

export type ExportFormat = 'pbr-zip' | 'png' | 'jpg';

export function sanitizeMaterialSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'material_texture';
}

function blobToExt(blob: Blob): string {
  const lower = blob.type.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  return 'png';
}

export function buildExportFilename(
  material: MaterialRecord,
  version: MaterialVersionRecord,
  format: ExportFormat,
  adjustments?: ImageAdjustments
): string {
  const slug = sanitizeMaterialSlug(material.name).replace(/_/g, '-');
  const rot = normalizeTextureRotation(adjustments?.rotation ?? version.adjustments?.rotation);
  const w = rot === 90 || rot === 270 ? version.generationParams.height : version.generationParams.width;
  const h = rot === 90 || rot === 270 ? version.generationParams.width : version.generationParams.height;
  const dims = `${w}x${h}`;
  const seam = version.generationParams.seamless ? '_seamless' : '';
  if (format === 'pbr-zip') {
    return `${slug}_${dims}${seam}_v${version.versionNumber}.zip`;
  }
  return `${slug}_${dims}${seam}_v${version.versionNumber}.${format}`;
}

export interface PbrPackBlobs {
  materialName: string;
  albedoBlob: Blob;
  normalBlob?: Blob | null;
  roughnessBlob?: Blob | null;
  heightBlob?: Blob | null;
  metalnessBlob?: Blob | null;
  aoBlob?: Blob | null;
  opacityBlob?: Blob | null;
  physicalScale?: PhysicalScale;
  renderHints?: RenderHints;
}

function buildRenderSetupTxt(params: {
  materialName: string;
  colorFile: string;
  normalFile?: string;
  roughnessFile?: string;
  heightFile?: string;
  metalnessFile?: string;
  aoFile?: string;
  opacityFile?: string;
  physicalScale?: PhysicalScale;
  renderHints?: RenderHints;
}): string {
  const scaleLines = params.physicalScale
    ? [
        `Physical Tile Scale:`,
        `  - Inches:      ${formatPhysicalScale(params.physicalScale.widthCm, params.physicalScale.heightCm, 'in')}`,
        `  - Centimeters: ${formatPhysicalScale(params.physicalScale.widthCm, params.physicalScale.heightCm, 'cm')}`,
        `  - Millimeters: ${formatPhysicalScale(params.physicalScale.widthCm, params.physicalScale.heightCm, 'mm')}`,
      ].join('\n')
    : '';

  const surface = params.renderHints ? resolveSurfaceFinish(params.renderHints) : null;
  const specularPct = surface ? iorToEnscapeSpecularPercent(surface.ior) : 50;
  const hasCustomIor = surface ? Math.abs(surface.ior - 1.5) > 0.005 : false;
  const hasMetalness = surface ? surface.metalness > 0.005 : false;
  const hasClearcoat = surface ? surface.clearcoat > 0.005 : false;

  const hintsParts: string[] = [];
  if (surface) {
    hintsParts.push(
      `Roughness: ${surface.roughness.toFixed(2)} (${Math.round(surface.roughness * 100)}%)`
    );
    hintsParts.push(`Metallic: ${Math.round(surface.metalness * 100)}%`);
    hintsParts.push(`IOR: ${surface.ior.toFixed(2)} (Enscape Specular ${specularPct}%)`);
    if (hasClearcoat) {
      hintsParts.push(`Clearcoat: ${Math.round(surface.clearcoat * 100)}%`);
    }
    if (params.normalFile || params.heightFile) {
      hintsParts.push(`Relief: ${surface.reliefAmount.toFixed(2)} (${surface.reliefSource})`);
    }
  }
  const hintsLine = hintsParts.length > 0 ? `Surface Settings: ${hintsParts.join(' | ')}` : '';

  return [
    `${params.materialName} — SketchUp / Enscape / V-Ray Material Pack`,
    '================================================================',
    '',
    scaleLines,
    hintsLine,
    '',
    '1. SKETCHUP (Base Texture & Real-World Scale)',
    `   - Create a New Material in SketchUp, load "${params.colorFile}", and enter the Physical Tile Scale above.`,
    '   - Or load the entire .zip directly via SketchUp PBR Materials Importer.',
    '',
    '2. ENSCAPE (Enscape Material Editor)',
    '   - Select the painted SketchUp material (Albedo & scale are inherited from SketchUp).',
    params.normalFile
      ? `   - Height slot: load "${params.normalFile}" (Type: Normal Map${surface ? `, Amount: ${Math.round(surface.reliefAmount * 100)}%` : ''})`
      : null,
    params.heightFile
      ? `   - OR for 3D relief: load "${params.heightFile}" (Type: Displacement${surface ? `, Relief: ${surface.reliefAmount.toFixed(2)}` : ''}, subtle 0.5–1.5 cm)`
      : null,
    params.roughnessFile
      ? `   - Reflections -> Roughness: load "${params.roughnessFile}"`
      : surface
        ? `   - Reflections -> Roughness: ${Math.round(surface.roughness * 100)}%`
        : null,
    hasCustomIor
      ? `   - Reflections -> Specular: ${specularPct}% (IOR ${surface!.ior.toFixed(2)})`
      : null,
    params.metalnessFile
      ? `   - Reflections -> Metallic: load "${params.metalnessFile}"`
      : hasMetalness
        ? `   - Reflections -> Metallic: ${Math.round(surface!.metalness * 100)}%`
        : null,
    hasClearcoat
      ? `   - Type: Clearcoat (${Math.round(surface!.clearcoat * 100)}% top lacquer / glaze layer)`
      : null,
    params.opacityFile
      ? `   - Transparency -> Mask: load "${params.opacityFile}"`
      : null,
    '',
    '3. V-RAY FOR SKETCHUP (V-Ray Asset Editor)',
    `   - Diffuse (sRGB): inherited from SketchUp (or "${params.colorFile}", Color Space: sRGB)`,
    params.roughnessFile
      ? `   - Reflection -> Roughness: enable "Use Roughness", load "${params.roughnessFile}" (Color Space: Linear / Raw)`
      : surface
        ? `   - Reflection -> Roughness: enable "Use Roughness", set to ${surface.roughness.toFixed(2)}`
        : null,
    surface ? `   - Reflection IOR: ${surface.ior.toFixed(2)}` : null,
    params.metalnessFile
      ? `   - Reflection -> Metalness: load "${params.metalnessFile}" (Color Space: Linear / Raw)`
      : hasMetalness
        ? `   - Reflection -> Metalness: ${surface!.metalness.toFixed(2)}`
        : null,
    hasClearcoat
      ? `   - Coat -> Coat Amount: ${surface!.clearcoat.toFixed(2)} (Coat Glossiness: 0.92)`
      : null,
    params.normalFile
      ? `   - Bump: Mode = "Normal Map (Tangent Space)", load "${params.normalFile}" (Color Space: Linear / Raw, OpenGL +Y${surface ? `, Amount: ${surface.reliefAmount.toFixed(2)}` : ''})`
      : null,
    params.heightFile
      ? `   - Displacement (optional close-up): load "${params.heightFile}" (Color Space: Linear / Raw${surface ? `, Relief: ${surface.reliefAmount.toFixed(2)}` : ''}, Amount: 0.5–1.5 cm)`
      : null,
    params.aoFile
      ? `   - Ambient Occlusion: multiply "${params.aoFile}" with Diffuse (Color Space: Linear / Raw)`
      : null,
    params.opacityFile
      ? `   - Opacity: load "${params.opacityFile}" (Color Space: Linear / Raw)`
      : null,
    '',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

async function appendMaterialToZipEntries(
  entries: Zippable,
  prefix: string,
  slug: string,
  params: PbrPackBlobs
): Promise<void> {
  const colorFile = `${slug}_Color.${blobToExt(params.albedoBlob)}`;
  entries[`${prefix}${colorFile}`] = [
    new Uint8Array(await blobToArrayBuffer(params.albedoBlob)),
    { level: 0 },
  ];

  let normalFile: string | undefined;
  let roughnessFile: string | undefined;
  let heightFile: string | undefined;
  let metalnessFile: string | undefined;
  let aoFile: string | undefined;
  let opacityFile: string | undefined;

  if (params.normalBlob) {
    normalFile = `${slug}_NormalGL.${blobToExt(params.normalBlob)}`;
    entries[`${prefix}${normalFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.normalBlob)),
      { level: 0 },
    ];
  }
  if (params.roughnessBlob) {
    roughnessFile = `${slug}_Roughness.${blobToExt(params.roughnessBlob)}`;
    entries[`${prefix}${roughnessFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.roughnessBlob)),
      { level: 0 },
    ];
  }
  if (params.heightBlob) {
    heightFile = `${slug}_Displacement.${blobToExt(params.heightBlob)}`;
    entries[`${prefix}${heightFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.heightBlob)),
      { level: 0 },
    ];
  }
  if (params.metalnessBlob) {
    metalnessFile = `${slug}_Metalness.${blobToExt(params.metalnessBlob)}`;
    entries[`${prefix}${metalnessFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.metalnessBlob)),
      { level: 0 },
    ];
  }
  if (params.aoBlob) {
    aoFile = `${slug}_AmbientOcclusion.${blobToExt(params.aoBlob)}`;
    entries[`${prefix}${aoFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.aoBlob)),
      { level: 0 },
    ];
  }
  if (params.opacityBlob) {
    opacityFile = `${slug}_Opacity.${blobToExt(params.opacityBlob)}`;
    entries[`${prefix}${opacityFile}`] = [
      new Uint8Array(await blobToArrayBuffer(params.opacityBlob)),
      { level: 0 },
    ];
  }

  entries[`${prefix}render-setup.txt`] = [
    strToU8(
      buildRenderSetupTxt({
        materialName: params.materialName,
        colorFile,
        normalFile,
        roughnessFile,
        heightFile,
        metalnessFile,
        aoFile,
        opacityFile,
        physicalScale: params.physicalScale,
        renderHints: params.renderHints,
      })
    ),
    { level: 6 },
  ];
}

/**
 * Builds an industry-standard PBR `.zip` material pack (`_Color`, `_NormalGL`, `_Roughness`,
 * `_Displacement`, plus optional `_Metalness`, `_AmbientOcclusion`, `_Opacity`, and `render-setup.txt`).
 */
export async function buildPbrPackZipBlob(params: PbrPackBlobs): Promise<Blob> {
  const slug = sanitizeMaterialSlug(params.materialName);
  const entries: Zippable = {};
  await appendMaterialToZipEntries(entries, '', slug, params);

  const zipped = zipSync(entries);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy], { type: 'application/zip' });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function resolveVersionPbrBlobs(
  version: MaterialVersionRecord,
  rotation: TextureRotation = 0
) {
  const refs = version.pbrMaps;
  const [normalRec, roughnessRec, heightRec, metalnessRec, aoRec, opacityRec] = await Promise.all([
    refs?.normalBlobId ? getImageBlob(refs.normalBlobId) : null,
    refs?.roughnessBlobId ? getImageBlob(refs.roughnessBlobId) : null,
    refs?.heightBlobId ? getImageBlob(refs.heightBlobId) : null,
    refs?.metalnessBlobId ? getImageBlob(refs.metalnessBlobId) : null,
    refs?.aoBlobId ? getImageBlob(refs.aoBlobId) : null,
    refs?.opacityBlobId ? getImageBlob(refs.opacityBlobId) : null,
  ]);
  const maybeRotate = (blob: Blob | null, isNormal: boolean) =>
    blob && rotation !== 0 ? rotateBlobQuarterTurn(blob, rotation, isNormal) : Promise.resolve(blob);

  const [normalBlob, roughnessBlob, heightBlob, metalnessBlob, aoBlob, opacityBlob] =
    await Promise.all([
      maybeRotate(normalRec?.blob ?? null, true),
      maybeRotate(roughnessRec?.blob ?? null, false),
      maybeRotate(heightRec?.blob ?? null, false),
      maybeRotate(metalnessRec?.blob ?? null, false),
      maybeRotate(aoRec?.blob ?? null, false),
      maybeRotate(opacityRec?.blob ?? null, false),
    ]);

  return {
    normalBlob,
    roughnessBlob,
    heightBlob,
    metalnessBlob,
    aoBlob,
    opacityBlob,
  };
}

export async function exportMaterialAsset(params: {
  material: MaterialRecord;
  version: MaterialVersionRecord;
  baseBlob: Blob;
  adjustments: ImageAdjustments;
  format: ExportFormat;
}): Promise<string> {
  const { material, version, baseBlob, adjustments, format } = params;
  const rotation = normalizeTextureRotation(adjustments.rotation);
  const filename = buildExportFilename(material, version, format, adjustments);

  if (format === 'png') {
    const baked = await bakeAdjustedBlob(baseBlob, adjustments, 'image/png');
    triggerBrowserDownload(baked, filename);
    return filename;
  }

  if (format === 'jpg') {
    const baked = await bakeAdjustedBlob(baseBlob, adjustments, 'image/jpeg', 0.95);
    triggerBrowserDownload(baked, filename);
    return filename;
  }

  // Standardized Material Pack (.zip)
  const bakedAlbedo = await bakeAdjustedBlob(baseBlob, adjustments, 'image/png');
  const pbrBlobs = await resolveVersionPbrBlobs(version, rotation);
  const zipBlob = await buildPbrPackZipBlob({
    materialName: material.name,
    albedoBlob: bakedAlbedo,
    ...pbrBlobs,
    physicalScale: rotatePhysicalScale(material.metadata.physicalScale, rotation),
    renderHints: material.metadata.renderHints,
  });
  triggerBrowserDownload(zipBlob, filename);
  return filename;
}

export type BundleMaterialInput = PbrPackBlobs;

/**
 * Packs a selected group of materials into a single project-ready `.zip` archive where each
 * material gets its own folder containing baked `_Color`, all attached PBR maps using
 * industry-standard suffixes, and `render-setup.txt` for SketchUp / Enscape / V-Ray.
 */
export async function buildMaterialsBundleZipBlob(
  items: BundleMaterialInput[]
): Promise<{ blob: Blob; filename: string; count: number }> {
  const entries: Zippable = {};
  const usedFolders = new Set<string>();

  for (const item of items) {
    const baseSlug = sanitizeMaterialSlug(item.materialName);
    let folder = baseSlug;
    let suffix = 2;
    while (usedFolders.has(folder)) {
      folder = `${baseSlug}_${suffix}`;
      suffix++;
    }
    usedFolders.add(folder);

    await appendMaterialToZipEntries(entries, `${folder}/`, baseSlug, item);
  }

  const zipped = zipSync(entries);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);

  const dateStamp = new Date().toISOString().slice(0, 10);
  return {
    blob: new Blob([copy], { type: 'application/zip' }),
    filename: `texture-studio-materials-${dateStamp}.zip`,
    count: items.length,
  };
}

/** Exports a selected group of materials from the Library into one organized `.zip` bundle. */
export async function exportSelectedMaterialsZip(
  summaries: MaterialSummary[]
): Promise<{ filename: string; count: number }> {
  if (summaries.length === 0) {
    throw new Error('Select at least one material to export.');
  }

  const bundleItems: BundleMaterialInput[] = [];
  for (const summary of summaries) {
    const { material, activeVersion } = summary;
    const baseRec = summary.activeBlob ?? (await getImageBlob(activeVersion.baseBlobId));
    if (!baseRec) continue;

    const rotation = normalizeTextureRotation(activeVersion.adjustments.rotation);
    const bakedAlbedo = await bakeAdjustedBlob(baseRec.blob, activeVersion.adjustments, 'image/png');
    const pbrBlobs = await resolveVersionPbrBlobs(activeVersion, rotation);

    bundleItems.push({
      materialName: material.name,
      albedoBlob: bakedAlbedo,
      ...pbrBlobs,
      physicalScale: rotatePhysicalScale(material.metadata.physicalScale, rotation),
      renderHints: material.metadata.renderHints,
    });
  }

  if (bundleItems.length === 0) {
    throw new Error('No texture files found for the selected materials.');
  }

  const { blob, filename, count } = await buildMaterialsBundleZipBlob(bundleItems);
  triggerBrowserDownload(blob, filename);
  return { filename, count };
}
