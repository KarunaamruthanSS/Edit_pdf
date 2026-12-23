import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, type Download, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { createPdfiumEngine, extractFullPageText, type PdfiumEngine } from '../../src/engine/pdfium-ops';
import { createSolidRgbaPng } from '../helpers/image-fixture';
import { buildTrueTypeSubsetTtf } from '../helpers/ttf-fixture';

export const PDF_MIME = 'application/pdf';

/** Single page invoice: text over an RGB(230,242,255) background box, plus a 0-text page 2. */
export async function buildInvoicePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Invoice 42');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  p1.drawRectangle({ x: 50, y: 600, width: 400, height: 120, color: rgb(230 / 255, 242 / 255, 1) });
  p1.drawText('Invoice Total: $100', { x: 72, y: 660, size: 20, font, color: rgb(0.1, 0.1, 0.1) });
  doc.addPage([612, 792]); // 0 text objects -> scanned notice
  return await doc.save();
}

/** 'LONGOLDTEXT' in an embedded TrueType subset that contains only those characters. */
export async function buildSubsetFontPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([400, 300]);
  const engine = await getNodeEngine();
  return engine.insertEmbeddedFontTextOnExistingPdf({
    pdfBytes: await doc.save(),
    pageIndex: 0,
    fontBytes: await buildTrueTypeSubsetTtf({ allowedChars: 'LONGOLDTEXT', fsType: 0 }),
    text: 'LONGOLDTEXT',
    x: 50,
    y: 150,
    size: 28,
    color: { r: 15, g: 23, b: 42, a: 255 },
  });
}

export async function buildFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Agreement', { x: 50, y: 740, size: 18, font });
  const form = doc.getForm();
  const name = form.createTextField('clientName');
  name.addToPage(page, { x: 50, y: 660, width: 200, height: 24 });
  form.createCheckBox('agreeTerms').addToPage(page, { x: 50, y: 610, width: 18, height: 18 });
  const role = form.createDropdown('clientRole');
  role.addOptions(['Contractor', 'Vendor', 'Partner']);
  role.addToPage(page, { x: 50, y: 560, width: 180, height: 24 });
  const tier = form.createRadioGroup('billingTier');
  tier.addOptionToPage('Monthly', page, { x: 50, y: 510, width: 18, height: 18 });
  tier.addOptionToPage('Annual', page, { x: 140, y: 510, width: 18, height: 18 });
  return await doc.save();
}

export async function buildMultiPagePdf(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setAuthor('Acme Legal');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    doc.addPage([612, 792]).drawText(`Page ${i + 1} marker`, { x: 72, y: 700, size: 18, font });
  }
  return await doc.save();
}

export async function buildEncryptedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]).drawText('Secret', { x: 40, y: 200, size: 18 });
  doc.encrypt({ userPassword: 'user-pw', ownerPassword: 'owner-pw' });
  return await doc.save();
}

export const RED_PNG = createSolidRgbaPng(40, 40, 220, 30, 40, 255);

export async function openPdf(page: Page, bytes: Uint8Array, name = 'fixture.pdf'): Promise<void> {
  await page.getByTestId('file-input').setInputFiles({
    name,
    mimeType: PDF_MIME,
    buffer: Buffer.from(bytes),
  });
}

/** Wait until the worker is idle (no in-flight mutation). */
export async function waitIdle(page: Page): Promise<void> {
  await expect(page.getByTestId('page-viewport')).toHaveAttribute('aria-busy', 'false');
}

export async function downloadPdf(page: Page): Promise<{ download: Download; bytes: Uint8Array }> {
  await waitIdle(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('download-pdf-btn').click(),
  ]);
  const filePath = await download.path();
  const bytes = new Uint8Array(await fs.readFile(filePath));
  return { download, bytes };
}

let enginePromise: Promise<PdfiumEngine> | null = null;
export function getNodeEngine(): Promise<PdfiumEngine> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const wasm = await fs.readFile(path.resolve('public', 'pdfium.wasm'));
      return createPdfiumEngine({
        wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
        fontLoader: async (f) => new Uint8Array(await fs.readFile(path.resolve('public', 'fonts', f))),
      });
    })();
  }
  return enginePromise;
}

export async function pageText(bytes: Uint8Array, pageIndex = 0): Promise<string> {
  const engine = await getNodeEngine();
  return extractFullPageText(engine, bytes, pageIndex);
}

/** Read an RGBA pixel from the rendered page canvas at CSS-pixel coords (zoom 100%). */
export async function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.getByTestId('page-canvas').evaluate(
    (el, pt) => {
      const c = el as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(Math.round(pt.x), Math.round(pt.y), 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    },
    { x, y }
  );
}

/** Drag with real pointer events relative to an element's top-left. */
export async function dragOn(
  page: Page,
  testId: string,
  from: { x: number; y: number },
  to: { x: number; y: number }
): Promise<void> {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(`No box for ${testId}`);
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      box.x + from.x + ((to.x - from.x) * i) / steps,
      box.y + from.y + ((to.y - from.y) * i) / steps
    );
  }
  await page.mouse.up();
}
