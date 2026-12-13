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
  computePbrDimensions,
  resampleTextureBlob,
  selectNanoBananaImageConfig,
  type PbrResolutionMode,
} from './textureResampler';
import type {
  AiPbrMapType,
  MaterialRecord,
  MaterialVersionRecord,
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
  mapTypes: AiPbrMapType[];
  /** Defaults to `'1k'` so 2K/4K hero textures don't pay 4K surcharges for relief/roughness maps. */
  resolutionMode?: PbrResolutionMode;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onMapStatus?: (mapType: AiPbrMapType, state: 'generating' | 'done' | 'error') => void;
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
  const { width: pbrWidth, height: pbrHeight } = computePbrDimensions(
    width,
    height,
    req.resolutionMode ?? '1k'
  );
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(pbrWidth, pbrHeight);
  const losslessInput = await prepareLosslessInputPng(baseBlobRec.blob, 2048);

  // Decode albedo RGBA at exact PBR target dimensions so roughness calibration matches 1:1
  const albedoRgba =
    req.mapTypes.includes('roughness') && typeof document !== 'undefined'
      ? (await blobToExactRgba(baseBlobRec.blob, pbrWidth, pbrHeight)).rgba
      : undefined;

  const bumpStrength = req.material.metadata.renderHints.bumpStrength;
  const results: Partial<Record<AiPbrMapType, { blob: Blob; width: number; height: number }>> = {};
  const failures: Array<{ mapType: AiPbrMapType; message: string }> = [];

  await Promise.allSettled(
    req.mapTypes.map(async (mapType) => {
      req.onMapStatus?.(mapType, 'generating');
      try {
        const prompt = buildPbrMapPrompt({
          mapType,
          width: pbrWidth,
          height: pbrHeight,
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
        });

        const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
        const exactBlob = await resampleTextureBlob(rawBlob, pbrWidth, pbrHeight, {
          seamlessWrap: seamless,
        });

        if (typeof document === 'undefined') {
          results[mapType] = { blob: exactBlob, width: pbrWidth, height: pbrHeight };
          req.onMapStatus?.(mapType, 'done');
          return;
        }

        const { rgba, width: w, height: h } = await blobToExactRgba(
          exactBlob,
          pbrWidth,
          pbrHeight
        );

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
        failures.push({
          mapType,
          message: err instanceof Error ? err.message : 'Generation failed.',
        });
      }
    })
  );

  const succeededTypes = Object.keys(results) as AiPbrMapType[];
  let updatedVersion: MaterialVersionRecord | null = null;
  if (succeededTypes.length > 0) {
    updatedVersion = await attachPbrMapsToVersion(req.version.id, results, 'ai');
  }

  if (failures.length > 0) {
    const labelOf = (t: AiPbrMapType) =>
      t === 'normal' ? 'Normal' : t === 'roughness' ? 'Roughness' : 'Height';
    const failedLabel = failures.map((f) => labelOf(f.mapType)).join(', ');
    if (succeededTypes.length > 0) {
      const savedLabel = succeededTypes.map(labelOf).join(', ');
      throw new Error(
        `Saved ${savedLabel}, but ${failedLabel} failed (${failures[0].message}). Retry just the failed map.`
      );
    }
    throw new Error(failures[0].message);
  }

  return updatedVersion ?? req.version;
}
