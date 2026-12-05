import { strToU8, zipSync } from 'fflate';
import { blobToArrayBuffer, createThumbnailBlob } from './hash';
import { CM_PER_INCH } from './units';

export interface BuildSkmInput {
  materialName: string;
  textureBlob: Blob;
  /** Physical repeat dimensions in cm (converted to SketchUp native inches). */
  widthCm: number;
  heightCm: number;
  /** Average/primary RGB color hex, e.g. "#D6C7B2" */
  primaryHex?: string;
  thumbnailBlob?: Blob;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeSkmSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'material_texture';
}

function hexToRgb(hex?: string): { r: number; g: number; b: number } {
  const cleaned = (hex ?? '').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return { r: 210, g: 205, b: 198 };
}

/**
 * Generates a SketchUp-compatible `.skm` archive (ZIP format) containing:
 * - `document.xml` (material definition, RGB fallback, texture reference & physical inches scale)
 * - `documentProperties.xml` (SketchUp Materials Browser title & metadata)
 * - `references.xml` (internal reference manifest)
 * - `doc_thumbnail.png` (64–128px preview icon)
 * - `ref/<slug>.png` (baked exact-resolution diffuse texture)
 */
export async function buildSketchUpSkmBlob(input: BuildSkmInput): Promise<Blob> {
  const safeName = input.materialName.trim() || 'Architectural Material';
  const slug = sanitizeSkmSlug(safeName);
  const ext = input.textureBlob.type === 'image/jpeg' ? 'jpg' : 'png';
  const textureFilename = `${slug}.${ext}`;

  const xScaleInches = Number(Math.max(0.5, input.widthCm / CM_PER_INCH).toFixed(4));
  const yScaleInches = Number(Math.max(0.5, input.heightCm / CM_PER_INCH).toFixed(4));
  const { r, g, b } = hexToRgb(input.primaryHex);
  const avgColorInt = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  const isoNow = new Date().toISOString();

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<materialDocument xmlns="http://sketchup.google.com/schemas/sketchup/1.0/material" xmlns:mat="http://sketchup.google.com/schemas/sketchup/1.0/material" xmlns:r="http://sketchup.google.com/schemas/sketchup/1.0/references" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://sketchup.google.com/schemas/sketchup/1.0/material http://sketchup.google.com/schemas/sketchup/1.0/material.xsd">
  <mat:material name="${escapeXml(safeName)}" type="1" workflow="0" colorRed="${r}" colorGreen="${g}" colorBlue="${b}" materialType="1" colorizeType="0" trans="0.5" useTrans="0" hasTexture="1">
    <mat:texture textureFilename="${escapeXml(textureFilename)}" xScale="${xScaleInches}" yScale="${yScaleInches}" avgColor="${avgColorInt}">
      <mat:images>
        <mat:image id="1" path="${escapeXml(textureFilename)}"/>
      </mat:images>
    </mat:texture>
  </mat:material>
</materialDocument>
`;

  const documentPropertiesXml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<documentProperties xmlns="http://sketchup.google.com/schemas/1.0/documentproperties" xmlns:dp="http://sketchup.google.com/schemas/1.0/documentproperties" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://sketchup.google.com/schemas/1.0/documentproperties http://sketchup.google.com/schemas/1.0/documentproperties.xsd">
  <dp:title>${escapeXml(safeName)}</dp:title>
  <dp:description>Generated with Surface Studio for SketchUp, V-Ray &amp; Enscape</dp:description>
  <dp:creator>Surface Studio</dp:creator>
  <dp:created>${isoNow}</dp:created>
  <dp:modified>${isoNow}</dp:modified>
  <dp:thumbnail>doc_thumbnail.png</dp:thumbnail>
  <dp:generator dp:name="Surface Studio" dp:version="1.0"/>
</documentProperties>
`;

  const referencesXml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<references xmlns="http://sketchup.google.com/schemas/1.0/references" xmlns:r="http://sketchup.google.com/schemas/1.0/references" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://sketchup.google.com/schemas/1.0/references http://sketchup.google.com/schemas/1.0/references.xsd">
  <r:reference id="1" type="image" path="ref/${escapeXml(textureFilename)}"/>
</references>
`;

  const textureBytes = new Uint8Array(await blobToArrayBuffer(input.textureBlob));
  const thumbBlob = input.thumbnailBlob ?? (await createThumbnailBlob(input.textureBlob, 128, 0.88));
  const thumbBytes = new Uint8Array(await blobToArrayBuffer(thumbBlob));

  const zipped = zipSync(
    {
      'document.xml': strToU8(documentXml),
      'documentProperties.xml': strToU8(documentPropertiesXml),
      'references.xml': strToU8(referencesXml),
      'doc_thumbnail.png': thumbBytes,
      [`ref/${textureFilename}`]: textureBytes,
    },
    { level: 6 }
  );

  // Copy into a plain ArrayBuffer-backed Uint8Array so strict TS BlobPart types are satisfied
  const bytesCopy = new Uint8Array(zipped.byteLength);
  bytesCopy.set(zipped);
  return new Blob([bytesCopy], { type: 'application/octet-stream' });
}
