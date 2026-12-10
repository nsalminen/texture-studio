import { zipSync } from 'fflate';
import { getImageBlob } from './db';
import { blobToArrayBuffer } from './hash';
import { bakeAdjustedBlob } from './imageAdjustments';
import { buildSketchUpSkmBlob, sanitizeSkmSlug } from './skmExporter';
import type { ImageAdjustments, MaterialRecord, MaterialVersionRecord } from '../types/material';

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

export async function buildPbrPackZipBlob(params: {
  materialName: string;
  albedoBlob: Blob;
  normalBlob?: Blob | null;
  roughnessBlob?: Blob | null;
  heightBlob?: Blob | null;
}): Promise<Blob> {
  const slug = sanitizeSkmSlug(params.materialName);
  const files: Record<string, Uint8Array> = {
    [`${slug}_albedo.png`]: new Uint8Array(await blobToArrayBuffer(params.albedoBlob)),
  };

  if (params.normalBlob) {
    files[`${slug}_normal.png`] = new Uint8Array(await blobToArrayBuffer(params.normalBlob));
  }
  if (params.roughnessBlob) {
    files[`${slug}_roughness.png`] = new Uint8Array(await blobToArrayBuffer(params.roughnessBlob));
  }
  if (params.heightBlob) {
    files[`${slug}_height.png`] = new Uint8Array(await blobToArrayBuffer(params.heightBlob));
  }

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
    const [normalRec, roughnessRec, heightRec] = await Promise.all([
      version.pbrMaps?.normalBlobId ? getImageBlob(version.pbrMaps.normalBlobId) : null,
      version.pbrMaps?.roughnessBlobId ? getImageBlob(version.pbrMaps.roughnessBlobId) : null,
      version.pbrMaps?.heightBlobId ? getImageBlob(version.pbrMaps.heightBlobId) : null,
    ]);
    const zipBlob = await buildPbrPackZipBlob({
      materialName: material.name,
      albedoBlob: bakedAlbedo,
      normalBlob: normalRec?.blob,
      roughnessBlob: roughnessRec?.blob,
      heightBlob: heightRec?.blob,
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
