import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { createPdfiumEngine, type PdfiumEngine } from '../../src/engine/pdfium-ops';
import { insertExternalPdfPages } from '../../src/engine/page-ops';

async function buildPdf(encrypted: boolean): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]).drawText('Secret', { x: 40, y: 200, size: 18 });
  if (encrypted) {
    doc.encrypt({ userPassword: 'user-pw', ownerPassword: 'owner-pw' });
  }
  return await doc.save();
}

describe('encrypted PDF rejection (AC-1, AC-9)', () => {
  let engine: PdfiumEngine;

  beforeAll(async () => {
    const wasmBinary = (await fs.readFile(path.resolve('public', 'pdfium.wasm'))).buffer;
    engine = await createPdfiumEngine({
      wasmBinary,
      fontLoader: async (f) => new Uint8Array(await fs.readFile(path.resolve('public', 'fonts', f))),
    });
  });

  it('AC-1: rejects a password-protected PDF on open with ENCRYPTED_PDF', async () => {
    const encrypted = await buildPdf(true);
    await expect(engine.validateAndInspectPage(encrypted, 0, 1)).rejects.toMatchObject({
      code: 'ENCRYPTED_PDF',
    });
  });

  it('AC-9: rejects inserting a password-protected external PDF with ENCRYPTED_PDF', async () => {
    const base = await buildPdf(false);
    const encrypted = await buildPdf(true);
    await expect(insertExternalPdfPages(base, 0, encrypted)).rejects.toMatchObject({
      code: 'ENCRYPTED_PDF',
    });
  });

  it('AC-9: rejects an external PDF whose combined size exceeds 50 MB', async () => {
    const base = await buildPdf(false);
    const big = new Uint8Array(50 * 1024 * 1024 - base.byteLength + 10);
    big.set(new TextEncoder().encode('%PDF-1.7\n'), 0);
    await expect(insertExternalPdfPages(base, 0, big)).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });
  });
});
