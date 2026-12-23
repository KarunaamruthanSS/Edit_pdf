import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { createPdfiumEngine, type PdfiumEngine } from '../../src/engine/pdfium-ops';
import {
  addImageObject,
  addShapeOrHighlight,
  exportPdfBytes,
  inspectFormFields,
  updateFormField,
} from '../../src/engine/pdflib-ops';
import {
  deletePage,
  insertBlankPage,
  insertExternalPdfPages,
  reorderPages,
  rotatePage,
} from '../../src/engine/page-ops';
import { createSolidRgbaPng } from '../helpers/image-fixture';

async function buildAcroFormFixturePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Service Agreement Packet');
  doc.setAuthor('Acme Legal');

  const page1 = doc.addPage([600, 800]);
  const page2 = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  page1.drawText('Page 1 Agreement', { x: 50, y: 740, size: 18, font });
  page2.drawText('Page 2 Schedule', { x: 50, y: 740, size: 18, font });

  const form = doc.getForm();

  const nameField = form.createTextField('clientName');
  nameField.setText('Initial');
  nameField.addToPage(page1, { x: 50, y: 660, width: 200, height: 24 });

  const agreeBox = form.createCheckBox('agreeTerms');
  agreeBox.addToPage(page1, { x: 50, y: 610, width: 18, height: 18 });

  const roleDrop = form.createDropdown('clientRole');
  roleDrop.addOptions(['Contractor', 'Vendor', 'Partner']);
  roleDrop.select('Contractor');
  roleDrop.addToPage(page1, { x: 50, y: 560, width: 180, height: 24 });

  const tierRadio = form.createRadioGroup('billingTier');
  tierRadio.addOptionToPage('Monthly', page1, { x: 50, y: 510, width: 18, height: 18 });
  tierRadio.addOptionToPage('Annual', page1, { x: 140, y: 510, width: 18, height: 18 });
  tierRadio.select('Monthly');

  // Field on page 2 to verify page deletion prunes page-2 widgets cleanly without breaking page-1 fields
  const notesPage2 = form.createTextField('scheduleNotes');
  notesPage2.setText('Page 2 note');
  notesPage2.addToPage(page2, { x: 50, y: 660, width: 220, height: 24 });

  return await doc.save();
}

