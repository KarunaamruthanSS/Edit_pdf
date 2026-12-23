import { expect, test } from '@playwright/test';
import { PDFDocument } from '@cantoo/pdf-lib';
import {
  RED_PNG,
  buildEncryptedPdf,
  buildFormPdf,
  buildInvoicePdf,
  buildMultiPagePdf,
  buildSubsetFontPdf,
  canvasPixel,
  downloadPdf,
  dragOn,
  getNodeEngine,
  openPdf,
  pageText,
  waitIdle,
} from './helpers';

const BG = [230, 242, 255];

function expectNear(actual: number[], expected: number[], tol: number): void {
  for (let i = 0; i < expected.length; i++) {
    expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(tol);
  }
}

test.describe('Lossless Online PDF Editor', () => {
  let fontRequests: string[];
  let uploads: string[];

  test.beforeEach(async ({ page }) => {
    fontRequests = [];
    uploads = [];
    page.on('request', (req) => {
      if (/\/fonts\/.+\.ttf/.test(req.url())) fontRequests.push(req.url());
      if (['POST', 'PUT'].includes(req.method())) uploads.push(req.url());
    });
    await page.goto('/');
    await expect(page.getByTestId('upload-dropzone')).toBeVisible();
  });

  test('AC-1: rejects bad files with a dismissible banner, opens a valid PDF with 0 font fetches', async ({ page }) => {
    await page.getByTestId('file-input').setInputFiles({
      name: 'notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('this is not a pdf'),
    });
    await expect(page.getByTestId('error-banner')).toContainText('Unable to open file');
    await page.getByTestId('error-dismiss-btn').click();
    await expect(page.getByTestId('error-banner')).toHaveCount(0);

    await openPdf(page, new Uint8Array(0), 'empty.pdf');
    await expect(page.getByTestId('error-banner')).toContainText('Unable to open file');

    await openPdf(page, await buildEncryptedPdf(), 'locked.pdf');
    await expect(page.getByTestId('error-banner')).toContainText('password-protected');
    await expect(page.getByTestId('upload-dropzone')).toBeVisible();

    // Warm the worker/WASM on a bad file above; now time a valid 10-page open.
    const tenPages = await buildMultiPagePdf(10);
    const t0 = Date.now();
    await openPdf(page, tenPages, 'ten.pdf');
    await expect(page.getByTestId('page-canvas')).toBeVisible();
    await expect(page.getByTestId('text-hit-0')).toBeVisible();
    expect(Date.now() - t0).toBeLessThan(2000);
    await expect(page.getByTestId('page-thumb-9')).toBeVisible();
    expect(fontRequests).toHaveLength(0);
  });

  test('AC-1 notice: 0-text page shows the scanned-page notice', async ({ page }) => {
    await openPdf(page, await buildInvoicePdf(), 'invoice.pdf');
    await expect(page.getByTestId('notice-scanned')).toHaveCount(0);
    await page.getByTestId('page-thumb-1').click();
    await expect(page.getByTestId('notice-scanned')).toBeVisible();
  });

  test('AC-2/4/10: in-place edit keeps background, removes ghost text, downloads <name>-edited.pdf', async ({ page }) => {
    await openPdf(page, await buildInvoicePdf(), 'invoice.pdf');
    await expect(page.getByTestId('text-hit-0')).toBeVisible();
    expect(fontRequests).toHaveLength(0);

    await page.getByTestId('text-hit-0').click();
    const input = page.getByTestId('inline-text-input');
    await expect(input).toHaveValue('Invoice Total: $100');

    // Escape cancels unchanged
    await input.fill('Should not apply');
    await input.press('Escape');
    await expect(page.getByTestId('inline-text-editor')).toHaveCount(0);
    await expect(page.getByTestId('undo-btn')).toBeDisabled();

    await page.getByTestId('text-hit-0').click();
    await input.fill('Total: $9');
    await input.press('Enter');
    await waitIdle(page);
    // Helvetica is a Standard-14 font, so it is kept as is
    await expect(page.getByTestId('font-tier-badge')).toHaveText('Original embedded font');

    // Former glyph box (old "$100" area, now empty) still shows the blue background: no whiteout.
    expectNear(await canvasPixel(page, 240, 125), BG, 2);

    const { download, bytes } = await downloadPdf(page);
    expect(download.suggestedFilename()).toBe('invoice-edited.pdf');
    const text = await pageText(bytes, 0);
    expect(text).toContain('Total: $9');
    expect(text).not.toContain('$100');
    expect(uploads).toHaveLength(0);
  });

  test('AC-3: characters missing from an embedded subset use a lazily fetched matching font', async ({ page }) => {
    await openPdf(page, await buildSubsetFontPdf(), 'subset.pdf');
    await expect(page.getByTestId('text-hit-0')).toBeVisible();
    expect(fontRequests).toHaveLength(0);

    await page.getByTestId('text-hit-0').click();
    const input = page.getByTestId('inline-text-input');
    await input.fill('HI!');
    await input.press('Enter');
    await waitIdle(page);
    await expect(page.getByTestId('font-tier-badge')).toHaveText(/^Matched font: /);
    expect(fontRequests.length).toBeGreaterThan(0);

    const { bytes } = await downloadPdf(page);
    expect((await pageText(bytes, 0)).trim()).toBe('HI!');
  });

  test('AC-5: add new styled text that can be re-selected and edited', async ({ page }) => {
    await openPdf(page, await buildInvoicePdf(), 'invoice.pdf');
    await page.getByTestId('tool-add-text').click();
    await expect(page.getByTestId('tool-add-text')).toHaveAttribute('aria-pressed', 'true');
    const canvasBox = (await page.getByTestId('page-canvas').boundingBox())!;
    await page.mouse.click(canvasBox.x + 100, canvasBox.y + 400);
    const input = page.getByTestId('inline-text-input');
    await expect(input).toBeFocused();
    await input.fill('Hello New Text');
    await input.press('Enter');
    await waitIdle(page);

    const newHit = page.getByRole('button', { name: 'Edit text: Hello New Text' });
    await expect(newHit).toBeVisible();
    await newHit.click();
    await page.getByTestId('inline-text-input').fill('Hello Edited');
    await page.getByTestId('inline-text-input').press('Enter');
    await waitIdle(page);

    const { bytes } = await downloadPdf(page);
    const text = await pageText(bytes, 0);
    expect(text).toContain('Hello Edited');
    expect(text).not.toContain('Hello New Text');
  });

  test('AC-6/10: add image, move it, delete with Delete key, undo/redo via keyboard', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(1), 'img.pdf');
    await page.getByTestId('image-file-input').setInputFiles({
      name: 'red.png',
      mimeType: 'image/png',
      buffer: Buffer.from(RED_PNG),
    });
    const handles = page.getByTestId('object-handles');
    await expect(handles).toBeVisible();
    const before = (await handles.boundingBox())!;

    await dragOn(page, 'object-handles', { x: before.width / 2, y: before.height / 2 }, { x: before.width / 2 + 60, y: before.height / 2 + 40 });
    await waitIdle(page);
    await expect.poll(async () => Math.round((await handles.boundingBox())!.x - before.x)).toBe(60);

    let { bytes } = await downloadPdf(page);
    const engine = await getNodeEngine();
    let inspected = await engine.validateAndInspectPage(bytes, 0, 0.25);
    expect(inspected.images).toHaveLength(1);

    await page.locator('body').focus();
    await page.keyboard.press('Delete');
    await waitIdle(page);
    await expect(page.getByTestId('image-hit-0')).toHaveCount(0);
    await expect(handles).toHaveCount(0);

    await page.keyboard.press('Control+z');
    await waitIdle(page);
    await expect(page.getByTestId('image-hit-0')).toBeVisible();
    await page.keyboard.press('Control+y');
    await waitIdle(page);
    await expect(page.getByTestId('image-hit-0')).toHaveCount(0);

    ({ bytes } = await downloadPdf(page));
    inspected = await engine.validateAndInspectPage(bytes, 0, 0.25);
    expect(inspected.images).toHaveLength(0);
  });

  test('AC-10: redo shortcut works the instant redo becomes available', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(1), 'redo.pdf');
    await page.getByTestId('insert-blank-page-btn').click();
    await expect(page.getByTestId('page-thumb-1')).toBeVisible();
    await waitIdle(page);

    // Press Ctrl+Y in the same tick as the DOM update, before any deferred React effects run
    await page.getByTestId('redo-btn').evaluate((btn) => {
      const observer = new MutationObserver(() => {
        if ((btn as HTMLButtonElement).disabled) return;
        observer.disconnect();
        document.body.dataset.redoSent = 'true';
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }));
      });
      observer.observe(btn, { attributes: true });
    });
    await page.getByTestId('undo-btn').click();
    await expect(page.locator('body')).toHaveAttribute('data-redo-sent', 'true');
    await expect(page.getByTestId('page-thumb-1')).toBeVisible();
    await expect(page.getByTestId('redo-btn')).toBeDisabled();
  });

  test('AC-7: rectangle and multiply highlight commit on pointerup and are undoable', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(1), 'shapes.pdf');
    expectNear(await canvasPixel(page, 350, 315), [255, 255, 255], 1);

    await page.getByTestId('tool-highlight').click();
    await dragOn(page, 'shape-canvas', { x: 300, y: 300 }, { x: 400, y: 330 });
    await waitIdle(page);
    const hl = await canvasPixel(page, 350, 315);
    expect(hl[0]).toBeGreaterThan(240);
    expect(hl[2]).toBeLessThan(235); // yellow tint applied

    // Highlight over dark glyphs keeps them dark (multiply blend)
    await dragOn(page, 'shape-canvas', { x: 70, y: 78 }, { x: 240, y: 98 });
    await waitIdle(page);

    await page.getByTestId('tool-rect').click();
    await dragOn(page, 'shape-canvas', { x: 100, y: 450 }, { x: 220, y: 540 });
    await waitIdle(page);
    await expect(page.getByTestId('undo-btn')).toBeEnabled();

    await page.getByTestId('undo-btn').click();
    await waitIdle(page);
    await page.getByTestId('undo-btn').click();
    await waitIdle(page);
    await page.getByTestId('undo-btn').click();
    await waitIdle(page);
    expectNear(await canvasPixel(page, 350, 315), [255, 255, 255], 1);
    await expect(page.getByTestId('redo-btn')).toBeEnabled();
  });

  test('AC-8: fill AcroForm fields, export unflattened and flattened without mutating the session', async ({ page }) => {
    await openPdf(page, await buildFormPdf(), 'form.pdf');
    const name = page.getByTestId('form-field-clientName');
    await name.click();
    await name.fill('Jane Doe');
    await page.keyboard.press('Tab'); // blur commits, focus moves to next field
    await waitIdle(page);
    // Checked state only changes once the worker has saved it, so check() would fail immediately
    const agree = page.getByTestId('form-field-agreeTerms');
    await agree.click();
    await expect(agree).toBeChecked();
    await waitIdle(page);
    await page.getByTestId('form-field-clientRole').selectOption('Vendor');
    await waitIdle(page);
    const annual = page.getByTestId('form-field-billingTier-Annual');
    await annual.click();
    await expect(annual).toBeChecked();
    await waitIdle(page);

    let { bytes } = await downloadPdf(page);
    let form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getTextField('clientName').getText()).toBe('Jane Doe');
    expect(form.getCheckBox('agreeTerms').isChecked()).toBe(true);
    expect(form.getDropdown('clientRole').getSelected()).toEqual(['Vendor']);
    expect(form.getRadioGroup('billingTier').getSelected()).toBe('Annual');

    await page.getByTestId('flatten-forms-checkbox').check();
    ({ bytes } = await downloadPdf(page));
    expect((await PDFDocument.load(bytes)).getForm().getFields()).toHaveLength(0);
    expect(await pageText(bytes, 0)).toContain('Jane Doe');

    await page.getByTestId('flatten-forms-checkbox').uncheck();
    ({ bytes } = await downloadPdf(page));
    form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getFields().length).toBeGreaterThanOrEqual(4);
    await expect(page.getByTestId('form-field-clientName')).toHaveValue('Jane Doe');
  });

  test('AC-8: drawn signature is placed as a movable PNG image', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(1), 'sign.pdf');
    await page.getByTestId('tool-signature').click();
    await expect(page.getByTestId('signature-modal')).toBeVisible();
    await expect(page.getByTestId('signature-apply')).toBeDisabled();
    await dragOn(page, 'sig-draw-canvas', { x: 40, y: 80 }, { x: 300, y: 100 });
    await expect(page.getByTestId('signature-apply')).toBeEnabled();
    await page.getByTestId('signature-apply').click();
    await expect(page.getByTestId('signature-modal')).toHaveCount(0);
    await expect(page.getByTestId('object-handles')).toBeVisible();

    const { bytes } = await downloadPdf(page);
    const inspected = await (await getNodeEngine()).validateAndInspectPage(bytes, 0, 0.25);
    expect(inspected.images).toHaveLength(1);
  });

  test('AC-9/10: insert blank, rotate, reorder, delete pages; delete disabled at 1 page; undo restores', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(2), 'packet.pdf');
    await expect(page.getByTestId('page-thumb-1')).toBeVisible();

    await page.getByTestId('insert-blank-page-btn').click();
    await waitIdle(page);
    await expect(page.getByTestId('page-thumb-2')).toBeVisible();

    await page.getByTestId('page-rotate-cw-0').click();
    await waitIdle(page);
    await page.getByTestId('page-move-down-0').click(); // page "1" (rotated) -> index 1
    await waitIdle(page);

    let { bytes } = await downloadPdf(page);
    let doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getAuthor()).toBe('Acme Legal');
    expect(doc.getPage(1).getRotation().angle).toBe(90);
    expect(await pageText(bytes, 1)).toContain('Page 1 marker');
    expect((await pageText(bytes, 0)).trim()).toBe(''); // inserted blank page is now first
    expect(await pageText(bytes, 2)).toContain('Page 2 marker'); // untouched page keeps its text

    await page.getByTestId('page-delete-2').click();
    await waitIdle(page);
    await page.getByTestId('page-delete-1').click();
    await waitIdle(page);
    await expect(page.getByTestId('page-thumb-1')).toHaveCount(0);
    await expect(page.getByTestId('page-delete-0')).toBeDisabled();

    await page.getByTestId('undo-btn').click();
    await waitIdle(page);
    await expect(page.getByTestId('page-thumb-1')).toBeVisible();
    await page.getByTestId('redo-btn').click();
    await waitIdle(page);
    await expect(page.getByTestId('page-thumb-1')).toHaveCount(0);

    ({ bytes } = await downloadPdf(page));
    doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  test('AC-9: merge an external PDF; reject an encrypted one', async ({ page }) => {
    await openPdf(page, await buildMultiPagePdf(1), 'base.pdf');
    await page.getByTestId('insert-pdf-input').setInputFiles({
      name: 'locked.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await buildEncryptedPdf()),
    });
    await expect(page.getByTestId('error-banner')).toContainText('password-protected');
    await expect(page.getByTestId('page-thumb-1')).toHaveCount(0);

    await page.getByTestId('insert-pdf-input').setInputFiles({
      name: 'extra.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await buildMultiPagePdf(2)),
    });
    await waitIdle(page);
    await expect(page.getByTestId('page-thumb-2')).toBeVisible();
  });
});
