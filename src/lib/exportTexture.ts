import { bakeAdjustedBlob } from './imageAdjustments';
import { buildSketchUpSkmBlob, sanitizeSkmSlug } from './skmExporter';
import type { ImageAdjustments, MaterialRecord, MaterialVersionRecord } from '../types/material';

export type ExportFormat = 'png' | 'jpg' | 'skm';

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
  return `${slug}_${dims}${seam}_v${version.versionNumber}.${format}`;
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
