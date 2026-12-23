import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  degrees,
} from '@cantoo/pdf-lib';
import { normalizeRotation } from '../shared/coords';
import { MAX_PDF_BYTES, PdfEngineError, validatePdfHeaderAndSize } from './errors';
import { loadValidatedPdfDoc } from './pdflib-ops';

function invalidatePageCache(doc: PDFDocument): void {
  const internal = doc as unknown as {
    pageCache?: { invalidate?: () => void };
    pageCount?: number;
  };
  internal.pageCache?.invalidate?.();
  internal.pageCount = undefined;
}

export async function reorderPages(
  pdfBytes: Uint8Array,
  fromIndex: number,
  toIndex: number
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const count = doc.getPageCount();
  if (fromIndex < 0 || fromIndex >= count || toIndex < 0 || toIndex >= count) {
    throw new PdfEngineError('ENGINE_ERROR', 'Page index out of bounds');
  }
  if (fromIndex === toIndex) {
    return pdfBytes.slice();
  }

  const movingPage = doc.getPage(fromIndex);
  doc.catalog.removeLeafNode(fromIndex);
  const parentRef = doc.catalog.insertLeafNode(movingPage.ref, toIndex);
  movingPage.node.setParent(parentRef);
  invalidatePageCache(doc);

  return await doc.save();
}

export async function rotatePage(
  pdfBytes: Uint8Array,
  pageIndex: number,
  deltaDeg: number
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const count = doc.getPageCount();
  if (pageIndex < 0 || pageIndex >= count) {
    throw new PdfEngineError('ENGINE_ERROR', 'Page index out of bounds');
  }
  const page = doc.getPage(pageIndex);
  const currentAngle = page.getRotation().angle;
  const nextAngle = normalizeRotation(currentAngle + deltaDeg);
  page.setRotation(degrees(nextAngle));

  return await doc.save();
}

function pruneDeletedPageWidgetsFromAcroForm(
  doc: PDFDocument,
  deletedPageRef: PDFRef,
  deletedAnnotRefs: Set<string>
): void {
  const acroFormDict = doc.catalog.AcroForm();
  if (!acroFormDict) return;

  const fieldsObj = acroFormDict.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fieldsObj) return;

  const pruneArray = (arr: PDFArray): void => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const item = arr.get(i);
      const itemRefStr = item instanceof PDFRef ? item.toString() : null;
      if (itemRefStr && deletedAnnotRefs.has(itemRefStr)) {
        arr.remove(i);
        continue;
      }

      const dict = doc.context.lookupMaybe(item, PDFDict);
      if (!dict) continue;

      const pRef = dict.get(PDFName.of('P'));
      if (pRef instanceof PDFRef && pRef.toString() === deletedPageRef.toString()) {
        arr.remove(i);
        continue;
      }

      const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kids) {
        const hadKidsBefore = kids.size() > 0;
        pruneArray(kids);
        if (hadKidsBefore && kids.size() === 0) {
          arr.remove(i);
        }
      }
    }
  };

  pruneArray(fieldsObj);
}

export async function deletePage(
  pdfBytes: Uint8Array,
  pageIndex: number
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const count = doc.getPageCount();
  if (count <= 1) {
    throw new PdfEngineError('LAST_PAGE_DELETE_FORBIDDEN');
  }
  if (pageIndex < 0 || pageIndex >= count) {
    throw new PdfEngineError('ENGINE_ERROR', 'Page index out of bounds');
  }

  const targetPage = doc.getPage(pageIndex);
  const deletedAnnotRefs = new Set<string>();
  const annots = targetPage.node.Annots();
  if (annots) {
    for (const entry of annots.asArray()) {
      if (entry instanceof PDFRef) {
        deletedAnnotRefs.add(entry.toString());
      }
    }
  }

  pruneDeletedPageWidgetsFromAcroForm(doc, targetPage.ref, deletedAnnotRefs);
  doc.removePage(pageIndex);

  return await doc.save();
}

export async function insertBlankPage(
  pdfBytes: Uint8Array,
  afterPageIndex: number,
  widthPt?: number,
  heightPt?: number
): Promise<Uint8Array> {
  const doc = await loadValidatedPdfDoc(pdfBytes);
  const count = doc.getPageCount();
  const refIdx = Math.max(0, Math.min(count - 1, afterPageIndex));
  const refSize = doc.getPage(refIdx).getSize();

  const w = widthPt && widthPt > 0 ? widthPt : refSize.width;
  const h = heightPt && heightPt > 0 ? heightPt : refSize.height;
  const insertAt = Math.max(0, Math.min(count, afterPageIndex + 1));

  doc.insertPage(insertAt, [w, h]);
  return await doc.save();
}

export async function insertExternalPdfPages(
  pdfBytes: Uint8Array,
  afterPageIndex: number,
  externalPdfBytes: Uint8Array
): Promise<Uint8Array> {
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);
  validatePdfHeaderAndSize(externalPdfBytes, MAX_PDF_BYTES);

  if (pdfBytes.byteLength + externalPdfBytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfEngineError('FILE_TOO_LARGE');
  }

  const doc = await loadValidatedPdfDoc(pdfBytes);
  let extDoc: PDFDocument;
  try {
    extDoc = await PDFDocument.load(externalPdfBytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError || /encrypt/i.test(String(err))) {
      throw new PdfEngineError('ENCRYPTED_PDF');
    }
    throw new PdfEngineError('INVALID_PDF');
  }

  const extIndices = extDoc.getPageIndices();
  if (extIndices.length === 0) {
    throw new PdfEngineError('INVALID_PDF');
  }

  const copiedPages = await doc.copyPages(extDoc, extIndices);
  const insertAt = Math.max(0, Math.min(doc.getPageCount(), afterPageIndex + 1));
  for (let i = 0; i < copiedPages.length; i++) {
    doc.insertPage(insertAt + i, copiedPages[i]);
  }

  return await doc.save();
}
