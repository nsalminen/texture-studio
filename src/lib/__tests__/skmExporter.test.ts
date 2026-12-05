import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildSketchUpSkmBlob, sanitizeSkmSlug } from '../skmExporter';
import { blobToArrayBuffer } from '../hash';

describe('SketchUp .skm archive exporter', () => {
  it('sanitizes material names into clean filesystem slugs', () => {
    expect(sanitizeSkmSlug('Honed Warm Beige Travertine (12×24)')).toBe(
      'honed_warm_beige_travertine_12_24'
    );
    expect(sanitizeSkmSlug('   ')).toBe('material_texture');
  });

  it('produces a valid SketchUp .skm ZIP containing XML metadata, inch scales, thumbnail, and ref image', async () => {
    const fakePng = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])], {
      type: 'image/png',
    });
    const fakeThumb = new Blob([new Uint8Array([137, 80, 78, 71, 4, 5, 6])], {
      type: 'image/png',
    });

    const skmBlob = await buildSketchUpSkmBlob({
      materialName: 'Rift-Cut Oak & Linen',
      textureBlob: fakePng,
      thumbnailBlob: fakeThumb,
      widthCm: 60.96, // Exact 24 inches
      heightCm: 30.48, // Exact 12 inches
      primaryHex: '#C8B496',
    });

    const bytes = new Uint8Array(await blobToArrayBuffer(skmBlob));
    const files = unzipSync(bytes);

    expect(Object.keys(files).sort()).toEqual([
      'doc_thumbnail.png',
      'document.xml',
      'documentProperties.xml',
      'ref/rift_cut_oak_linen.png',
      'references.xml',
    ]);

    const docXml = strFromU8(files['document.xml']);
    expect(docXml).toContain('name="Rift-Cut Oak &amp; Linen"');
    expect(docXml).toContain('colorRed="200" colorGreen="180" colorBlue="150"');
    expect(docXml).toContain('textureFilename="rift_cut_oak_linen.png"');
    expect(docXml).toContain('xScale="24"');
    expect(docXml).toContain('yScale="12"');

    const propsXml = strFromU8(files['documentProperties.xml']);
    expect(propsXml).toContain('<dp:title>Rift-Cut Oak &amp; Linen</dp:title>');

    const refsXml = strFromU8(files['references.xml']);
    expect(refsXml).toContain('path="ref/rift_cut_oak_linen.png"');
  });
});
