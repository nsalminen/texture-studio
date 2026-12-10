import { attachPbrMapsToVersion, getImageBlob } from './db';
import { loadImageFromBlob } from './hash';
import { invokeNanoBanana, prepareLosslessInputPng } from './nanoBananaClient';
import { buildPbrMapPrompt, normalizePbrRgba } from './pbrPromptBuilder';
import { stitchSeamlessPbrRgba } from './seamlessMath';
import {
  base64ToBlob,
  resampleTextureBlob,
  selectNanoBananaImageConfig,
} from './textureResampler';
import type {
  MaterialRecord,
  MaterialVersionRecord,
  PbrMapType,
} from '../types/material';
import type { StudioSettings } from '../types/settings';

async function postProcessPbrBlob(
  blob: Blob,
  mapType: PbrMapType,
  seamless: boolean
): Promise<Blob> {
  if (typeof document === 'undefined') return blob;
  const img = await loadImageFromBlob(blob);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return blob;

  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  normalizePbrRgba(imgData.data, mapType);
  if (seamless) {
    stitchSeamlessPbrRgba(imgData.data, canvas.width, canvas.height, mapType, 3);
  }
  ctx.putImageData(imgData, 0, 0);

  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return out ?? blob;
}

export interface GeneratePbrMapsRequest {
  material: MaterialRecord;
  version: MaterialVersionRecord;
  mapTypes: PbrMapType[];
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onMapStatus?: (mapType: PbrMapType, state: 'generating' | 'done' | 'error') => void;
}

/**
 * Generates selected pixel-aligned PBR maps (`normal`, `roughness`, `height`) in parallel
 * from an approved diffuse version, normalizes each channel mathematically, and stores them
 * in the deduplicated IndexedDB `imageBlobs` store.
 */
export async function generatePbrMapsForVersion(
  req: GeneratePbrMapsRequest
): Promise<MaterialVersionRecord> {
  if (req.mapTypes.length === 0) {
    throw new Error('Select at least one PBR map type to generate.');
  }

  const baseBlobRec = await getImageBlob(req.version.baseBlobId);
  if (!baseBlobRec) {
    throw new Error('Approved diffuse texture not found in browser cache.');
  }

  const { width, height, seamless } = req.version.generationParams;
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(width, height);
  const losslessInput = await prepareLosslessInputPng(baseBlobRec.blob, 2048);

  const results: Partial<Record<PbrMapType, { blob: Blob; width: number; height: number }>> = {};

  await Promise.all(
    req.mapTypes.map(async (mapType) => {
      req.onMapStatus?.(mapType, 'generating');
      try {
        const prompt = buildPbrMapPrompt({
          mapType,
          width,
          height,
          seamless,
          material: req.material,
        });

        const raw = await invokeNanoBanana({
          settings: req.settings,
          hasServerApiKey: req.hasServerApiKey,
          prompt,
          images: [losslessInput],
          aspectRatio,
          imageSize,
          responseModalities: ['IMAGE'],
          thinkingLevelOverride: 'high',
        });

        const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
        const exactBlob = await resampleTextureBlob(rawBlob, width, height, {
          seamlessWrap: seamless,
        });
        const normalizedBlob = await postProcessPbrBlob(exactBlob, mapType, seamless);

        results[mapType] = { blob: normalizedBlob, width, height };
        req.onMapStatus?.(mapType, 'done');
      } catch (err) {
        req.onMapStatus?.(mapType, 'error');
        throw err;
      }
    })
  );

  return attachPbrMapsToVersion(req.version.id, results);
}
