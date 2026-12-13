import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getMessages } from '../i18n/I18nContext';
import { addMaterialVersion, createMaterialWithVersion, getImageBlob, getSourceImage } from './db';
import { createThumbnailBlob, loadImageFromBlob } from './hash';
import { parseMaterialMetadata } from './metadataParser';
import {
  buildFallbackTaggingPrompt,
  buildHeroUpscalePrompt,
  buildSeamHealPrompt,
  buildTextureGenerationPrompt,
  computeUpscaledDimensions,
  normalizeHexColor,
} from './promptBuilder';
import { finalizeHealedSeamBlob, prepareRolledSeamHealInputs } from './seamlessMath';
import { buildDualSurfaceCues } from './surfaceCueBuilder';
import {
  base64ToBlob,
  blobToBase64,
  classifyHexToColorFamily,
  extractDominantHexesFromBlob,
  resampleTextureBlob,
  selectNanoBananaImageConfig,
} from './textureResampler';
import type {
  GenerationParams,
  MaterialMetadata,
  MaterialRecord,
  MaterialVersionRecord,
  SamplePoint,
  SourceImageRecord,
} from '../types/material';
import {
  getActiveModelId,
  supportsThinkingConfig,
  type StudioSettings,
  type StudioThinkingLevel,
} from '../types/settings';

export interface RawGenerationResponse {
  imageBase64: string;
  mimeType: string;
  text: string;
}

export interface ImageInputPart {
  mimeType: string;
  dataBase64: string;
  referenceType?: 'BASE_IMAGE' | 'MASK';
}

type AnnotatedInlinePart = {
  inlineData: { mimeType: string; data: string };
  imageMetadata?: { referenceType: 'BASE_IMAGE' | 'MASK' };
};

function supportsHardMaskInpaint(modelId: string): boolean {
  return modelId.trim().toLowerCase().includes('nano-banana-3');
}

function isMetadataRejectionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('imagemetadata') ||
    msg.includes('referencetype') ||
    msg.includes('unknown name') ||
    msg.includes('invalid json payload') ||
    msg.includes('400')
  );
}

function toSdkThinkingLevel(level?: StudioThinkingLevel): ThinkingLevel | undefined {
  switch (level) {
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
    default:
      return undefined;
  }
}

/**
 * Prepares a lossless PNG input for multi-turn Nano Banana 3 refinement, downscaling
 * only if larger than `maxEdge` to stay comfortably within API payload limits.
 */
export async function prepareLosslessInputPng(blob: Blob, maxEdge = 2048): Promise<ImageInputPart> {
  if (typeof document === 'undefined') {
    return { mimeType: blob.type || 'image/png', dataBase64: await blobToBase64(blob) };
  }
  const img = await loadImageFromBlob(blob);
  const longEdge = Math.max(img.naturalWidth, img.naturalHeight, 1);
  if (longEdge <= maxEdge && blob.type === 'image/png') {
    return { mimeType: 'image/png', dataBase64: await blobToBase64(blob) };
  }
  const scale = Math.min(1, maxEdge / longEdge);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { mimeType: blob.type || 'image/png', dataBase64: await blobToBase64(blob) };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  const finalBlob = pngBlob ?? blob;
  return {
    mimeType: finalBlob.type || 'image/png',
    dataBase64: await blobToBase64(finalBlob),
  };
}

/**
 * Calls Nano Banana either directly via `@google/genai` (when the user entered a BYOK key in Settings,
 * enabling static deployments too) or via `/api/generate` (when using `.env.local` server-side key).
 */