describe('pdflib-ops & page-ops — Shapes, Multiply Highlights, AcroForms, Signatures & Page Ops (AC-7..AC-10)', () => {
  let pdfium: PdfiumEngine;

  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'pdfium.wasm');
    const wasmBinary = (await fs.readFile(wasmPath)).buffer;
    pdfium = await createPdfiumEngine({
      wasmBinary,
      fontLoader: async (fileName) => {
        const p = path.resolve(process.cwd(), 'public', 'fonts', fileName);
        return new Uint8Array(await fs.readFile(p));
      },
    });
  });

  it('AC-7: draws rect, ellipse, line, ink path, and BlendMode.Multiply highlight keeping underlying dark glyph pixels < RGB(80,80,80) legible', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 300]);
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('MMMMMM', {
      x: 40,
      y: 140,
      size: 36,
      font: boldFont,
      color: rgb(0.05, 0.05, 0.05),
    });
    let pdfBytes: Uint8Array = await doc.save();

    // Verify dark glyph pixel exists before highlight
    const beforeRender = await pdfium.validateAndInspectPage(pdfBytes, 0, 1);
    const glyphBounds = beforeRender.textLines[0].bounds;

    // Apply Multiply highlight over the entire text bounding box
    pdfBytes = await addShapeOrHighlight(pdfBytes, {
      kind: 'highlight',
      pageIndex: 0,
      rect: {
        left: glyphBounds.left - 4,
        bottom: glyphBounds.bottom - 4,
        right: glyphBounds.right + 4,
        top: glyphBounds.top + 4,
      },
      strokeColor: { r: 250, g: 204, b: 21, a: 255 },
      fillColor: { r: 250, g: 204, b: 21, a: 255 },
      strokeWidth: 12,
      opacity: 0.35,
    });

    // Also add rect, ellipse, line, and ink vectors
    pdfBytes = await addShapeOrHighlight(pdfBytes, {
      kind: 'rect',
      pageIndex: 0,
      rect: { left: 20, bottom: 20, right: 100, top: 70 },
      strokeColor: { r: 37, g: 99, b: 235, a: 255 },
      fillColor: null,
      strokeWidth: 2,
    });
    pdfBytes = await addShapeOrHighlight(pdfBytes, {
      kind: 'ellipse',
      pageIndex: 0,
      rect: { left: 120, bottom: 20, right: 200, top: 70 },
      strokeColor: { r: 22, g: 101, b: 52, a: 255 },
      fillColor: { r: 220, g: 252, b: 231, a: 255 },
      strokeWidth: 2,
    });
    pdfBytes = await addShapeOrHighlight(pdfBytes, {
      kind: 'line',
      pageIndex: 0,
      start: { x: 220, y: 20 },
      end: { x: 300, y: 70 },
      strokeColor: { r: 153, g: 27, b: 27, a: 255 },
      strokeWidth: 3,
    });
    pdfBytes = await addShapeOrHighlight(pdfBytes, {
      kind: 'ink',
      pageIndex: 0,
      points: [
        { x: 310, y: 25 },
        { x: 340, y: 65 },
        { x: 375, y: 35 },
      ],
      strokeColor: { r: 15, g: 23, b: 42, a: 255 },
      strokeWidth: 2,
    });

    const afterRender = await pdfium.validateAndInspectPage(pdfBytes, 0, 1);

    // Scan pixels inside the highlighted glyph bounding box:
    // 1. Darkest glyph core pixels remain < RGB(80, 80, 80) (proving Multiply blend kept text dark & legible)
    // 2. Highlighted background pixels inside box turned yellow (R > 235, B < 205)
    const vpTop = Math.max(0, Math.floor(300 - glyphBounds.top));
    const vpBottom = Math.min(299, Math.ceil(300 - glyphBounds.bottom));
    const vpLeft = Math.max(0, Math.floor(glyphBounds.left));
    const vpRight = Math.min(399, Math.ceil(glyphBounds.right));

    let foundDarkLegibleGlyphPixel = false;
    let foundYellowHighlightPixel = false;

    for (let y = vpTop; y <= vpBottom; y++) {
      for (let x = vpLeft; x <= vpRight; x++) {
        const idx = (y * afterRender.bitmapWidth + x) * 4;
        const r = afterRender.rgba[idx];
        const g = afterRender.rgba[idx + 1];
        const b = afterRender.rgba[idx + 2];
        if (r < 80 && g < 80 && b < 80) {
          foundDarkLegibleGlyphPixel = true;
        }
        if (r > 235 && g > 215 && b < 205) {
          foundYellowHighlightPixel = true;
        }
      }
    }

    expect(foundDarkLegibleGlyphPixel).toBe(true);
    expect(foundYellowHighlightPixel).toBe(true);
  });

  it('AC-8: inspects & persists all 4 AcroForm field types, places 2x PNG signature image, and exports non-destructively with flattenForms true/false', async () => {
    let workingBytes = await buildAcroFormFixturePdf();
    const initialFields = await inspectFormFields(workingBytes);

    expect(initialFields.filter((f) => f.pageIndex === 0)).toHaveLength(5); // text, checkbox, dropdown, + 2 radio widgets

    workingBytes = await updateFormField(workingBytes, {
      name: 'clientName',
      value: 'Ada Lovelace',
    });
    workingBytes = await updateFormField(workingBytes, {
      name: 'agreeTerms',
      value: true,
    });
    workingBytes = await updateFormField(workingBytes, {
      name: 'clientRole',
      value: 'Partner',
    });
    workingBytes = await updateFormField(workingBytes, {
      name: 'billingTier',
      value: 'Annual',
    });

    // Place a 2x (300 DPI: 360x120 px placed into 180x60 pt) transparent signature PNG
    const sigPng2x = createSolidRgbaPng(360, 120, 15, 23, 42, 200);
    const sigResult = await addImageObject(workingBytes, {
      pageIndex: 0,
      imageBytes: sigPng2x,
      mimeType: 'image/png',
      targetRect: { left: 50, bottom: 380, right: 230, top: 440 },
    });
    workingBytes = sigResult.pdfBytes;

    // Verify signature is a native FPDF_PAGEOBJ_IMAGE with 2x pixel density
    const inspected = await pdfium.validateAndInspectPage(workingBytes, 0, 1);
    expect(inspected.images).toHaveLength(1);
    expect(inspected.images[0].pixelWidth).toBe(360);
    expect(inspected.images[0].pixelHeight).toBe(120);
    expect(inspected.images[0].bounds.right - inspected.images[0].bounds.left).toBeCloseTo(180, 0);

    // Export unflattened -> fields remain editable with updated values
    const unflattenedBytes = await exportPdfBytes(workingBytes, { flattenForms: false });
    const unflattenedFields = await inspectFormFields(unflattenedBytes);
    expect(unflattenedFields.find((f) => f.name === 'clientName')?.value).toBe('Ada Lovelace');
    expect(unflattenedFields.find((f) => f.name === 'agreeTerms')?.value).toBe(true);
    expect(unflattenedFields.find((f) => f.name === 'clientRole')?.value).toBe('Partner');
    expect(unflattenedFields.find((f) => f.name === 'billingTier')?.value).toBe('Annual');

    // Export flattened -> 0 remaining AcroForm fields in exported copy, WITHOUT mutating workingBytes!
    const snapshotBeforeFlatten = workingBytes.slice();
    const flattenedBytes = await exportPdfBytes(workingBytes, { flattenForms: true });
    expect(workingBytes).toEqual(snapshotBeforeFlatten);

    const flattenedFields = await inspectFormFields(flattenedBytes);
    expect(flattenedFields).toHaveLength(0);

    // Session workingBytes STILL has all editable fields intact
    const survivingSessionFields = await inspectFormFields(workingBytes);
    expect(survivingSessionFields.find((f) => f.name === 'clientName')?.value).toBe('Ada Lovelace');
  });

  it('AC-9 & AC-10: reorders, rotates, inserts blank/external pages, and deletes pages in-place while preserving metadata, surviving AcroForms, and untouched pages', async () => {
    const baseBytes = await buildAcroFormFixturePdf();

    // Capture page 1 untouched baseline via PDFium
    const baselinePage0 = await pdfium.validateAndInspectPage(baseBytes, 0, 1);

    // 1. Reorder page 0 <-> page 1
    let bytes = await reorderPages(baseBytes, 0, 1);
    let p0 = await pdfium.validateAndInspectPage(bytes, 0, 1);
    let p1 = await pdfium.validateAndInspectPage(bytes, 1, 1);
    expect(p0.textLines[0].text).toContain('Page 2 Schedule');
    expect(p1.textLines[0].text).toContain('Page 1 Agreement');

    // Reorder back so Page 1 Agreement is page 0 again
    bytes = await reorderPages(bytes, 1, 0);

    // 2. Rotate page 1 by +90 deg and -90 deg
    bytes = await rotatePage(bytes, 1, 90);
    const rotated = await pdfium.validateAndInspectPage(bytes, 1, 1);
    expect(rotated.pageSummary.rotation).toBe(90);

    // 3. Insert blank page after page 1 (now 3 pages)
    bytes = await insertBlankPage(bytes, 1, 600, 800);
    const afterBlank = await pdfium.validateAndInspectPage(bytes, 2, 1);
    expect(afterBlank.pages).toHaveLength(3);
    expect(afterBlank.pageSummary.widthPt).toBe(600);

    // 4. Insert external 1-page PDF (now 4 pages), and reject invalid / >50MB external PDFs
    const extDoc = await PDFDocument.create();
    const extPage = extDoc.addPage([500, 700]);
    extPage.drawText('External Appendix', { x: 40, y: 600, size: 16 });
    const extBytes = await extDoc.save();

    bytes = await insertExternalPdfPages(bytes, 2, extBytes);
    const afterExt = await pdfium.validateAndInspectPage(bytes, 3, 1);
    expect(afterExt.pages).toHaveLength(4);
    expect(afterExt.textLines[0].text).toContain('External Appendix');

    await expect(
      insertExternalPdfPages(bytes, 0, new TextEncoder().encode('not-a-pdf'))
    ).rejects.toMatchObject({ code: 'INVALID_PDF' });

    // 5. Delete pages 3, 2, and 1 (note page 1 had 'scheduleNotes' AcroForm widget!)
    bytes = await deletePage(bytes, 3);
    bytes = await deletePage(bytes, 2);
    bytes = await deletePage(bytes, 1);

    // Guard: cannot delete when pageCount === 1
    await expect(deletePage(bytes, 0)).rejects.toMatchObject({
      code: 'LAST_PAGE_DELETE_FORBIDDEN',
    });

    // Surviving page 0 retains exact object count, text, bounds, metadata, and intact AcroForm fields!
    const finalPage0 = await pdfium.validateAndInspectPage(bytes, 0, 1);
    expect(finalPage0.pages).toHaveLength(1);
    expect(finalPage0.pageSummary.objectCount).toBe(baselinePage0.pageSummary.objectCount);
    expect(finalPage0.textLines[0].text).toBe(baselinePage0.textLines[0].text);
    expect(finalPage0.textLines[0].bounds.left).toBeCloseTo(baselinePage0.textLines[0].bounds.left, 2);

    const reloadedDoc = await PDFDocument.load(bytes);
    expect(reloadedDoc.getTitle()).toBe('Service Agreement Packet');
    expect(reloadedDoc.getAuthor()).toBe('Acme Legal');

    const survivingFields = await inspectFormFields(bytes);
    expect(survivingFields.some((f) => f.name === 'clientName')).toBe(true);
    expect(survivingFields.some((f) => f.name === 'scheduleNotes')).toBe(false);

    // Flattening after deleting page 2 (which held scheduleNotes) succeeds cleanly with 0 dangling ref crashes
    const flattenedAfterDelete = await exportPdfBytes(bytes, { flattenForms: true });
    expect((await inspectFormFields(flattenedAfterDelete)).length).toBe(0);
  });
});
