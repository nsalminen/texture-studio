import { strToU8, zipSync } from 'fflate';
import { getImageBlob } from './db';
import { blobToArrayBuffer } from './hash';
import { bakeAdjustedBlob } from './imageAdjustments';
import { buildSketchUpSkmBlob, sanitizeSkmSlug } from './skmExporter';
import { formatPhysicalScale } from './units';
import type {
  ImageAdjustments,
  MaterialRecord,
  MaterialVersionRecord,
  PhysicalScale,
  RenderHints,
} from '../types/material';

export type ExportFormat = 'png' | 'jpg' | 'skm' | 'pbr-zip';

export function buildExportFilename(
  material: MaterialRecord,
  version: MaterialVersionRecord,
  format: ExportFormat
): string {
  const slug = sanitizeSkmSlug(material.name).replace(/_/g, '-');
  if (format === 'skm') {
    return `${slug}_v${version.versionNumber}.skm`;
  }
  const dims = `${version.generationParams.width}x${version.generationParams.height}`;
  const seam = version.generationParams.seamless ? '_seamless' : '';
  if (format === 'pbr-zip') {
    return `${slug}_${dims}${seam}_v${version.versionNumber}_pbr.zip`;
  }
  return `${slug}_${dims}${seam}_v${version.versionNumber}.${format}`;
}

function buildRenderSetupTxt(params: {
  materialName: string;
  slug: string;
  hasSkm: boolean;
  hasNormal: boolean;
  hasRoughness: boolean;
  hasHeight: boolean;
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

  const hintsLine = params.renderHints
    ? `Baseline Roughness: ${params.renderHints.roughness.toFixed(2)} | Reflectivity: ${params.renderHints.reflectivity} | Bump: ${params.renderHints.bumpStrength}`
    : '';

  return [
    `${params.materialName} — SketchUp / Enscape / V-Ray Material Pack`,
    '================================================================',
    '',
    scaleLines,
    hintsLine,
    '',
    '1. SKETCHUP (Base Material & Real-World Scale)',
    params.hasSkm
      ? `   - Import or drag "${params.slug}.skm" into SketchUp Materials and paint onto your face.`
      : `   - Load "${params.slug}_albedo.png" into SketchUp Materials and set the physical scale above.`,
    '   - Real-world scale is embedded in the .skm file automatically.',
    '',
    '2. ENSCAPE (Enscape Material Editor)',
    '   - Select the painted material (Albedo & scale are inherited from SketchUp).',
    params.hasNormal
      ? `   - Height slot: load "${params.slug}_normal.png" (Type: Normal Map)`
      : null,
    params.hasHeight
      ? `   - OR for 3D relief: load "${params.slug}_height.png" (Type: Displacement, subtle 0.5–1.5 cm)`
      : null,
    params.hasRoughness
      ? `   - Reflections -> Roughness: load "${params.slug}_roughness.png"`
      : null,
    '',
    '3. V-RAY FOR SKETCHUP (V-Ray Asset Editor)',
    `   - Diffuse (sRGB): inherited from SketchUp (or "${params.slug}_albedo.png", Color Space: sRGB)`,
    params.hasRoughness
      ? `   - Reflection -> Roughness: enable "Use Roughness", load "${params.slug}_roughness.png" (Color Space: Linear / Raw)`
      : null,
    params.hasNormal
      ? `   - Bump: Mode = "Normal Map (Tangent Space)", load "${params.slug}_normal.png" (Color Space: Linear / Raw, OpenGL +Y)`
      : null,
    params.hasHeight
      ? `   - Displacement (optional close-up): load "${params.slug}_height.png" (Color Space: Linear / Raw, Amount: 0.5–1.5 cm)`
      : null,
    '',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export async function buildPbrPackZipBlob(params: {
  materialName: string;
  albedoBlob: Blob;
  normalBlob?: Blob | null;
  roughnessBlob?: Blob | null;
  heightBlob?: Blob | null;
  skmBlob?: Blob | null;
  physicalScale?: PhysicalScale;
  renderHints?: RenderHints;
}): Promise<Blob> {
  const slug = sanitizeSkmSlug(params.materialName);
  const files: Record<string, Uint8Array> = {
    [`${slug}_albedo.png`]: new Uint8Array(await blobToArrayBuffer(params.albedoBlob)),
  };

  if (params.skmBlob) {
    files[`${slug}.skm`] = new Uint8Array(await blobToArrayBuffer(params.skmBlob));
  }
  if (params.normalBlob) {
    files[`${slug}_normal.png`] = new Uint8Array(await blobToArrayBuffer(params.normalBlob));
  }
  if (params.roughnessBlob) {
    files[`${slug}_roughness.png`] = new Uint8Array(await blobToArrayBuffer(params.roughnessBlob));
  }
  if (params.heightBlob) {
    files[`${slug}_height.png`] = new Uint8Array(await blobToArrayBuffer(params.heightBlob));
  }

  files['render-setup.txt'] = strToU8(
    buildRenderSetupTxt({
      materialName: params.materialName,
      slug,
      hasSkm: Boolean(params.skmBlob),
      hasNormal: Boolean(params.normalBlob),
      hasRoughness: Boolean(params.roughnessBlob),
      hasHeight: Boolean(params.heightBlob),
      physicalScale: params.physicalScale,
      renderHints: params.renderHints,
    })
  );

  const zipped = zipSync(files, { level: 6 });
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

export async function exportMaterialAsset(params: {
  material: MaterialRecord;
  version: MaterialVersionRecord;
  baseBlob: Blob;
  adjustments: ImageAdjustments;
  format: ExportFormat;
}): Promise<string> {
  const { material, version, baseBlob, adjustments, format } = params;
  const filename = buildExportFilename(material, version, format);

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

  if (format === 'pbr-zip') {
    const bakedAlbedo = await bakeAdjustedBlob(baseBlob, adjustments, 'image/png');
    const [normalRec, roughnessRec, heightRec, skmBlob] = await Promise.all([
      version.pbrMaps?.normalBlobId ? getImageBlob(version.pbrMaps.normalBlobId) : null,
      version.pbrMaps?.roughnessBlobId ? getImageBlob(version.pbrMaps.roughnessBlobId) : null,
      version.pbrMaps?.heightBlobId ? getImageBlob(version.pbrMaps.heightBlobId) : null,
      buildSketchUpSkmBlob({
        materialName: material.name,
        textureBlob: bakedAlbedo,
        widthCm: material.metadata.physicalScale.widthCm,
        heightCm: material.metadata.physicalScale.heightCm,
        primaryHex: material.metadata.dominantHexes[0],
      }),
    ]);
    const zipBlob = await buildPbrPackZipBlob({
      materialName: material.name,
      albedoBlob: bakedAlbedo,
      normalBlob: normalRec?.blob,
      roughnessBlob: roughnessRec?.blob,
      heightBlob: heightRec?.blob,
      skmBlob,
      physicalScale: material.metadata.physicalScale,
      renderHints: material.metadata.renderHints,
    });
    triggerBrowserDownload(zipBlob, filename);
    return filename;
  }

  // SketchUp .skm archive
  const bakedPng = await bakeAdjustedBlob(baseBlob, adjustments, 'image/png');
  const skmBlob = await buildSketchUpSkmBlob({
    materialName: material.name,
    textureBlob: bakedPng,
    widthCm: material.metadata.physicalScale.widthCm,
    heightCm: material.metadata.physicalScale.heightCm,
    primaryHex: material.metadata.dominantHexes[0],
  });
  triggerBrowserDownload(skmBlob, filename);
  return filename;
}