export async function invokeNanoBanana(params: {
  settings: StudioSettings;
  hasServerApiKey: boolean;
  prompt: string;
  images: ImageInputPart[];
  aspectRatio: string;
  imageSize: '1K' | '2K' | '4K';
  responseModalities?: Array<'TEXT' | 'IMAGE'>;
  thinkingLevelOverride?: StudioThinkingLevel;
}): Promise<RawGenerationResponse> {
  const model = getActiveModelId(params.settings);
  const clientKey = params.settings.apiKey.trim();
  const thinkingLevel = params.thinkingLevelOverride ?? params.settings.thinkingLevel;
  const useThinking = supportsThinkingConfig(model);
  const modalities = params.responseModalities ?? ['TEXT', 'IMAGE'];

  if (clientKey) {
    const hasHardMask =
      supportsHardMaskInpaint(model) && params.images.some((img) => Boolean(img.referenceType));

    const buildContents = (includeMetadata: boolean): Array<{ text: string } | AnnotatedInlinePart> => [
      ...params.images.map((img): AnnotatedInlinePart => {
        const part: AnnotatedInlinePart = {
          inlineData: { mimeType: img.mimeType, data: img.dataBase64 },
        };
        if (includeMetadata && img.referenceType) {
          part.imageMetadata = { referenceType: img.referenceType };
        }
        return part;
      }),
      { text: params.prompt },
    ];

    const sdkLevel = useThinking ? toSdkThinkingLevel(thinkingLevel) : undefined;
    const generateConfig = {
      responseModalities: modalities,
      imageConfig: {
        aspectRatio: params.aspectRatio,
        imageSize: params.imageSize,
      },
      ...(sdkLevel ? { thinkingConfig: { thinkingLevel: sdkLevel } } : {}),
    };

    let response;
    if (hasHardMask) {
      try {
        const aiBeta = new GoogleGenAI({
          apiKey: clientKey,
          httpOptions: { apiVersion: 'v1beta' },
        });
        response = await aiBeta.models.generateContent({
          model,
          contents: buildContents(true) as unknown as Parameters<
            typeof aiBeta.models.generateContent
          >[0]['contents'],
          config: generateConfig,
        });
      } catch (err) {
        if (!isMetadataRejectionError(err)) throw err;
        const aiFallback = new GoogleGenAI({ apiKey: clientKey });
        response = await aiFallback.models.generateContent({
          model,
          contents: buildContents(false),
          config: generateConfig,
        });
      }
    } else {
      const ai = new GoogleGenAI({ apiKey: clientKey });
      response = await ai.models.generateContent({
        model,
        contents: buildContents(false),
        config: generateConfig,
      });
    }

    let text = '';
    let imageBase64: string | null = null;
    let mimeType = 'image/png';

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (part.text) {
        text += (text ? '\n' : '') + part.text;
      } else if (part.inlineData?.data && !imageBase64) {
        imageBase64 = part.inlineData.data;
        mimeType = part.inlineData.mimeType ?? 'image/png';
      }
    }

    if (!imageBase64) {
      throw new Error(
        text.trim() ||
          'Nano Banana returned no image. Try clicking a clearer area of the surface or adjusting your note.'
      );
    }

    return { imageBase64, mimeType, text };
  }

  if (!params.hasServerApiKey) {
    throw new Error(
      'Gemini API key not configured. Open Settings to enter your API key or set GEMINI_API_KEY in .env.local.'
    );
  }

  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt: params.prompt,
      images: params.images,
      aspectRatio: params.aspectRatio,
      imageSize: params.imageSize,
      responseModalities: modalities,
      ...(useThinking ? { thinkingLevel } : {}),
    }),
  });

  const payload = (await res.json()) as Partial<RawGenerationResponse> & { error?: string };
  if (!res.ok || !payload.imageBase64) {
    throw new Error(payload.error || `Generation failed (${res.status}).`);
  }

  return {
    imageBase64: payload.imageBase64,
    mimeType: payload.mimeType ?? 'image/png',
    text: payload.text ?? '',
  };
}

/**
 * Fallback semantic tagger via `gemini-2.5-flash` if Nano Banana returns image-only output.
 */
async function invokeFallbackTagger(params: {
  settings: StudioSettings;
  hasServerApiKey: boolean;
  textureBlob: Blob;
}): Promise<string> {
  const thumb = await createThumbnailBlob(params.textureBlob, 384, 0.82);
  const dataBase64 = await blobToBase64(thumb);
  const mimeType = thumb.type || 'image/jpeg';
  const prompt = buildFallbackTaggingPrompt(params.settings.language);
  const clientKey = params.settings.apiKey.trim();

  if (clientKey) {
    const ai = new GoogleGenAI({ apiKey: clientKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ inlineData: { mimeType, data: dataBase64 } }, { text: prompt }],
      config: { responseMimeType: 'application/json' },
    });
    return (
      response.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('\n')
        .trim() ?? ''
    );
  }

  if (!params.hasServerApiKey) return '';

  const res = await fetch('/api/tag', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: { mimeType, dataBase64 },
      prompt,
      model: 'gemini-2.5-flash',
    }),
  });
  if (!res.ok) return '';
  const data = (await res.json()) as { text?: string };
  return data.text ?? '';
}

