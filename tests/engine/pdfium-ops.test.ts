import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import {
  addTextObject,
  createPdfiumEngine,
  deletePageObjects,
  editExistingTextLine,
  extractFullPageText,
  transformImageObject,
  type PdfiumEngine,
} from '../../src/engine/pdfium-ops';
import { buildTrueTypeSubsetTtf } from '../helpers/ttf-fixture';
import { createSolidRgbaPng } from '../helpers/image-fixture';

const RED_4X4_PNG = createSolidRgbaPng(4, 4, 220, 30, 40, 255);

describe('pdfium-ops — Rendering, Tier-1/2 Text Edit, Add Text & Image Transforms (AC-1..AC-6)', () => {
  let engine: PdfiumEngine;
  let fontLoaderCalls: string[] = [];

  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'pdfium.wasm');
    const wasmBinary = (await fs.readFile(wasmPath)).buffer;
    engine = await createPdfiumEngine({
      wasmBinary,
      fontLoader: async (fileName: string) => {
        fontLoaderCalls.push(fileName);
        const fontPath = path.resolve(process.cwd(), 'public', 'fonts', fileName);
        return new Uint8Array(await fs.readFile(fontPath));
      },
    });
  });

  it('AC-1: validates PDFs, renders 10-page fixture < 2000ms with 0 font fetches, detects scanned pages, and rejects invalid/corrupt/>50MB', async () => {
    fontLoaderCalls = [];

    // Reject empty and non-PDF
    await expect(engine.validateAndInspectPage(new Uint8Array(0), 0, 1)).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });
    await expect(
      engine.validateAndInspectPage(new TextEncoder().encode('NOT A PDF FILE'), 0, 1)
    ).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });
    await expect(
      engine.validateAndInspectPage(new TextEncoder().encode('%PDF-1.7 corruptbrokenxref'), 0, 1)
    ).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });

    // Reject > 50 MB
    const huge = new Uint8Array(50 * 1024 * 1024 + 16);
    huge.set(new TextEncoder().encode('%PDF-1.7\n'), 0);
    await expect(engine.validateAndInspectPage(huge, 0, 1)).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });

    // 10-page valid PDF fixture (page 0 has text, page 1 is 0-text scanned-like blank/image page)
    const doc = await PDFDocument.create();
    for (let i = 0; i < 10; i++) {
      const p = doc.addPage([612, 792]);
      if (i !== 1) {
        p.drawText(`Page ${i + 1} Heading`, { x: 72, y: 700, size: 18 });
      }
    }
    const tenPageBytes = await doc.save();

    const t0 = performance.now();
    const inspected0 = await engine.validateAndInspectPage(tenPageBytes, 0, 1);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(2000);
    expect(fontLoaderCalls).toHaveLength(0);
    expect(inspected0.pages).toHaveLength(10);
    expect(inspected0.bitmapWidth).toBe(612);
    expect(inspected0.bitmapHeight).toBe(792);
    expect(inspected0.notices.isScannedPage).toBe(false);
    expect(inspected0.textLines.length).toBeGreaterThanOrEqual(1);
    expect(inspected0.textLines[0].text).toContain('Page 1 Heading');

    // Page index 1 has 0 text objects -> scanned notice true
    const inspected1 = await engine.validateAndInspectPage(tenPageBytes, 1, 1);
    expect(inspected1.notices.isScannedPage).toBe(true);
  });

  it('AC-2: groups collinear kerning-split runs, performs Tier-1 lossless embedded subset edit preserving size/baseline/color, and supports "" deletion', async () => {
    fontLoaderCalls = [];
    const subsetTtf = await buildTrueTypeSubsetTtf({
      allowedChars: 'Invoice #1024',
      fsType: 0,
    });

    // Create a PDF via PDFium with two collinear kerning-split runs ("Invo" + "ice #1024")
    const seedBytes = await engine.createTestPdfWithEmbeddedFontRuns({
      widthPt: 612,
      heightPt: 792,
      fontBytes: subsetTtf,
      runs: [
        { text: 'Invo', x: 80, y: 640, size: 20, color: { r: 20, g: 60, b: 140, a: 255 } },
        { text: 'ice #1024', x: 118, y: 640, size: 20, color: { r: 20, g: 60, b: 140, a: 255 } },
      ],
    });

    const before = await engine.validateAndInspectPage(seedBytes, 0, 1);
    expect(before.textLines).toHaveLength(1);
    expect(before.textLines[0].text).toBe('Invoice #1024');
    expect(before.textLines[0].objectIndices).toHaveLength(2);
    expect(before.textLines[0].effectiveFontSize).toBeCloseTo(20, 1);

    // Edit using only glyphs already in 'Invoice #1024' -> must be Tier-1 with 0 Tier-2 font fetches!
    const editRes = await editExistingTextLine(engine, seedBytes, {
      pageIndex: 0,
      objectIndices: before.textLines[0].objectIndices,
      newText: 'Invoice #2041',
    });

    expect(editRes.fontTier.tier).toBe('tier1');
    expect(editRes.fontTier.label).toBe('Original embedded font');
    expect(fontLoaderCalls).toHaveLength(0);

    const after = await engine.validateAndInspectPage(editRes.pdfBytes, 0, 1);
    expect(after.textLines).toHaveLength(1);
    const line = after.textLines[0];
    expect(line.text).toBe('Invoice #2041');
    expect(Math.abs(line.effectiveFontSize - 20)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(line.originX - 80)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(line.originY - 640)).toBeLessThanOrEqual(0.5);
    expect(line.color).toEqual({ r: 20, g: 60, b: 140, a: 255 });

    // Empty string "" deletes the text run cleanly
    const delRes = await editExistingTextLine(engine, editRes.pdfBytes, {
      pageIndex: 0,
      objectIndices: line.objectIndices,
      newText: '',
    });
    const afterDel = await engine.validateAndInspectPage(delRes.pdfBytes, 0, 1);
    expect(afterDel.textLines).toHaveLength(0);
    expect(await extractFullPageText(engine, delRes.pdfBytes, 0)).toBe('');
  });

  it('AC-3 & AC-4: falls back to Tier-2 when char missing from subset, leaves 0 ghost text, and preserves RGB(230,242,255) colored background pixels', async () => {
    fontLoaderCalls = [];
    const subsetTtf = await buildTrueTypeSubsetTtf({
      allowedChars: 'LONGOLDTEXT',
      fsType: 0,
    });

    // Build page with colored background RGB(230, 242, 255) via pdf-lib, then add embedded subset text via PDFium
    const bgDoc = await PDFDocument.create();
    const bgPage = bgDoc.addPage([400, 300]);
    bgPage.drawRectangle({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      color: rgb(230 / 255, 242 / 255, 255 / 255),
    });
    const bgBytes = await bgDoc.save();

    const withTextBytes = await engine.insertEmbeddedFontTextOnExistingPdf({
      pdfBytes: bgBytes,
      pageIndex: 0,
      fontBytes: subsetTtf,
      text: 'LONGOLDTEXT',
      x: 50,
      y: 150,
      size: 28,
      color: { r: 15, g: 23, b: 42, a: 255 },
    });

    const before = await engine.validateAndInspectPage(withTextBytes, 0, 1);
    expect(before.textLines).toHaveLength(1);
    const oldBounds = before.textLines[0].bounds;
    expect(oldBounds.right - oldBounds.left).toBeGreaterThan(120);

    // Edit to short string 'HI!' ('H', 'I', '!' are NOT in 'LONGOLDTEXT' subset -> triggers Tier-2!)
    const edited = await editExistingTextLine(engine, withTextBytes, {
      pageIndex: 0,
      objectIndices: before.textLines[0].objectIndices,
      newText: 'HI!',
    });

    expect(edited.fontTier.tier).toBe('tier2');
    expect(edited.fontTier.label).toMatch(/^Matched font: /);
    expect(fontLoaderCalls.length).toBeGreaterThanOrEqual(1);

    // Zero ghost text in FPDFText_GetText!
    const extracted = await extractFullPageText(engine, edited.pdfBytes, 0);
    expect(extracted).not.toContain('LONGOLDTEXT');
    expect(extracted.trim()).toBe('HI!');

    // Render and inspect RGBA pixels inside former glyph box (right half where 'OLDTEXT' used to be, outside 'HI!')
    const after = await engine.validateAndInspectPage(edited.pdfBytes, 0, 1);
    const newBounds = after.textLines[0].bounds;
    const sampleX = Math.round(Math.min(oldBounds.right - 10, newBounds.right + 45));
    const samplePdfY = (oldBounds.bottom + oldBounds.top) / 2;
    const sampleViewportY = Math.round(300 - samplePdfY);

    const pixelOffset = (sampleViewportY * after.bitmapWidth + sampleX) * 4;
    const r = after.rgba[pixelOffset];
    const g = after.rgba[pixelOffset + 1];
    const b = after.rgba[pixelOffset + 2];

    expect(Math.abs(r - 230)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - 242)).toBeLessThanOrEqual(2);
    expect(Math.abs(b - 255)).toBeLessThanOrEqual(2);
  });

  it('AC-5: adds new styled text via PDFium that can be re-selected, edited in place, and deleted', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([500, 500]);
    const blankBytes = await doc.save();

    const addedBytes = await addTextObject(engine, blankBytes, {
      pageIndex: 0,
      x: 90,
      y: 360,
      text: 'Added Note £99',
      fontFamily: 'Tinos',
      fontSize: 18,
      bold: true,
      italic: false,
      color: { r: 180, g: 30, b: 45, a: 255 },
    });

    const inspected = await engine.validateAndInspectPage(addedBytes, 0, 1);
    expect(inspected.textLines).toHaveLength(1);
    expect(inspected.textLines[0].text).toBe('Added Note £99');
    expect(inspected.textLines[0].effectiveFontSize).toBeCloseTo(18, 1);
    expect(inspected.textLines[0].color).toEqual({ r: 180, g: 30, b: 45, a: 255 });

    // Re-edit in place!
    const reEdited = await editExistingTextLine(engine, addedBytes, {
      pageIndex: 0,
      objectIndices: inspected.textLines[0].objectIndices,
      newText: 'Updated Note £150',
    });
    const afterReEdit = await engine.validateAndInspectPage(reEdited.pdfBytes, 0, 1);
    expect(afterReEdit.textLines).toHaveLength(1);
    expect(afterReEdit.textLines[0].text).toBe('Updated Note £150');

    // Delete via deletePageObjects
    const afterDeleteBytes = await deletePageObjects(
      engine,
      reEdited.pdfBytes,
      0,
      afterReEdit.textLines[0].objectIndices
    );
    const afterDelete = await engine.validateAndInspectPage(afterDeleteBytes, 0, 1);
    expect(afterDelete.textLines).toHaveLength(0);
  });

  it('AC-6: moves, resizes (preserving negative d < 0 matrix orientation without flipping), and deletes images within +-1pt', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([500, 500]);
    const img = await doc.embedPng(RED_4X4_PNG);
    page.drawImage(img, { x: 60, y: 100, width: 120, height: 80 });
    let pdfBytes: Uint8Array = await doc.save();

    // Flip image object CTM to negative d < 0 ([120, 0, 0, -80, 60, 180]) to simulate top-down PDF image generator
    pdfBytes = await engine.forceNegativeDImageMatrixForTest(pdfBytes, 0);

    const before = await engine.validateAndInspectPage(pdfBytes, 0, 1);
    expect(before.images).toHaveLength(1);
    expect(before.images[0].matrix.d).toBeLessThan(0);
    expect(before.images[0].bounds.left).toBeCloseTo(60, 0);
    expect(before.images[0].bounds.bottom).toBeCloseTo(100, 0);
    expect(before.images[0].bounds.right).toBeCloseTo(180, 0);
    expect(before.images[0].bounds.top).toBeCloseTo(180, 0);

    // Move & resize to { left: 140, bottom: 200, right: 320, top: 320 } (180x120)
    const targetRect = { left: 140, bottom: 200, right: 320, top: 320 };
    const movedBytes = await transformImageObject(engine, pdfBytes, {
      pageIndex: 0,
      objectIndex: before.images[0].objectIndex,
      oldRect: before.images[0].bounds,
      newRect: targetRect,
    });

    const afterMove = await engine.validateAndInspectPage(movedBytes, 0, 1);
    expect(afterMove.images).toHaveLength(1);
    // Negative d < 0 orientation preserved (not flipped!)
    expect(afterMove.images[0].matrix.d).toBeLessThan(0);
    expect(Math.abs(afterMove.images[0].bounds.left - targetRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterMove.images[0].bounds.bottom - targetRect.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterMove.images[0].bounds.right - targetRect.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterMove.images[0].bounds.top - targetRect.top)).toBeLessThanOrEqual(1);

    // Delete image
    const deletedBytes = await deletePageObjects(engine, movedBytes, 0, [
      afterMove.images[0].objectIndex,
    ]);
    const afterDelete = await engine.validateAndInspectPage(deletedBytes, 0, 1);
    expect(afterDelete.images).toHaveLength(0);
    expect(afterDelete.pageSummary.objectCount).toBe(afterMove.pageSummary.objectCount - 1);
  });
});
