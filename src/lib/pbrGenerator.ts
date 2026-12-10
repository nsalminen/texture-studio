import { attachPbrMapsToVersion, getImageBlob } from './db';
import { loadImageFromBlob } from './hash';
import { invokeNanoBanana, prepareLosslessInputPng } from './nanoBananaClient';
import {
  buildPbrMapPrompt,
  calibrateHeightRgba,
  calibrateRoughnessRgba,
  normalizePbrRgba,
} from './pbrPromptBuilder';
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

async function blobToExactRgba(
  blob: Blob,
  targetWidth?: number,
  targetHeight?: number
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const img = await loadImageFromBlob(blob);
  const width = targetWidth ?? img.naturalWidth;
  const height = targetHeight ?? img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return {
    rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data),
    width,
    height,
  };
}

function rgbaToPngBlob(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PBR PNG map.'));
    }, 'image/png');
  });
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
 * Generates selected pixel-aligned PBR maps (`normal`, `roughness`, `height`) natively in parallel
 * via Nano Banana 3, applying deterministic physical calibration to each channel:
 * - `normal`: native NB3 OpenGL (+Y) perception + direction-preserving positive-Z floor (`nz >= 0.55`)
 * - `roughness`: monochrome calibration + automatic albedo-photocopy inversion detection on matte surfaces
 * - `height`: gentle 3×3 denoise + neutral-centered (`~128`) architectural displacement bounds
 * - plus 3px toroidal edge stitching on seamless maps.
 */
export async function generatePbrMapsForVersion(
  req: GeneratePbrMapsRequest
): Promise<MaterialVersionRecord> {
  if (req.mapTypes.length === 0) {
    throw new Error('Select at least one PBR map type to generate.');
  }

  const baseBlobRec = await getImageBlob(req.version.baseBlobId);
  if (!baseBlobRec) {
    throw new Error('Approved diffuse texture not found in library.');
  }

  const { width, height, seamless } = req.version.generationParams;
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(width, height);
  const losslessInput = await prepareLosslessInputPng(baseBlobRec.blob, 2048);

  // Decode exact-resolution albedo RGBA once when roughness is requested so we can detect
  // desaturated-albedo photocopy failures on dark rustic / matte surfaces.
  const albedoRgba =
    req.mapTypes.includes('roughness') && typeof document !== 'undefined'
      ? (await blobToExactRgba(baseBlobRec.blob, width, height)).rgba
      : undefined;

  const bumpStrength = req.material.metadata.renderHints.bumpStrength;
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

        if (typeof document === 'undefined') {
          results[mapType] = { blob: exactBlob, width, height };
          req.onMapStatus?.(mapType, 'done');
          return;
        }

        const { rgba, width: w, height: h } = await blobToExactRgba(exactBlob, width, height);

        if (mapType === 'normal') {
          normalizePbrRgba(rgba, 'normal');
        } else if (mapType === 'height') {
          calibrateHeightRgba(rgba, w, h, bumpStrength, seamless);
        } else {
          calibrateRoughnessRgba(
            rgba,
            req.material.metadata.finish,
            req.material.metadata.renderHints.roughness,
            albedoRgba
          );
        }

        if (seamless) {
          stitchSeamlessPbrRgba(rgba, w, h, mapType, 3);
        }

        const finalBlob = await rgbaToPngBlob(rgba, w, h);
        results[mapType] = { blob: finalBlob, width: w, height: h };
        req.onMapStatus?.(mapType, 'done');
      } catch (err) {
        req.onMapStatus?.(mapType, 'error');
        throw err;
      }
    })
  );

  return attachPbrMapsToVersion(req.version.id, results);
}