async function resolveMetadataWithFallback(params: {
  rawText: string;
  textureBlob: Blob;
  settings: StudioSettings;
  hasServerApiKey: boolean;
}): Promise<{ suggestedName: string | null; metadata: MaterialMetadata }> {
  const dominantHexes = await extractDominantHexesFromBlob(params.textureBlob, 5);
  const initialParsed = parseMaterialMetadata(params.rawText, dominantHexes);
  if (initialParsed.hadStructuredJson) {
    return {
      suggestedName: initialParsed.suggestedName,
      metadata: initialParsed.metadata,
    };
  }

  try {
    const fallbackText = await invokeFallbackTagger({
      settings: params.settings,
      hasServerApiKey: params.hasServerApiKey,
      textureBlob: params.textureBlob,
    });
    const fallbackParsed = parseMaterialMetadata(fallbackText, dominantHexes);
    return {
      suggestedName: fallbackParsed.suggestedName,
      metadata: fallbackParsed.metadata,
    };
  } catch {
    return {
      suggestedName: initialParsed.suggestedName,
      metadata: initialParsed.metadata,
    };
  }
}

export interface GenerateMaterialRequest {
  sourceImage: SourceImageRecord;
  samplePoint: SamplePoint;
  width: number;
  height: number;
  seamless: boolean;
  supplementalRequest?: string;
  targetHex?: string;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onStatus?: (stage: string) => void;
}

export async function generateNewMaterial(
  req: GenerateMaterialRequest
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const st = getMessages(req.settings.language).status;
  req.onStatus?.(st.preparingCues);
  const cues = await buildDualSurfaceCues(req.sourceImage.blob, req.samplePoint);
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(req.width, req.height);
  const normalizedHex = normalizeHexColor(req.targetHex) ?? undefined;
  const prompt = buildTextureGenerationPrompt({
    mode: 'initial',
    width: req.width,
    height: req.height,
    seamless: req.seamless,
    samplePoint: req.samplePoint,
    supplementalRequest: req.supplementalRequest,
    targetHex: normalizedHex,
    locale: req.settings.language,
  });

  req.onStatus?.(st.generatingWithNB);
  const raw = await invokeNanoBanana({
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
    prompt,
    images: [
      { mimeType: cues.annotatedMimeType, dataBase64: cues.annotatedBase64 },
      { mimeType: cues.cropMimeType, dataBase64: cues.cropBase64 },
    ],
    aspectRatio,
    imageSize,
  });

  req.onStatus?.(st.resampling(req.width, req.height));
  const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
  const exactBlob = await resampleTextureBlob(rawBlob, req.width, req.height, {
    seamlessWrap: req.seamless,
  });

  req.onStatus?.(st.extractingTags);
  const { suggestedName, metadata } = await resolveMetadataWithFallback({
    rawText: raw.text,
    textureBlob: exactBlob,
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
  });

  const resolvedModel = getActiveModelId(req.settings);
  const generationParams: GenerationParams = {
    width: req.width,
    height: req.height,
    seamless: req.seamless,
    model: resolvedModel,
    ...(supportsThinkingConfig(resolvedModel)
      ? { thinkingLevel: req.settings.thinkingLevel }
      : {}),
    ...(normalizedHex ? { targetHex: normalizedHex } : {}),
  };

  req.onStatus?.(st.caching);
  const initialNotes = [
    normalizedHex ? `Target HEX ${normalizedHex}` : '',
    req.supplementalRequest?.trim() ?? '',
  ]
    .filter(Boolean)
    .join(' · ');

  const { material, version } = await createMaterialWithVersion({
    name: suggestedName ?? `${metadata.primaryColor} ${metadata.subMaterial}`,
    sourceImageId: req.sourceImage.id,
    samplePoint: req.samplePoint,
    metadata,
    textureBlob: exactBlob,
    generationParams,
    note: initialNotes,
  });

  return { material, version };
}

export interface IterateMaterialRequest {
  material: MaterialRecord;
  baseVersion: MaterialVersionRecord;
  mode: 'redo' | 'refine';
  width: number;
  height: number;
  seamless: boolean;
  supplementalRequest?: string;
  /** Carry forward aligned PBR maps when refinement preserves exact 1:1 geometry (e.g. Flatten Lighting). */
  inheritPbrMaps?: boolean;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onStatus?: (stage: string) => void;
}

