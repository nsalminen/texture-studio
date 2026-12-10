import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { Plugin } from 'vite';
import { loadEnv } from 'vite';

interface GenerateRequestBody {
  model: string;
  prompt: string;
  images: Array<{
    mimeType: string;
    dataBase64: string;
    referenceType?: 'BASE_IMAGE' | 'MASK';
  }>;
  aspectRatio?: string;
  imageSize?: '1K' | '2K' | '4K';
  thinkingLevel?: 'minimal' | 'medium' | 'high';
  responseModalities?: Array<'TEXT' | 'IMAGE'>;
}

type AnnotatedInlinePart = {
  inlineData: { mimeType: string; data: string };
  imageMetadata?: { referenceType: 'BASE_IMAGE' | 'MASK' };
};

function toSdkThinkingLevel(level?: 'minimal' | 'medium' | 'high'): ThinkingLevel | undefined {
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

function modelSupportsThinking(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.includes('nano-banana-3') || lower.includes('nano-banana-2.1');
}

function modelSupportsHardMask(modelId: string): boolean {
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

interface TagRequestBody {
  image: { mimeType: string; dataBase64: string };
  prompt: string;
  model?: string;
}

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB for high-res reference images

function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request payload too large (max 25 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new Error('Invalid JSON request payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function resolveApiKey(req: IncomingMessage, envKey: string | undefined): string | null {
  const headerKey = req.headers['x-gemini-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim().length > 0) {
    return headerKey.trim();
  }
  if (envKey && envKey.trim().length > 0) {
    return envKey.trim();
  }
  return null;
}

function createApiMiddleware(envKey: string | undefined) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const urlPath = (req.url ?? '').split('?')[0];

    if (urlPath === '/api/config' && req.method === 'GET') {
      sendJson(res, 200, {
        hasServerApiKey: Boolean(envKey && envKey.trim().length > 0),
      });
      return;
    }

    if (urlPath === '/api/generate' && req.method === 'POST') {
      const apiKey = resolveApiKey(req, envKey);
      if (!apiKey) {
        sendJson(res, 401, {
          error:
            'No Gemini API key configured. Add GEMINI_API_KEY in .env.local or enter your key in Settings.',
        });
        return;
      }

      try {
        const body = await readJsonBody<GenerateRequestBody>(req);
        if (!body.model || !body.prompt) {
          sendJson(res, 400, { error: 'Missing required fields: model and prompt.' });
          return;
        }

        const hasHardMask =
          modelSupportsHardMask(body.model) &&
          (body.images ?? []).some((img) => Boolean(img.referenceType));

        const buildContents = (includeMetadata: boolean): Array<{ text: string } | AnnotatedInlinePart> => {
          const parts: Array<{ text: string } | AnnotatedInlinePart> = [];
          for (const img of body.images ?? []) {
            const part: AnnotatedInlinePart = {
              inlineData: {
                mimeType: img.mimeType,
                data: img.dataBase64,
              },
            };
            if (includeMetadata && img.referenceType) {
              part.imageMetadata = { referenceType: img.referenceType };
            }
            parts.push(part);
          }
          parts.push({ text: body.prompt });
          return parts;
        };

        const imageConfig: Record<string, string> = {};
        if (body.aspectRatio) imageConfig.aspectRatio = body.aspectRatio;
        if (body.imageSize) imageConfig.imageSize = body.imageSize;

        const sdkThinkingLevel = modelSupportsThinking(body.model)
          ? toSdkThinkingLevel(body.thinkingLevel)
          : undefined;

        const generateConfig = {
          responseModalities: body.responseModalities ?? ['TEXT', 'IMAGE'],
          ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
          ...(sdkThinkingLevel ? { thinkingConfig: { thinkingLevel: sdkThinkingLevel } } : {}),
        };

        let response;
        if (hasHardMask) {
          try {
            const aiBeta = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
            response = await aiBeta.models.generateContent({
              model: body.model,
              contents: buildContents(true) as unknown as Parameters<
                typeof aiBeta.models.generateContent
              >[0]['contents'],
              config: generateConfig,
            });
          } catch (err) {
            if (!isMetadataRejectionError(err)) throw err;
            const aiFallback = new GoogleGenAI({ apiKey });
            response = await aiFallback.models.generateContent({
              model: body.model,
              contents: buildContents(false),
              config: generateConfig,
            });
          }
        } else {
          const ai = new GoogleGenAI({ apiKey });
          response = await ai.models.generateContent({
            model: body.model,
            contents: buildContents(false),
            config: generateConfig,
          });
        }

        let textOutput = '';
        let imageBase64: string | null = null;
        let imageMimeType: string | null = null;

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.text) {
            textOutput += (textOutput ? '\n' : '') + part.text;
          } else if (part.inlineData?.data && !imageBase64) {
            imageBase64 = part.inlineData.data;
            imageMimeType = part.inlineData.mimeType ?? 'image/png';
          }
        }

        if (!imageBase64) {
          sendJson(res, 502, {
            error:
              textOutput.trim() ||
              'Nano Banana returned no texture image. Try adjusting your sample point or supplemental note.',
            text: textOutput,
          });
          return;
        }

        sendJson(res, 200, {
          imageBase64,
          mimeType: imageMimeType ?? 'image/png',
          text: textOutput,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to generate texture.';
        sendJson(res, 500, { error: message });
      }
      return;
    }

    if (urlPath === '/api/tag' && req.method === 'POST') {
      const apiKey = resolveApiKey(req, envKey);
      if (!apiKey) {
        sendJson(res, 401, { error: 'No Gemini API key configured.' });
        return;
      }

      try {
        const body = await readJsonBody<TagRequestBody>(req);
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
          model: body.model ?? 'gemini-2.5-flash',
          contents: [
            {
              inlineData: {
                mimeType: body.image.mimeType,
                data: body.image.dataBase64,
              },
            },
            { text: body.prompt },
          ],
          config: {
            responseMimeType: 'application/json',
          },
        });

        const textOutput =
          response.candidates?.[0]?.content?.parts
            ?.map((p) => p.text ?? '')
            .join('\n')
            .trim() ?? '';

        sendJson(res, 200, { text: textOutput });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to analyze texture metadata.';
        sendJson(res, 500, { error: message });
      }
      return;
    }

    next();
  };
}

export function geminiProxyPlugin(): Plugin {
  let envKey: string | undefined;

  return {
    name: 'surface-studio-gemini-proxy',
    configResolved(config) {
      const loaded = loadEnv(config.mode, config.root, '');
      envKey = loaded.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    },
    configureServer(server) {
      server.middlewares.use(createApiMiddleware(envKey));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createApiMiddleware(envKey));
    },
  };
}
