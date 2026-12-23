import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import {
  createPdfiumEngine,
  deletePageObjects,
  type PdfiumEngine,
} from '../../src/engine/pdfium-ops';
import { addImageObject } from '../../src/engine/pdflib-ops';
import { createSolidRgbaPng } from '../helpers/image-fixture';

const MAX_PAGE_PIXELS = 32 * 1024 * 1024;
const MAX_THUMBNAIL_PIXELS = 1024 * 1024;

async function pdfWithPage(width: number, height: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([width, height]);
  return doc.save();
}

/** Real PNG whose IHDR is rewritten to claim huge dimensions (a decompression bomb header). */
function pngClaiming(width: number, height: number): Uint8Array {
  const png = createSolidRgbaPng(2, 2, 0, 0, 0);
  const view = new DataView(png.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return png;
}

function jpegClaiming(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0, skipped by length
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    height >> 8, height & 0xff, width >> 8, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

describe('untrusted input limits', () => {
  let engine: PdfiumEngine;

  beforeAll(async () => {
    const wasm = await fs.readFile(path.resolve(process.cwd(), 'public', 'pdfium.wasm'));
    engine = await createPdfiumEngine({
      wasmBinary: wasm.buffer,
      fontLoader: async () => new Uint8Array(0),
    });
  });

  it('caps the bitmap for a page with huge dimensions and keeps its aspect ratio', async () => {
    const page = await engine.validateAndInspectPage(await pdfWithPage(14400, 7200), 0, 2);
    expect(page.bitmapWidth * page.bitmapHeight).toBeLessThanOrEqual(MAX_PAGE_PIXELS);
    expect(page.bitmapWidth / page.bitmapHeight).toBeCloseTo(2, 2);
    expect(page.rgba.byteLength).toBe(page.bitmapWidth * page.bitmapHeight * 4);
    expect(page.pageSummary.widthPt).toBe(14400);
  });

  it('caps thumbnails of extremely narrow, tall pages', async () => {
    const thumb = await engine.renderThumbnail(await pdfWithPage(3, 14400), 0, 132);
    expect(thumb.width * thumb.height).toBeLessThanOrEqual(MAX_THUMBNAIL_PIXELS);
  });

  it('does not reduce resolution for ordinary pages at maximum zoom', async () => {
    const page = await engine.validateAndInspectPage(await pdfWithPage(612, 792), 0, 2);
    expect([page.bitmapWidth, page.bitmapHeight]).toEqual([1224, 1584]);
  });

  it('rejects images that declare excessive pixel dimensions before decoding them', async () => {
    const pdf = await pdfWithPage(300, 300);
    for (const imageBytes of [pngClaiming(60000, 60000), jpegClaiming(60000, 60000)]) {
      await expect(addImageObject(pdf, { pageIndex: 0, imageBytes })).rejects.toMatchObject({
        code: 'IMAGE_TOO_LARGE',
      });
    }
  });

  it('rejects oversized image files and mislabelled files', async () => {
    const pdf = await pdfWithPage(300, 300);
    const oversized = new Uint8Array(25 * 1024 * 1024 + 1);
    oversized.set(createSolidRgbaPng(2, 2, 0, 0, 0));
    await expect(
      addImageObject(pdf, { pageIndex: 0, imageBytes: oversized })
    ).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE' });
    await expect(
      addImageObject(pdf, {
        pageIndex: 0,
        imageBytes: new TextEncoder().encode('<svg onload="alert(1)"/>'),
        mimeType: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE' });
  });

  it('reports out-of-memory instead of writing to address 0 when malloc fails', async () => {
    const { mod } = engine;
    const pdf = await pdfWithPage(300, 300);
    const failing = {
      ...engine,
      mod: Object.create(mod, {
        pdfium: {
          value: Object.create(mod.pdfium, {
            wasmExports: { value: { ...mod.pdfium.wasmExports, malloc: () => 0 } },
          }),
        },
      }),
    } as PdfiumEngine;
    await expect(deletePageObjects(failing, pdf, 0, [0])).rejects.toMatchObject({
      code: 'ENGINE_ERROR',
      message: 'Out of WebAssembly memory',
    });
  });
});