export async function iterateMaterialVersion(
  req: IterateMaterialRequest
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const st = getMessages(req.settings.language).status;
  req.onStatus?.(st.preparingIteration);

  const images: ImageInputPart[] = [];

  if (req.mode === 'refine') {
    const activeBlobRec = await getImageBlob(req.baseVersion.baseBlobId);
    if (!activeBlobRec) {
      throw new Error('Current texture blob missing from browser cache.');
    }
    const losslessPart = await prepareLosslessInputPng(activeBlobRec.blob, 2048);
    images.push(losslessPart);
  }

  if (req.material.sourceImageId && req.material.samplePoint) {
    const sourceRec = await getSourceImage(req.material.sourceImageId);
    if (sourceRec) {
      const cues = await buildDualSurfaceCues(sourceRec.blob, req.material.samplePoint);
      images.push(
        { mimeType: cues.annotatedMimeType, dataBase64: cues.annotatedBase64 },
        { mimeType: cues.cropMimeType, dataBase64: cues.cropBase64 }
      );
    }
  }

  if (images.length === 0) {
    throw new Error('No source reference or active texture available to iterate from.');
  }

  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(req.width, req.height);
  const prompt = buildTextureGenerationPrompt({
    mode: req.mode,
    width: req.width,
    height: req.height,
    seamless: req.seamless,
    samplePoint: req.material.samplePoint,
    supplementalRequest: req.supplementalRequest,
    locale: req.settings.language,
    includeMetadataJson: false,
  });

  req.onStatus?.(
    req.mode === 'redo' ? st.regeneratingVariation : st.applyingRefinement
  );
  const raw = await invokeNanoBanana({
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
    prompt,
    images,
    aspectRatio,
    imageSize,
    responseModalities: ['IMAGE'],
  });

  req.onStatus?.(st.resampling(req.width, req.height));
  const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
  const exactBlob = await resampleTextureBlob(rawBlob, req.width, req.height, {
    seamlessWrap: req.seamless,
  });

  const dominantHexes = await extractDominantHexesFromBlob(exactBlob, 5);

  const resolvedModel = getActiveModelId(req.settings);
  const generationParams: GenerationParams = {
    width: req.width,
    height: req.height,
    seamless: req.seamless,
    model: resolvedModel,
    ...(supportsThinkingConfig(resolvedModel)
      ? { thinkingLevel: req.settings.thinkingLevel }
      : {}),
  };

  req.onStatus?.(st.savingVersion);
  const note =
    req.supplementalRequest?.trim() ||
    (req.mode === 'redo' ? 'Regenerated from reference surface' : 'Refined texture');

  return addMaterialVersion({
    materialId: req.material.id,
    parentVersionId: req.baseVersion.id,
    kind: req.mode,
    note,
    generationParams,
    textureBlob: exactBlob,
    ...(req.inheritPbrMaps && req.baseVersion.pbrMaps
      ? { pbrMaps: { ...req.baseVersion.pbrMaps } }
      : {}),
    ...(req.inheritPbrMaps && req.baseVersion.pbrMapOrigins
      ? { pbrMapOrigins: { ...req.baseVersion.pbrMapOrigins } }
      : {}),
    ...(dominantHexes.length > 0 ? { metadataPatch: { dominantHexes } } : {}),
  });
}

export interface RecolorMaterialRequest {
  material: MaterialRecord;
  baseVersion: MaterialVersionRecord;
  targetHex: string;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onStatus?: (stage: string) => void;
}

/**
 * Physically re-pigments an approved texture to an exact target HEX code using
 * Nano Banana 3's native HEX color targeting while preserving grain, weave, and grout.
 */
