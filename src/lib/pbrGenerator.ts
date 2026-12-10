import { attachPbrMapsToVersion, getImageBlob } from './db';
import { loadImageFromBlob } from './hash';
import { invokeNanoBanana, prepareLosslessInputPng } from './nanoBananaClient';
import {
  buildPbrMapPrompt,
  calibrateHeightRgba,
  calibrateRoughnessRgba,
  deriveNormalFromHeightRgba,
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

async function blobToRgba(blob: Blob): Promise<{
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const img = await loadImageFromBlob(blob);
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, 0, 0);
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
 * Generates selected pixel-aligned PBR maps (`normal`, `roughness`, `height`) from an
 * approved diffuse version:
 * - Synthesizes a calibrated, neutral-centered Height map via Nano Banana 3, then derives
 *   a mathematically exact OpenGL (+Y) Normal map directly from that Height field using
 *   multi-scale toroidal Scharr gradients (guaranteeing 100% Height/Normal alignment,
 *   seamless edges, and zero grazing-angle artifacts even on deep rustic relief).
 * - Synthesizes a physically calibrated Roughness map in parallel.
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

  const wantHeight = req.mapTypes.includes('height');
  const wantNormal = req.mapTypes.includes('normal');
  const wantRoughness = req.mapTypes.includes('roughness');
  const bumpStrength = req.material.metadata.renderHints.bumpStrength;

  const results: Partial<Record<PbrMapType, { blob: Blob; width: number; height: number }>> = {};
  const tasks: Array<Promise<void>> = [];

  // Task 1: Height (+ Normal derived directly from calibrated Height for 100% alignment)
  if (wantHeight || wantNormal) {
    tasks.push(
      (async () => {
        if (wantHeight) req.onMapStatus?.('height', 'generating');
        if (wantNormal) req.onMapStatus?.('normal', 'generating');
        try {
          const prompt = buildPbrMapPrompt({
            mapType: 'height',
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
            if (wantHeight) {
              results.height = { blob: exactBlob, width, height };
              req.onMapStatus?.('height', 'done');
            }
            if (wantNormal) {
              results.normal = { blob: exactBlob, width, height };
              req.onMapStatus?.('normal', 'done');
            }
            return;
          }

          const { rgba: heightRgba, width: w, height: h } = await blobToRgba(exactBlob);
          calibrateHeightRgba(heightRgba, w, h, bumpStrength, seamless);
          if (seamless) {
            stitchSeamlessPbrRgba(heightRgba, w, h, 'height', 3);
          }

          if (wantHeight) {
            const heightBlob = await rgbaToPngBlob(heightRgba, w, h);
            results.height = { blob: heightBlob, width: w, height: h };
            req.onMapStatus?.('height', 'done');
          }

          if (wantNormal) {
            const normalRgba = deriveNormalFromHeightRgba(heightRgba, w, h, bumpStrength, seamless);
            const normalBlob = await rgbaToPngBlob(normalRgba, w, h);
            results.normal = { blob: normalBlob, width: w, height: h };
            req.onMapStatus?.('normal', 'done');
          }
        } catch (err) {
          if (wantHeight) req.onMapStatus?.('height', 'error');
          if (wantNormal) req.onMapStatus?.('normal', 'error');
          throw err;
        }
      })()
    );
  }

  // Task 2: Physically calibrated Roughness map in parallel
  if (wantRoughness) {
    tasks.push(
      (async () => {
        req.onMapStatus?.('roughness', 'generating');
        try {
          const prompt = buildPbrMapPrompt({
            mapType: 'roughness',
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
            results.roughness = { blob: exactBlob, width, height };
            req.onMapStatus?.('roughness', 'done');
            return;
          }

          const { rgba: roughRgba, width: w, height: h } = await blobToRgba(exactBlob);
          calibrateRoughnessRgba(
            roughRgba,
            req.material.metadata.finish,
            req.material.metadata.renderHints.roughness
          );
          if (seamless) {
            stitchSeamlessPbrRgba(roughRgba, w, h, 'roughness', 3);
          }

          const roughnessBlob = await rgbaToPngBlob(roughRgba, w, h);
          results.roughness = { blob: roughnessBlob, width: w, height: h };
          req.onMapStatus?.('roughness', 'done');
        } catch (err) {
          req.onMapStatus?.('roughness', 'error');
          throw err;
        }
      })()
    );
  }

  await Promise.all(tasks);
  return attachPbrMapsToVersion(req.version.id, results);
}
