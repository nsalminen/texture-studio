import { putSourceImage } from './db';
import { readImageDimensions } from './hash';
import type { SourceImageRecord } from '../types/material';

const MAX_UPLOAD_BYTES = 40 * 1024 * 1024; // 40 MB
const SUPPORTED_MIME_PREFIXES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
];

export interface IngestResult {
  record: SourceImageRecord;
  deduplicated: boolean;
}

export async function ingestLocalImage(file: File | Blob, labelOverride?: string): Promise<IngestResult> {
  if (file.size === 0) {
    throw new Error('The selected image file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 40 MB browser limit. Please use a smaller reference photo.');
  }

  const mime = file.type.toLowerCase();
  if (mime && !SUPPORTED_MIME_PREFIXES.some((allowed) => mime.startsWith(allowed))) {
    throw new Error(`Unsupported image format (${mime}). Use JPG, PNG, WebP, or AVIF.`);
  }

  const { width, height } = await readImageDimensions(file);
  if (width < 32 || height < 32) {
    throw new Error('Reference image is too small (minimum 32 × 32 px).');
  }

  const label =
    labelOverride ||
    (file instanceof File && file.name ? file.name : `Pasted photo (${width}×${height})`);

  return putSourceImage({
    blob: file,
    width,
    height,
    label,
  });
}

export function extractImageFileFromClipboard(e: ClipboardEvent): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      return item.getAsFile();
    }
  }
  return null;
}