export async function recolorMaterialWithHex(
  req: RecolorMaterialRequest
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const normalizedHex = normalizeHexColor(req.targetHex);
  if (!normalizedHex) {
    throw new Error('Enter a valid 6-digit HEX color (e.g. #D8CFC2).');
  }

  const st = getMessages(req.settings.language).status;
  req.onStatus?.(st.preparingIteration);

  const activeBlobRec = await getImageBlob(req.baseVersion.baseBlobId);
  if (!activeBlobRec) {
    throw new Error('Current texture blob missing from browser cache.');
  }

  const losslessInput = await prepareLosslessInputPng(activeBlobRec.blob, 2048);
  const { width, height, seamless } = req.baseVersion.generationParams;
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(width, height);

  const prompt = buildTextureGenerationPrompt({
    mode: 'recolor',
    width,
    height,
    seamless,
    samplePoint: req.material.samplePoint,
    targetHex: normalizedHex,
    locale: req.settings.language,
    includeMetadataJson: false,
  });

  req.onStatus?.(st.recoloringHex(normalizedHex));
  const raw = await invokeNanoBanana({
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
    prompt,
    images: [losslessInput],
    aspectRatio,
    imageSize,
    responseModalities: ['IMAGE'],
  });

  req.onStatus?.(st.resampling(width, height));
  const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
  const exactBlob = await resampleTextureBlob(rawBlob, width, height, {
    seamlessWrap: seamless,
  });

  const dominantHexes = await extractDominantHexesFromBlob(exactBlob, 5);
  const colorFamily = classifyHexToColorFamily(normalizedHex);

  const activeModel = getActiveModelId(req.settings);
  const generationParams: GenerationParams = {
    width,
    height,
    seamless,
    model: activeModel,
    ...(supportsThinkingConfig(activeModel)
      ? { thinkingLevel: req.settings.thinkingLevel }
      : {}),
    targetHex: normalizedHex,
  };

  req.onStatus?.(st.savingVersion);
  return addMaterialVersion({
    materialId: req.material.id,
    parentVersionId: req.baseVersion.id,
    kind: 'recolor',
    note: `HEX ${normalizedHex}`,
    generationParams,
    textureBlob: exactBlob,
    // Recolor preserves 1:1 physical geometry & surface relief, so existing PBR maps carry forward free
    pbrMaps: req.baseVersion.pbrMaps ? { ...req.baseVersion.pbrMaps } : undefined,
    pbrMapOrigins: req.baseVersion.pbrMapOrigins ? { ...req.baseVersion.pbrMapOrigins } : undefined,
    metadataPatch: {
      dominantHexes: dominantHexes.length > 0 ? dominantHexes : [normalizedHex],
      primaryColor: normalizedHex,
      colorFamily,
    },
  });
}

export interface UpscaleMaterialRequest {
  material: MaterialRecord;
  baseVersion: MaterialVersionRecord;
  targetLongEdge: 2048 | 4096;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onStatus?: (stage: string) => void;
}

/**
 * Upscales an approved texture to 2K (2048px) or 4K (4096px) using Nano Banana 3's
 * high-resolution synthesis while keeping the exact approved pattern layout intact.
 */
export async function upscaleMaterialVersion(
  req: UpscaleMaterialRequest
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const st = getMessages(req.settings.language).status;
  req.onStatus?.(st.preparingIteration);

  const activeBlobRec = await getImageBlob(req.baseVersion.baseBlobId);
  if (!activeBlobRec) {
    throw new Error('Current texture blob missing from browser cache.');
  }

  const { width: curW, height: curH, seamless } = req.baseVersion.generationParams;
  const { width: targetW, height: targetH } = computeUpscaledDimensions(
    curW,
    curH,
    req.targetLongEdge
  );
  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(targetW, targetH);
  const losslessInput = await prepareLosslessInputPng(activeBlobRec.blob, 2048);

  const prompt = buildHeroUpscalePrompt({
    targetWidth: targetW,
    targetHeight: targetH,
    seamless,
    materialName: req.material.name,
  });

  const tierLabel: '2K' | '4K' = req.targetLongEdge === 4096 ? '4K' : '2K';
  req.onStatus?.(st.upscaling(tierLabel));
  const raw = await invokeNanoBanana({
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
    prompt,
    images: [losslessInput],
    aspectRatio,
    imageSize,
    responseModalities: ['IMAGE'],
  });

  req.onStatus?.(st.resampling(targetW, targetH));
  const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
  const exactBlob = await resampleTextureBlob(rawBlob, targetW, targetH, {
    seamlessWrap: seamless,
  });

  const activeModel = getActiveModelId(req.settings);
  const generationParams: GenerationParams = {
    width: targetW,
    height: targetH,
    seamless,
    model: activeModel,
    ...(supportsThinkingConfig(activeModel)
      ? { thinkingLevel: req.settings.thinkingLevel }
      : {}),
  };

  req.onStatus?.(st.savingVersion);
  return addMaterialVersion({
    materialId: req.material.id,
    parentVersionId: req.baseVersion.id,
    kind: 'upscale',
    note: `${targetW}×${targetH} px (${tierLabel})`,
    generationParams,
    textureBlob: exactBlob,
    // Upscale preserves exact 1:1 UV layout, so approved PBR maps stay attached for free
    pbrMaps: req.baseVersion.pbrMaps ? { ...req.baseVersion.pbrMaps } : undefined,
    pbrMapOrigins: req.baseVersion.pbrMapOrigins ? { ...req.baseVersion.pbrMapOrigins } : undefined,
    adjustments: { ...req.baseVersion.adjustments },
  });
}

