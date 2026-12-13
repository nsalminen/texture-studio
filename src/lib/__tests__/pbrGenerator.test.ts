// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATERIAL_METADATA } from '../../types/material';
import { DEFAULT_STUDIO_SETTINGS } from '../../types/settings';
import {
  createMaterialWithVersion,
  getMaterialVersions,
  resetDatabaseForTesting,
} from '../db';

vi.mock('../nanoBananaClient', () => ({
  prepareLosslessInputPng: vi.fn(async () => ({
    mimeType: 'image/png',
    dataBase64: 'AAAA',
  })),
  invokeNanoBanana: vi.fn(async ({ prompt }: { prompt: string }) => {
    if (prompt.includes('Height / Displacement')) {
      throw new Error('503 Service Unavailable');
    }
    return {
      imageBase64: Buffer.from(prompt.includes('Normal Map') ? 'normal-bytes' : 'rough-bytes').toString('base64'),
      mimeType: 'image/png',
      text: '',
    };
  }),
}));

vi.mock('../textureResampler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../textureResampler')>();
  return {
    ...actual,
    resampleTextureBlob: vi.fn(async (blob: Blob) => blob),
  };
});

import { generatePbrMapsForVersion } from '../pbrGenerator';

describe('generatePbrMapsForVersion partial failure protection', () => {
  beforeEach(async () => {
    await resetDatabaseForTesting(`pbr-gen-test-${Date.now()}-${Math.random()}`);
  });

  it('persists succeeded Normal and Roughness maps when Height fails with a transient API error', async () => {
    const { material, version } = await createMaterialWithVersion({
      name: 'Honed Travertine',
      sourceImageId: null,
      samplePoint: null,
      metadata: {
        ...DEFAULT_MATERIAL_METADATA,
        category: 'Stone & Marble',
        finish: 'Honed',
      },
      textureBlob: new Blob(['diffuse-bytes'], { type: 'image/png' }),
      generationParams: {
        width: 1024,
        height: 1024,
        seamless: true,
        model: 'gemini-nano-banana-3',
      },
    });

    const statuses: Record<string, string> = {};
    await expect(
      generatePbrMapsForVersion({
        material,
        version,
        mapTypes: ['normal', 'roughness', 'height'],
        resolutionMode: '1k',
        settings: { ...DEFAULT_STUDIO_SETTINGS, apiKey: 'test-key' },
        hasServerApiKey: false,
        onMapStatus: (type, state) => {
          statuses[type] = state;
        },
      })
    ).rejects.toThrow(/Saved Normal, Roughness, but Height failed/);

    expect(statuses).toEqual({
      normal: 'done',
      roughness: 'done',
      height: 'error',
    });

    const versions = await getMaterialVersions(material.id);
    expect(versions).toHaveLength(1);
    expect(versions[0].pbrMaps?.normalBlobId).toBeTruthy();
    expect(versions[0].pbrMaps?.roughnessBlobId).toBeTruthy();
    expect(versions[0].pbrMaps?.heightBlobId).toBeUndefined();
    expect(versions[0].pbrMapOrigins).toEqual({
      normal: 'ai',
      roughness: 'ai',
    });
  });
});