export interface HealSeamsRequest {
  material: MaterialRecord;
  baseVersion: MaterialVersionRecord;
  settings: StudioSettings;
  hasServerApiKey: boolean;
  onStatus?: (stage: string) => void;
}

/**
 * Eliminates visible tile seams using exact 50% toroidal Roll -> Nano Banana 3 hard-mask
 * bounded inpainting (`BASE_IMAGE` + binary `+` `MASK`) -> cosine-feathered outer-corner
 * composite -> exact reverse roll. Guarantees outer corners stay 100% bit-identical.
 */
export async function healTextureSeams(
  req: HealSeamsRequest
): Promise<{ material: MaterialRecord; version: MaterialVersionRecord }> {
  const st = getMessages(req.settings.language).status;
  req.onStatus?.(st.preparingIteration);

  const activeBlobRec = await getImageBlob(req.baseVersion.baseBlobId);
  if (!activeBlobRec) {
    throw new Error('Current texture blob missing from browser cache.');
  }

  const { width, height } = req.baseVersion.generationParams;
  const fullBundle = await prepareRolledSeamHealInputs(activeBlobRec.blob, width, height);

  // Keep API input payloads comfortably within limits for 4K tiles while preserving exact 1:1
  // binary mask parity, then composite back onto the full-resolution locked outer corners.
  const longEdge = Math.max(width, height, 1);
  const apiBundle =
    longEdge > 2048
      ? await prepareRolledSeamHealInputs(
          activeBlobRec.blob,
          Math.max(64, Math.round((width * 2048) / longEdge)),
          Math.max(64, Math.round((height * 2048) / longEdge))
        )
      : fullBundle;

  const [rolledBase64, maskBase64] = await Promise.all([
    blobToBase64(apiBundle.rolledPngBlob),
    blobToBase64(apiBundle.binaryMaskPngBlob),
  ]);

  const { aspectRatio, imageSize } = selectNanoBananaImageConfig(width, height);
  const prompt = buildSeamHealPrompt({
    width,
    height,
    materialName: req.material.name,
    category: req.material.metadata.category,
    subMaterial: req.material.metadata.subMaterial,
    finish: req.material.metadata.finish,
    pattern: req.material.metadata.pattern,
  });

  req.onStatus?.(st.healingSeams);
  const raw = await invokeNanoBanana({
    settings: req.settings,
    hasServerApiKey: req.hasServerApiKey,
    prompt,
    images: [
      { mimeType: 'image/png', dataBase64: rolledBase64, referenceType: 'BASE_IMAGE' },
      { mimeType: 'image/png', dataBase64: maskBase64, referenceType: 'MASK' },
    ],
    aspectRatio,
    imageSize,
    responseModalities: ['IMAGE'],
  });

  req.onStatus?.(st.resampling(width, height));
  const rawBlob = base64ToBlob(raw.imageBase64, raw.mimeType);
  const healedBlob = await finalizeHealedSeamBlob(fullBundle, rawBlob);

  const activeModel = getActiveModelId(req.settings);
  const generationParams: GenerationParams = {
    ...req.baseVersion.generationParams,
    seamless: true,
    model: activeModel,
    ...(supportsThinkingConfig(activeModel)
      ? { thinkingLevel: req.settings.thinkingLevel }
      : {}),
  };

  req.onStatus?.(st.savingVersion);
  const note = req.baseVersion.generationParams.seamless
    ? 'Hard-mask Roll & Heal'
    : 'Converted to seamless (Roll & Heal)';

  return addMaterialVersion({
    materialId: req.material.id,
    parentVersionId: req.baseVersion.id,
    kind: 'heal-seams',
    note,
    generationParams,
    textureBlob: healedBlob,
    adjustments: { ...req.baseVersion.adjustments },
  });
}
