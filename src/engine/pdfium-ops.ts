import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { normalizeRotation } from '../shared/coords';
import type {
  FallbackFontFamily,
  FontTierInfo,
  FormFieldItem,
  InspectedImageObj,
  InspectedPageResult,
  InspectedTextLine,
  Matrix2D,
  PageRotation,
  PageSummary,
  PdfRect,
  RgbaColor,
  TextStyleOverride,
  ThumbnailResult,
} from '../shared/types';
import { MAX_PDF_BYTES, PdfEngineError, validatePdfHeaderAndSize } from './errors';
import {
  canReuseEmbeddedSubsetForInspection,
  detectFontBoldItalic,
  isSupportedLatin1Text,
  matchTier2Font,
  resolveFontForTextEdit,
  type FontLoader,
} from './font-pipeline';

const FPDF_ERR_PASSWORD = 4;

const FPDF_PAGEOBJ_TEXT = 1;
const FPDF_PAGEOBJ_IMAGE = 3;

const FPDF_FONT_TRUETYPE = 2;

const FPDF_ANNOT = 0x01;

const FORMTYPE_XFA_FULL = 2;
const FORMTYPE_XFA_FOREGROUND = 3;

export interface CreatePdfiumEngineOptions {
  wasmBinary: ArrayBuffer;
  fontLoader: FontLoader;
}

interface RawTextObjectInfo {
  objectIndex: number;
  text: string;
  bounds: PdfRect;
  matrix: Matrix2D;
  originX: number;
  originY: number;
  rotationDeg: number;
  rawFontSize: number;
  effectiveFontSize: number;
  fontName: string;
  fontFlags: number;
  fontWeight: number;
  italicAngle: number;
  isBold: boolean;
  isItalic: boolean;
  color: RgbaColor;
  embeddedFontBytes: Uint8Array | null;
}

export interface EditExistingTextLineOptions {
  pageIndex: number;
  objectIndices: number[];
  newText: string;
  styleOverride?: TextStyleOverride;
}

export interface AddTextObjectOptions {
  pageIndex: number;
  x: number;
  y: number;
  text: string;
  fontFamily: FallbackFontFamily;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: RgbaColor;
}

export interface TransformImageObjectOptions {
  pageIndex: number;
  objectIndex: number;
  oldRect: PdfRect;
  newRect: PdfRect;
}

export interface PdfiumEngine {
  readonly mod: WrappedPdfiumModule;
  readonly fontLoader: FontLoader;
  validateAndInspectPage(
    pdfBytes: Uint8Array,
    pageIndex: number,
    scale: number,
    formFields?: FormFieldItem[]
  ): Promise<InspectedPageResult>;
  renderThumbnail(pdfBytes: Uint8Array, pageIndex: number, maxWidth: number): Promise<ThumbnailResult>;
  previewFontTier(
    pdfBytes: Uint8Array,
    pageIndex: number,
    objectIndex: number,
    candidateText: string,
    overrideFamily?: FallbackFontFamily,
    overrideBold?: boolean,
    overrideItalic?: boolean
  ): Promise<FontTierInfo>;
  createTestPdfWithEmbeddedFontRuns(opts: {
    widthPt: number;
    heightPt: number;
    fontBytes: Uint8Array;
    runs: Array<{ text: string; x: number; y: number; size: number; color: RgbaColor }>;
  }): Promise<Uint8Array>;
  insertEmbeddedFontTextOnExistingPdf(opts: {
    pdfBytes: Uint8Array;
    pageIndex: number;
    fontBytes: Uint8Array;
    text: string;
    x: number;
    y: number;
    size: number;
    color: RgbaColor;
  }): Promise<Uint8Array>;
  forceNegativeDImageMatrixForTest(pdfBytes: Uint8Array, pageIndex: number): Promise<Uint8Array>;
}

/**
 * The Emscripten runtime exposes `HEAPU8` on the module, but `@embedpdf/pdfium`
 * types it via `EmscriptenModule` from `@types/emscripten`, which we don't ship.
 * Declare only the field we use. Re-read on every call: memory growth swaps the buffer.
 */
interface EmscriptenHeap {
  HEAPU8: Uint8Array<ArrayBuffer>;
}

function heapU8(mod: WrappedPdfiumModule): Uint8Array<ArrayBuffer> {
  return (mod.pdfium as WrappedPdfiumModule['pdfium'] & EmscriptenHeap).HEAPU8;
}

/** malloc returns 0 on failure; writing there would silently corrupt the module's memory. */
function checkedMalloc(mod: WrappedPdfiumModule, size: number): number {
  const ptr = mod.pdfium.wasmExports.malloc(Math.max(1, size));
  if (!ptr) {
    throw new PdfEngineError('ENGINE_ERROR', 'Out of WebAssembly memory');
  }
  return ptr;
}

// Page dimensions come from the PDF, so bitmap sizes need a ceiling.
const MAX_PAGE_PIXELS = 32 * 1024 * 1024;
const MAX_THUMBNAIL_PIXELS = 1024 * 1024;
const MAX_BITMAP_SIDE = 16384;

/** Pixel size for a page, scaled down proportionally if it would exceed the limits. */
function boundedBitmapSize(
  widthPt: number,
  heightPt: number,
  scale: number,
  maxPixels: number
): { width: number; height: number } {
  const w = Math.max(1, widthPt * scale);
  const h = Math.max(1, heightPt * scale);
  if (!Number.isFinite(w) || !Number.isFinite(h)) {
    throw new PdfEngineError('INVALID_PDF', 'Page has invalid dimensions');
  }
  const shrink = Math.min(1, MAX_BITMAP_SIDE / w, MAX_BITMAP_SIDE / h, Math.sqrt(maxPixels / (w * h)));
  const toPixels = shrink < 1 ? Math.floor : Math.round;
  return {
    width: Math.max(1, toPixels(w * shrink)),
    height: Math.max(1, toPixels(h * shrink)),
  };
}

let singletonModulePromise: Promise<WrappedPdfiumModule> | null = null;

async function getOrInitPdfiumModule(wasmBinary: ArrayBuffer): Promise<WrappedPdfiumModule> {
  if (!singletonModulePromise) {
    singletonModulePromise = (async () => {
      const mod = await init({ wasmBinary });
      mod.PDFiumExt_Init();
      return mod;
    })();
  }
  return singletonModulePromise;
}

export async function createPdfiumEngine(options: CreatePdfiumEngineOptions): Promise<PdfiumEngine> {
  const mod = await getOrInitPdfiumModule(options.wasmBinary);
  const { fontLoader } = options;

  const malloc = (size: number): number => checkedMalloc(mod, size);

  const free = (ptr: number): void => {
    if (ptr) {
      mod.pdfium.wasmExports.free(ptr);
    }
  };

  const heapView = (): DataView => {
    const u8 = heapU8(mod);
    return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  };

  const allocBytes = (bytes: Uint8Array): number => {
    const ptr = malloc(bytes.byteLength);
    heapU8(mod).set(bytes, ptr);
    return ptr;
  };

  const allocUtf16Le = (text: string): number => {
    const byteLen = (text.length + 1) * 2;
    const ptr = malloc(byteLen);
    const view = heapView();
    for (let i = 0; i < text.length; i++) {
      view.setUint16(ptr + i * 2, text.charCodeAt(i), true);
    }
    view.setUint16(ptr + text.length * 2, 0, true);
    return ptr;
  };

  function withDocument<T>(pdfBytes: Uint8Array, fn: (doc: number) => T | Promise<T>): Promise<T> {
    validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);
    const docBufPtr = allocBytes(pdfBytes);
    let doc = 0;
    const cleanup = () => {
      if (doc) {
        mod.FPDF_CloseDocument(doc);
        doc = 0;
      }
      free(docBufPtr);
    };

    try {
      doc = mod.FPDF_LoadMemDocument(docBufPtr, pdfBytes.byteLength, '');
      if (!doc) {
        const err = mod.FPDF_GetLastError();
        if (err === FPDF_ERR_PASSWORD) {
          throw new PdfEngineError('ENCRYPTED_PDF');
        }
        throw new PdfEngineError('INVALID_PDF');
      }
      if (mod.EPDF_IsEncrypted(doc) && !mod.EPDF_IsOwnerUnlocked(doc)) {
        // Check if encrypted with restrictions/password; standard unencrypted files return false for EPDF_IsEncrypted
      }
      if (mod.EPDF_IsEncrypted(doc)) {
        throw new PdfEngineError('ENCRYPTED_PDF');
      }

      const res = fn(doc);
      if (res instanceof Promise) {
        return res.finally(cleanup);
      }
      cleanup();
      return Promise.resolve(res);
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  function saveDocumentBytes(doc: number): Uint8Array {
    const writer = mod.PDFiumExt_OpenFileWriter();
    if (!writer) {
      throw new PdfEngineError('ENGINE_ERROR', 'Failed to open PDFium file writer');
    }
    try {
      const ok = mod.PDFiumExt_SaveAsCopy(doc, writer);
      if (!ok) {
        throw new PdfEngineError('ENGINE_ERROR', 'Failed to serialize modified PDF');
      }
      const size = mod.PDFiumExt_GetFileWriterSize(writer);
      if (size <= 0) {
        throw new PdfEngineError('ENGINE_ERROR', 'Saved PDF is empty');
      }
      const outPtr = malloc(size);
      try {
        mod.PDFiumExt_GetFileWriterData(writer, outPtr, size);
        return heapU8(mod).slice(outPtr, outPtr + size);
      } finally {
        free(outPtr);
      }
    } finally {
      mod.PDFiumExt_CloseFileWriter(writer);
    }
  }

  function getObjBounds(obj: number): PdfRect {
    const ptr = malloc(16);
    try {
      const ok = mod.FPDFPageObj_GetBounds(obj, ptr, ptr + 4, ptr + 8, ptr + 12);
      if (!ok) {
        return { left: 0, bottom: 0, right: 0, top: 0 };
      }
      const view = heapView();
      return {
        left: view.getFloat32(ptr, true),
        bottom: view.getFloat32(ptr + 4, true),
        right: view.getFloat32(ptr + 8, true),
        top: view.getFloat32(ptr + 12, true),
      };
    } finally {
      free(ptr);
    }
  }

  function getObjMatrix(obj: number): Matrix2D {
    const ptr = malloc(24);
    try {
      const ok = mod.FPDFPageObj_GetMatrix(obj, ptr);
      if (!ok) {
        return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      }
      const view = heapView();
      return {
        a: view.getFloat32(ptr, true),
        b: view.getFloat32(ptr + 4, true),
        c: view.getFloat32(ptr + 8, true),
        d: view.getFloat32(ptr + 12, true),
        e: view.getFloat32(ptr + 16, true),
        f: view.getFloat32(ptr + 20, true),
      };
    } finally {
      free(ptr);
    }
  }

  function setObjMatrix(obj: number, m: Matrix2D): void {
    const ptr = malloc(24);
    try {
      const view = heapView();
      view.setFloat32(ptr, m.a, true);
      view.setFloat32(ptr + 4, m.b, true);
      view.setFloat32(ptr + 8, m.c, true);
      view.setFloat32(ptr + 12, m.d, true);
      view.setFloat32(ptr + 16, m.e, true);
      view.setFloat32(ptr + 20, m.f, true);
      mod.FPDFPageObj_SetMatrix(obj, ptr);
    } finally {
      free(ptr);
    }
  }

  function getObjFillColor(obj: number): RgbaColor {
    const ptr = malloc(16);
    try {
      const ok = mod.FPDFPageObj_GetFillColor(obj, ptr, ptr + 4, ptr + 8, ptr + 12);
      if (!ok) {
        return { r: 0, g: 0, b: 0, a: 255 };
      }
      const view = heapView();
      return {
        r: view.getUint32(ptr, true) & 0xff,
        g: view.getUint32(ptr + 4, true) & 0xff,
        b: view.getUint32(ptr + 8, true) & 0xff,
        a: view.getUint32(ptr + 12, true) & 0xff,
      };
    } finally {
      free(ptr);
    }
  }

  function getTextObjRawSize(obj: number): number {
    const ptr = malloc(4);
    try {
      const ok = mod.FPDFTextObj_GetFontSize(obj, ptr);
      if (!ok) return 12;
      return heapView().getFloat32(ptr, true);
    } finally {
      free(ptr);
    }
  }

  function getTextObjString(obj: number, textPage: number): string {
    const neededBytes = mod.FPDFTextObj_GetText(obj, textPage, 0, 0);
    if (neededBytes <= 2) return '';
    const ptr = malloc(neededBytes);
    try {
      const written = mod.FPDFTextObj_GetText(obj, textPage, ptr, neededBytes);
      if (written <= 2) return '';
      const rawBytes = heapU8(mod).slice(ptr, ptr + written);
      const decoded = new TextDecoder('utf-16le').decode(rawBytes);
      return decoded.replace(/\u0000+$/g, '');
    } finally {
      free(ptr);
    }
  }

  function getFontBaseName(font: number): string {
    if (!font) return 'Helvetica';
    const needed = mod.FPDFFont_GetBaseFontName(font, 0, 0);
    if (needed <= 1) return 'Helvetica';
    const ptr = malloc(needed);
    try {
      mod.FPDFFont_GetBaseFontName(font, ptr, needed);
      return mod.pdfium.UTF8ToString(ptr) || 'Helvetica';
    } finally {
      free(ptr);
    }
  }

  function getFontItalicAngle(font: number): number {
    if (!font) return 0;
    const ptr = malloc(4);
    try {
      const ok = mod.FPDFFont_GetItalicAngle(font, ptr);
      if (!ok) return 0;
      return heapView().getInt32(ptr, true);
    } finally {
      free(ptr);
    }
  }

  function getEmbeddedFontData(font: number): Uint8Array | null {
    if (!font) return null;
    const isEmbedded = mod.FPDFFont_GetIsEmbedded(font);
    if (isEmbedded !== 1) return null;

    const outLenPtr = malloc(8);
    try {
      heapView().setUint32(outLenPtr, 0, true);
      const okProbe = mod.FPDFFont_GetFontData(font, 0, 0, outLenPtr);
      const byteLen = heapView().getUint32(outLenPtr, true);
      if (!okProbe || byteLen === 0) return null;

      const dataPtr = malloc(byteLen);
      try {
        const okRead = mod.FPDFFont_GetFontData(font, dataPtr, byteLen, outLenPtr);
        if (!okRead) return null;
        return heapU8(mod).slice(dataPtr, dataPtr + byteLen);
      } finally {
        free(dataPtr);
      }
    } finally {
      free(outLenPtr);
    }
  }

  function inspectRawTextObject(
    obj: number,
    objectIndex: number,
    textPage: number,
    includeFontBytes: boolean
  ): RawTextObjectInfo {
    const text = getTextObjString(obj, textPage);
    const bounds = getObjBounds(obj);
    const matrix = getObjMatrix(obj);
    const rawFontSize = getTextObjRawSize(obj);
    const scaleFactor = Math.hypot(matrix.a, matrix.b) || 1;
    const effectiveFontSize = rawFontSize * scaleFactor;
    const rotationDeg = (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
    const color = getObjFillColor(obj);

    // Note: FPDFTextObj_GetFont returns a handle owned by `obj`; do NOT FPDFFont_Close it.
    const font = mod.FPDFTextObj_GetFont(obj);
    const fontName = getFontBaseName(font);
    const fontFlags = font ? mod.FPDFFont_GetFlags(font) : 0;
    const rawWeight = font ? mod.FPDFFont_GetWeight(font) : -1;
    const fontWeight = rawWeight > 0 ? rawWeight : 400;
    const italicAngle = getFontItalicAngle(font);
    const { isBold, isItalic } = detectFontBoldItalic(fontName, fontFlags, fontWeight, italicAngle);
    const embeddedFontBytes = includeFontBytes ? getEmbeddedFontData(font) : null;

    return {
      objectIndex,
      text,
      bounds,
      matrix,
      originX: matrix.e,
      originY: matrix.f,
      rotationDeg,
      rawFontSize,
      effectiveFontSize,
      fontName,
      fontFlags,
      fontWeight,
      italicAngle,
      isBold,
      isItalic,
      color,
      embeddedFontBytes,
    };
  }

  function groupCollinearTextObjects(rawRuns: RawTextObjectInfo[]): InspectedTextLine[] {
    const nonEmpty = rawRuns.filter((r) => r.text.length > 0);
    if (nonEmpty.length === 0) return [];

    interface GroupBuilder {
      runs: RawTextObjectInfo[];
      text: string;
      bounds: PdfRect;
    }

    const groups: GroupBuilder[] = [];

    for (const run of nonEmpty) {
      const prevGroup = groups[groups.length - 1];
      if (!prevGroup) {
        groups.push({
          runs: [run],
          text: run.text,
          bounds: { ...run.bounds },
        });
        continue;
      }

      const lastRun = prevGroup.runs[prevGroup.runs.length - 1];
      const isConsecutive = run.objectIndex === lastRun.objectIndex + 1;
      const sameFont = run.fontName === lastRun.fontName;
      const sameSize = Math.abs(run.effectiveFontSize - lastRun.effectiveFontSize) <= 0.25;
      const sameRot = Math.abs(run.rotationDeg - lastRun.rotationDeg) <= 0.5;
      const sameColor =
        run.color.r === lastRun.color.r &&
        run.color.g === lastRun.color.g &&
        run.color.b === lastRun.color.b &&
        run.color.a === lastRun.color.a;

      let canMerge = false;
      let insertSpace = false;

      if (isConsecutive && sameFont && sameSize && sameRot && sameColor) {
        const theta = (lastRun.rotationDeg * Math.PI) / 180;
        const ux = Math.cos(theta);
        const uy = Math.sin(theta);
        const nx = -uy;
        const ny = ux;

        const dx = run.originX - lastRun.originX;
        const dy = run.originY - lastRun.originY;
        const perpDist = Math.abs(dx * nx + dy * ny);
        const alongFromLastOrigin = dx * ux + dy * uy;

        const lastRunWidthApprox = Math.max(
          0,
          Math.hypot(
            lastRun.bounds.right - lastRun.bounds.left,
            Math.abs(Math.sin(theta)) > 0.01 ? lastRun.bounds.top - lastRun.bounds.bottom : 0
          )
        );
        const gapAfterLast = alongFromLastOrigin - lastRunWidthApprox;
        const fs = lastRun.effectiveFontSize;

        if (
          perpDist <= Math.max(1.0, fs * 0.12) &&
          alongFromLastOrigin >= -fs * 0.2 &&
          gapAfterLast <= fs * 1.5
        ) {
          canMerge = true;
          if (
            !prevGroup.text.endsWith(' ') &&
            !run.text.startsWith(' ') &&
            gapAfterLast >= fs * 0.18
          ) {
            insertSpace = true;
          }
        }
      }

      if (canMerge) {
        prevGroup.runs.push(run);
        prevGroup.text += (insertSpace ? ' ' : '') + run.text;
        prevGroup.bounds = {
          left: Math.min(prevGroup.bounds.left, run.bounds.left),
          bottom: Math.min(prevGroup.bounds.bottom, run.bounds.bottom),
          right: Math.max(prevGroup.bounds.right, run.bounds.right),
          top: Math.max(prevGroup.bounds.top, run.bounds.top),
        };
      } else {
        groups.push({
          runs: [run],
          text: run.text,
          bounds: { ...run.bounds },
        });
      }
    }

    return groups.map((g, lineIndex) => {
      const first = g.runs[0];
      const matched = matchTier2Font({
        baseFontName: first.fontName,
        fontFlags: first.fontFlags,
        fontWeight: first.fontWeight,
        italicAngle: first.italicAngle,
      });
      const tier1Eligible = canReuseEmbeddedSubsetForInspection(first.embeddedFontBytes);

      return {
        lineIndex,
        objectIndices: g.runs.map((r) => r.objectIndex),
        text: g.text,
        bounds: g.bounds,
        originX: first.originX,
        originY: first.originY,
        rotationDeg: first.rotationDeg,
        matrix: first.matrix,
        rawFontSize: first.rawFontSize,
        effectiveFontSize: first.effectiveFontSize,
        fontName: first.fontName,
        fontFlags: first.fontFlags,
        isBold: first.isBold,
        isItalic: first.isItalic,
        color: first.color,
        tier1Eligible,
        defaultMatchedFamily: matched.family,
        defaultMatchedStyle: matched.style,
      };
    });
  }

  function summarizePage(page: number, pageIndex: number): {
    summary: PageSummary;
    visualWidthPt: number;
    visualHeightPt: number;
  } {
    const rotIndex = mod.FPDFPage_GetRotation(page);
    const rotation: PageRotation = normalizeRotation(rotIndex * 90);
    const visualWidthPt = mod.FPDF_GetPageWidthF(page);
    const visualHeightPt = mod.FPDF_GetPageHeightF(page);
    const widthPt = rotation === 90 || rotation === 270 ? visualHeightPt : visualWidthPt;
    const heightPt = rotation === 90 || rotation === 270 ? visualWidthPt : visualHeightPt;

    const objectCount = mod.FPDFPage_CountObjects(page);
    let hasText = false;
    for (let i = 0; i < objectCount; i++) {
      const obj = mod.FPDFPage_GetObject(page, i);
      if (obj && mod.FPDFPageObj_GetType(obj) === FPDF_PAGEOBJ_TEXT) {
        hasText = true;
        break;
      }
    }

    return {
      summary: {
        pageIndex,
        widthPt,
        heightPt,
        rotation,
        hasText,
        objectCount,
      },
      visualWidthPt,
      visualHeightPt,
    };
  }

  function renderPageRgba(
    page: number,
    visualWidthPt: number,
    visualHeightPt: number,
    scale: number,
    maxPixels = MAX_PAGE_PIXELS
  ): { width: number; height: number; rgba: Uint8Array } {
    const { width, height } = boundedBitmapSize(visualWidthPt, visualHeightPt, scale, maxPixels);
    const bitmap = mod.FPDFBitmap_Create(width, height, 1);
    if (!bitmap) {
      throw new PdfEngineError('ENGINE_ERROR', 'Failed to allocate PDFium bitmap');
    }
    try {
      mod.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      mod.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, FPDF_ANNOT);

      const bufPtr = mod.FPDFBitmap_GetBuffer(bitmap);
      const stride = mod.FPDFBitmap_GetStride(bitmap);
      const heap = heapU8(mod);
      const rgba = new Uint8Array(width * height * 4);

      for (let y = 0; y < height; y++) {
        const srcRow = bufPtr + y * stride;
        const dstRow = y * width * 4;
        for (let x = 0; x < width; x++) {
          const s = srcRow + x * 4;
          const d = dstRow + x * 4;
          rgba[d] = heap[s + 2]; // R
          rgba[d + 1] = heap[s + 1]; // G
          rgba[d + 2] = heap[s]; // B
          rgba[d + 3] = heap[s + 3]; // A
        }
      }

      return { width, height, rgba };
    } finally {
      mod.FPDFBitmap_Destroy(bitmap);
    }
  }

  function loadFontIntoDoc(
    doc: number,
    fontBytes: Uint8Array,
    standard14Name?: string
  ): number {
    if (standard14Name) {
      const stdFont = mod.FPDFText_LoadStandardFont(doc, standard14Name);
      if (!stdFont) {
        throw new PdfEngineError('ENGINE_ERROR', `Failed to load Standard-14 font ${standard14Name}`);
      }
      return stdFont;
    }
    const fontPtr = allocBytes(fontBytes);
    try {
      // Try CID Type0 TrueType first (preserves full Unicode cmap + ToUnicode), fallback to simple TrueType
      let loaded = mod.FPDFText_LoadFont(
        doc,
        fontPtr,
        fontBytes.byteLength,
        FPDF_FONT_TRUETYPE,
        true
      );
      if (!loaded) {
        loaded = mod.FPDFText_LoadFont(
          doc,
          fontPtr,
          fontBytes.byteLength,
          FPDF_FONT_TRUETYPE,
          false
        );
      }
      if (!loaded) {
        throw new PdfEngineError('ENGINE_ERROR', 'PDFium failed to load TrueType font bytes');
      }
      return loaded;
    } finally {
      free(fontPtr);
    }
  }

  function insertStyledTextObj(
    doc: number,
    page: number,
    loadedFont: number,
    text: string,
    fontSize: number,
    originX: number,
    originY: number,
    rotationDeg: number,
    color: RgbaColor
  ): void {
    const textObj = mod.FPDFPageObj_CreateTextObj(doc, loadedFont, fontSize);
    if (!textObj) {
      throw new PdfEngineError('ENGINE_ERROR', 'Failed to create PDFium text object');
    }
    const utf16Ptr = allocUtf16Le(text);
    try {
      const okSet = mod.FPDFText_SetText(textObj, utf16Ptr);
      if (!okSet) {
        mod.FPDFPageObj_Destroy(textObj);
        throw new PdfEngineError('ENGINE_ERROR', 'Failed to set text on PDFium text object');
      }
    } finally {
      free(utf16Ptr);
    }

    mod.FPDFPageObj_SetFillColor(textObj, color.r, color.g, color.b, color.a);

    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    setObjMatrix(textObj, {
      a: cos,
      b: sin,
      c: -sin,
      d: cos,
      e: originX,
      f: originY,
    });

    mod.FPDFPage_InsertObject(page, textObj);
  }

  const engine: PdfiumEngine = {
    mod,
    fontLoader,

    async validateAndInspectPage(
      pdfBytes: Uint8Array,
      pageIndex: number,
      scale: number,
      formFields: FormFieldItem[] = []
    ): Promise<InspectedPageResult> {
      return withDocument(pdfBytes, (doc) => {
        const pageCount = mod.FPDF_GetPageCount(doc);
        if (pageCount <= 0) {
          throw new PdfEngineError('INVALID_PDF');
        }
        const clampedIndex = Math.max(0, Math.min(pageCount - 1, pageIndex));

        const formType = mod.FPDF_GetFormType(doc);
        const hasXfa =
          formType === FORMTYPE_XFA_FULL ||
          formType === FORMTYPE_XFA_FOREGROUND ||
          mod.FPDF_GetXFAPacketCount(doc) > 0;

        const pages: PageSummary[] = [];
        for (let i = 0; i < pageCount; i++) {
          const p = mod.FPDF_LoadPage(doc, i);
          if (!p) {
            throw new PdfEngineError('INVALID_PDF');
          }
          try {
            pages.push(summarizePage(p, i).summary);
          } finally {
            mod.FPDF_ClosePage(p);
          }
        }

        const activePage = mod.FPDF_LoadPage(doc, clampedIndex);
        if (!activePage) {
          throw new PdfEngineError('INVALID_PDF');
        }
        let textPage = 0;
        try {
          const { summary, visualWidthPt, visualHeightPt } = summarizePage(activePage, clampedIndex);
          textPage = mod.FPDFText_LoadPage(activePage);

          const rawTextRuns: RawTextObjectInfo[] = [];
          const images: InspectedImageObj[] = [];
          const pixelSizePtr = malloc(8);

          try {
            const objCount = mod.FPDFPage_CountObjects(activePage);
            for (let objIdx = 0; objIdx < objCount; objIdx++) {
              const obj = mod.FPDFPage_GetObject(activePage, objIdx);
              if (!obj) continue;
              const objType = mod.FPDFPageObj_GetType(obj);
              if (objType === FPDF_PAGEOBJ_TEXT && textPage) {
                rawTextRuns.push(inspectRawTextObject(obj, objIdx, textPage, true));
              } else if (objType === FPDF_PAGEOBJ_IMAGE) {
                const bounds = getObjBounds(obj);
                const matrix = getObjMatrix(obj);
                let pixelWidth = 0;
                let pixelHeight = 0;
                if (mod.FPDFImageObj_GetImagePixelSize(obj, pixelSizePtr, pixelSizePtr + 4)) {
                  const view = heapView();
                  pixelWidth = view.getUint32(pixelSizePtr, true);
                  pixelHeight = view.getUint32(pixelSizePtr + 4, true);
                }
                images.push({
                  imageIndex: images.length,
                  objectIndex: objIdx,
                  bounds,
                  matrix,
                  pixelWidth,
                  pixelHeight,
                });
              }
            }
          } finally {
            free(pixelSizePtr);
          }

          const textLines = groupCollinearTextObjects(rawTextRuns);
          const { width, height, rgba } = renderPageRgba(
            activePage,
            visualWidthPt,
            visualHeightPt,
            scale
          );

          const pageFormFields = formFields.filter((f) => f.pageIndex === clampedIndex);
          const isScannedPage = textLines.length === 0 && pageFormFields.length === 0;

          return {
            pageIndex: clampedIndex,
            scale,
            bitmapWidth: width,
            bitmapHeight: height,
            rgba,
            pageSummary: summary,
            pages,
            textLines,
            images,
            formFields: pageFormFields,
            notices: {
              isScannedPage,
              hasXfa,
            },
          };
        } finally {
          if (textPage) {
            mod.FPDFText_ClosePage(textPage);
          }
          mod.FPDF_ClosePage(activePage);
        }
      });
    },

    async renderThumbnail(
      pdfBytes: Uint8Array,
      pageIndex: number,
      maxWidth: number
    ): Promise<ThumbnailResult> {
      return withDocument(pdfBytes, (doc) => {
        const pageCount = mod.FPDF_GetPageCount(doc);
        const clamped = Math.max(0, Math.min(pageCount - 1, pageIndex));
        const page = mod.FPDF_LoadPage(doc, clamped);
        if (!page) {
          throw new PdfEngineError('INVALID_PDF');
        }
        try {
          const { visualWidthPt, visualHeightPt } = summarizePage(page, clamped);
          const scale = Math.max(0.1, maxWidth / Math.max(1, visualWidthPt));
          const rendered = renderPageRgba(
            page,
            visualWidthPt,
            visualHeightPt,
            scale,
            MAX_THUMBNAIL_PIXELS
          );
          return {
            pageIndex: clamped,
            width: rendered.width,
            height: rendered.height,
            rgba: rendered.rgba,
          };
        } finally {
          mod.FPDF_ClosePage(page);
        }
      });
    },

    async previewFontTier(
      pdfBytes: Uint8Array,
      pageIndex: number,
      objectIndex: number,
      candidateText: string,
      overrideFamily?: FallbackFontFamily,
      overrideBold?: boolean,
      overrideItalic?: boolean
    ): Promise<FontTierInfo> {
      return withDocument(pdfBytes, async (doc) => {
        const page = mod.FPDF_LoadPage(doc, pageIndex);
        if (!page) throw new PdfEngineError('INVALID_PDF');
        let textPage = 0;
        try {
          textPage = mod.FPDFText_LoadPage(page);
          const obj = mod.FPDFPage_GetObject(page, objectIndex);
          if (!obj || mod.FPDFPageObj_GetType(obj) !== FPDF_PAGEOBJ_TEXT) {
            throw new PdfEngineError('ENGINE_ERROR', 'Target text object not found');
          }
          const info = inspectRawTextObject(obj, objectIndex, textPage, true);
          const resolved = await resolveFontForTextEdit({
            baseFontName: info.fontName,
            embeddedFontBytes: info.embeddedFontBytes,
            fontFlags: info.fontFlags,
            fontWeight: info.fontWeight,
            italicAngle: info.italicAngle,
            newText: candidateText,
            overrideFamily,
            overrideBold,
            overrideItalic,
            fontLoader: async () => new Uint8Array(0),
          });
          return resolved.tierInfo;
        } finally {
          if (textPage) mod.FPDFText_ClosePage(textPage);
          mod.FPDF_ClosePage(page);
        }
      });
    },

    async createTestPdfWithEmbeddedFontRuns(opts): Promise<Uint8Array> {
      const doc = mod.FPDF_CreateNewDocument();
      if (!doc) throw new PdfEngineError('ENGINE_ERROR', 'Failed to create document');
      try {
        const page = mod.FPDFPage_New(doc, 0, opts.widthPt, opts.heightPt);
        let loadedFont = 0;
        try {
          loadedFont = loadFontIntoDoc(doc, opts.fontBytes);
          for (const run of opts.runs) {
            insertStyledTextObj(
              doc,
              page,
              loadedFont,
              run.text,
              run.size,
              run.x,
              run.y,
              0,
              run.color
            );
          }
          mod.FPDFPage_GenerateContent(page);
        } finally {
          if (loadedFont) mod.FPDFFont_Close(loadedFont);
          mod.FPDF_ClosePage(page);
        }
        return saveDocumentBytes(doc);
      } finally {
        mod.FPDF_CloseDocument(doc);
      }
    },

    async insertEmbeddedFontTextOnExistingPdf(opts): Promise<Uint8Array> {
      return withDocument(opts.pdfBytes, (doc) => {
        const page = mod.FPDF_LoadPage(doc, opts.pageIndex);
        if (!page) throw new PdfEngineError('INVALID_PDF');
        let loadedFont = 0;
        try {
          loadedFont = loadFontIntoDoc(doc, opts.fontBytes);
          insertStyledTextObj(
            doc,
            page,
            loadedFont,
            opts.text,
            opts.size,
            opts.x,
            opts.y,
            0,
            opts.color
          );
          mod.FPDFPage_GenerateContent(page);
        } finally {
          if (loadedFont) mod.FPDFFont_Close(loadedFont);
          mod.FPDF_ClosePage(page);
        }
        return saveDocumentBytes(doc);
      });
    },

    async forceNegativeDImageMatrixForTest(pdfBytes: Uint8Array, pageIndex: number): Promise<Uint8Array> {
      return withDocument(pdfBytes, (doc) => {
        const page = mod.FPDF_LoadPage(doc, pageIndex);
        if (!page) throw new PdfEngineError('INVALID_PDF');
        try {
          const count = mod.FPDFPage_CountObjects(page);
          for (let i = 0; i < count; i++) {
            const obj = mod.FPDFPage_GetObject(page, i);
            if (obj && mod.FPDFPageObj_GetType(obj) === FPDF_PAGEOBJ_IMAGE) {
              const b = getObjBounds(obj);
              const w = b.right - b.left;
              const h = b.top - b.bottom;
              setObjMatrix(obj, {
                a: w,
                b: 0,
                c: 0,
                d: -h,
                e: b.left,
                f: b.top,
              });
            }
          }
          mod.FPDFPage_GenerateContent(page);
        } finally {
          mod.FPDF_ClosePage(page);
        }
        return saveDocumentBytes(doc);
      });
    },
  };

  return engine;
}

export async function editExistingTextLine(
  engine: PdfiumEngine,
  pdfBytes: Uint8Array,
  options: EditExistingTextLineOptions
): Promise<{ pdfBytes: Uint8Array; fontTier: FontTierInfo }> {
  const { mod, fontLoader } = engine;
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);

  if (options.objectIndices.length === 0) {
    throw new PdfEngineError('ENGINE_ERROR', 'No text objects specified for edit');
  }

  const docPtr = checkedMalloc(mod, pdfBytes.byteLength);
  heapU8(mod).set(pdfBytes, docPtr);
  let doc = 0;

  try {
    doc = mod.FPDF_LoadMemDocument(docPtr, pdfBytes.byteLength, '');
    if (!doc) {
      throw new PdfEngineError(
        mod.FPDF_GetLastError() === FPDF_ERR_PASSWORD ? 'ENCRYPTED_PDF' : 'INVALID_PDF'
      );
    }

    const page = mod.FPDF_LoadPage(doc, options.pageIndex);
    if (!page) throw new PdfEngineError('INVALID_PDF');

    let textPage = 0;
    let loadedFont = 0;
    let fontTier: FontTierInfo = {
      tier: 'tier1',
      originalFontName: '',
      label: 'Original embedded font',
    };

    try {
      textPage = mod.FPDFText_LoadPage(page);
      const sortedAsc = [...options.objectIndices].sort((a, b) => a - b);
      const firstObj = mod.FPDFPage_GetObject(page, sortedAsc[0]);
      if (!firstObj || mod.FPDFPageObj_GetType(firstObj) !== FPDF_PAGEOBJ_TEXT) {
        throw new PdfEngineError('ENGINE_ERROR', 'Target object is not a text object');
      }

      // Extract properties from the first object before removing
      const view = () =>
        new DataView(
          heapU8(mod).buffer,
          heapU8(mod).byteOffset,
          heapU8(mod).byteLength
        );
      const scratchPtr = checkedMalloc(mod, 64);
      let matrix: Matrix2D;
      let rawFontSize: number;
      let fillColor: RgbaColor;
      let fontName: string;
      let fontFlags: number;
      let fontWeight: number;
      let italicAngle = 0;
      let embeddedFontBytes: Uint8Array | null = null;

      try {
        mod.FPDFPageObj_GetMatrix(firstObj, scratchPtr);
        const dv = view();
        matrix = {
          a: dv.getFloat32(scratchPtr, true),
          b: dv.getFloat32(scratchPtr + 4, true),
          c: dv.getFloat32(scratchPtr + 8, true),
          d: dv.getFloat32(scratchPtr + 12, true),
          e: dv.getFloat32(scratchPtr + 16, true),
          f: dv.getFloat32(scratchPtr + 20, true),
        };

        mod.FPDFTextObj_GetFontSize(firstObj, scratchPtr);
        rawFontSize = view().getFloat32(scratchPtr, true) || 12;

        mod.FPDFPageObj_GetFillColor(
          firstObj,
          scratchPtr,
          scratchPtr + 4,
          scratchPtr + 8,
          scratchPtr + 12
        );
        const dvColor = view();
        fillColor = {
          r: dvColor.getUint32(scratchPtr, true) & 0xff,
          g: dvColor.getUint32(scratchPtr + 4, true) & 0xff,
          b: dvColor.getUint32(scratchPtr + 8, true) & 0xff,
          a: dvColor.getUint32(scratchPtr + 12, true) & 0xff,
        };

        const font = mod.FPDFTextObj_GetFont(firstObj);
        const nameLen = font ? mod.FPDFFont_GetBaseFontName(font, 0, 0) : 0;
        if (font && nameLen > 1) {
          const namePtr = checkedMalloc(mod, nameLen);
          try {
            mod.FPDFFont_GetBaseFontName(font, namePtr, nameLen);
            fontName = mod.pdfium.UTF8ToString(namePtr) || 'Helvetica';
          } finally {
            mod.pdfium.wasmExports.free(namePtr);
          }
        } else {
          fontName = 'Helvetica';
        }

        fontFlags = font ? mod.FPDFFont_GetFlags(font) : 0;
        const w = font ? mod.FPDFFont_GetWeight(font) : -1;
        fontWeight = w > 0 ? w : 400;

        if (font && mod.FPDFFont_GetItalicAngle(font, scratchPtr)) {
          italicAngle = view().getInt32(scratchPtr, true);
        }

        if (font && mod.FPDFFont_GetIsEmbedded(font) === 1) {
          view().setUint32(scratchPtr, 0, true);
          if (mod.FPDFFont_GetFontData(font, 0, 0, scratchPtr)) {
            const dataLen = view().getUint32(scratchPtr, true);
            if (dataLen > 0) {
              const dataPtr = checkedMalloc(mod, dataLen);
              try {
                if (mod.FPDFFont_GetFontData(font, dataPtr, dataLen, scratchPtr)) {
                  embeddedFontBytes = heapU8(mod).slice(dataPtr, dataPtr + dataLen);
                }
              } finally {
                mod.pdfium.wasmExports.free(dataPtr);
              }
            }
          }
        }
      } finally {
        mod.pdfium.wasmExports.free(scratchPtr);
      }

      const effectiveFontSize = rawFontSize * (Math.hypot(matrix.a, matrix.b) || 1);
      const rotationDeg = (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
      fontTier = {
        tier: 'tier1',
        originalFontName: fontName,
        label: 'Original embedded font',
      };

      // Resolve font BEFORE mutating page objects so NON_LATIN_CHAR errors leave document untouched
      let resolvedFont: Awaited<ReturnType<typeof resolveFontForTextEdit>> | null = null;
      if (options.newText.length > 0) {
        resolvedFont = await resolveFontForTextEdit({
          baseFontName: fontName,
          embeddedFontBytes,
          fontFlags,
          fontWeight,
          italicAngle,
          newText: options.newText,
          overrideFamily: options.styleOverride?.fontFamily,
          overrideBold: options.styleOverride?.bold,
          overrideItalic: options.styleOverride?.italic,
          fontLoader,
        });
        fontTier = resolvedFont.tierInfo;
      }

      // Remove original text run(s) in descending index order and destroy handles
      const sortedDesc = [...options.objectIndices].sort((a, b) => b - a);
      for (const objIdx of sortedDesc) {
        const obj = mod.FPDFPage_GetObject(page, objIdx);
        if (obj) {
          mod.FPDFPage_RemoveObject(page, obj);
          mod.FPDFPageObj_Destroy(obj);
        }
      }

      // Insert replacement text object if non-empty
      if (options.newText.length > 0 && resolvedFont) {
        if (resolvedFont.standard14Name) {
          loadedFont = mod.FPDFText_LoadStandardFont(doc, resolvedFont.standard14Name);
        } else {
          const fontPtr = checkedMalloc(mod, resolvedFont.fontBytes.byteLength);
          heapU8(mod).set(resolvedFont.fontBytes, fontPtr);
          try {
            loadedFont = mod.FPDFText_LoadFont(
              doc,
              fontPtr,
              resolvedFont.fontBytes.byteLength,
              FPDF_FONT_TRUETYPE,
              true
            );
            if (!loadedFont) {
              loadedFont = mod.FPDFText_LoadFont(
                doc,
                fontPtr,
                resolvedFont.fontBytes.byteLength,
                FPDF_FONT_TRUETYPE,
                false
              );
            }
          } finally {
            mod.pdfium.wasmExports.free(fontPtr);
          }
        }

        if (!loadedFont) {
          throw new PdfEngineError('ENGINE_ERROR', 'Failed to load replacement font into PDFium');
        }

        const targetSize = options.styleOverride?.fontSize ?? effectiveFontSize;
        const targetColor = options.styleOverride?.color ?? fillColor;
        const newObj = mod.FPDFPageObj_CreateTextObj(doc, loadedFont, targetSize);
        if (!newObj) {
          throw new PdfEngineError('ENGINE_ERROR', 'Failed to create replacement text object');
        }

        const utf16ByteLen = (options.newText.length + 1) * 2;
        const utf16Ptr = checkedMalloc(mod, utf16ByteLen);
        try {
          const dv = view();
          for (let i = 0; i < options.newText.length; i++) {
            dv.setUint16(utf16Ptr + i * 2, options.newText.charCodeAt(i), true);
          }
          dv.setUint16(utf16Ptr + options.newText.length * 2, 0, true);
          if (!mod.FPDFText_SetText(newObj, utf16Ptr)) {
            mod.FPDFPageObj_Destroy(newObj);
            throw new PdfEngineError('ENGINE_ERROR', 'Failed to set replacement text');
          }
        } finally {
          mod.pdfium.wasmExports.free(utf16Ptr);
        }

        mod.FPDFPageObj_SetFillColor(
          newObj,
          targetColor.r,
          targetColor.g,
          targetColor.b,
          targetColor.a
        );

        const rad = (rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const matPtr = checkedMalloc(mod, 24);
        try {
          const dv = view();
          dv.setFloat32(matPtr, cos, true);
          dv.setFloat32(matPtr + 4, sin, true);
          dv.setFloat32(matPtr + 8, -sin, true);
          dv.setFloat32(matPtr + 12, cos, true);
          dv.setFloat32(matPtr + 16, matrix.e, true);
          dv.setFloat32(matPtr + 20, matrix.f, true);
          mod.FPDFPageObj_SetMatrix(newObj, matPtr);
        } finally {
          mod.pdfium.wasmExports.free(matPtr);
        }

        mod.FPDFPage_InsertObject(page, newObj);
      }

      mod.FPDFPage_GenerateContent(page);
    } finally {
      if (loadedFont) mod.FPDFFont_Close(loadedFont);
      if (textPage) mod.FPDFText_ClosePage(textPage);
      mod.FPDF_ClosePage(page);
    }

    const outBytes = saveDocWithMod(mod, doc);
    return { pdfBytes: outBytes, fontTier };
  } finally {
    if (doc) mod.FPDF_CloseDocument(doc);
    mod.pdfium.wasmExports.free(docPtr);
  }
}

export async function addTextObject(
  engine: PdfiumEngine,
  pdfBytes: Uint8Array,
  options: AddTextObjectOptions
): Promise<Uint8Array> {
  const { mod, fontLoader } = engine;
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);

  if (!options.text || options.text.length === 0) {
    return pdfBytes;
  }
  if (!isSupportedLatin1Text(options.text)) {
    throw new PdfEngineError('NON_LATIN_CHAR');
  }

  const matched = matchTier2Font({
    baseFontName: options.fontFamily,
    fontFlags: 32,
    fontWeight: options.bold ? 700 : 400,
    italicAngle: options.italic ? -12 : 0,
    overrideFamily: options.fontFamily,
    overrideBold: options.bold,
    overrideItalic: options.italic,
  });
  const fontBytes = await fontLoader(matched.fileName);

  const docPtr = checkedMalloc(mod, pdfBytes.byteLength);
  heapU8(mod).set(pdfBytes, docPtr);
  let doc = 0;

  try {
    doc = mod.FPDF_LoadMemDocument(docPtr, pdfBytes.byteLength, '');
    if (!doc) throw new PdfEngineError('INVALID_PDF');

    const page = mod.FPDF_LoadPage(doc, options.pageIndex);
    if (!page) throw new PdfEngineError('INVALID_PDF');

    let loadedFont = 0;
    try {
      const fontPtr = checkedMalloc(mod, fontBytes.byteLength);
      heapU8(mod).set(fontBytes, fontPtr);
      try {
        loadedFont = mod.FPDFText_LoadFont(
          doc,
          fontPtr,
          fontBytes.byteLength,
          FPDF_FONT_TRUETYPE,
          true
        );
        if (!loadedFont) {
          loadedFont = mod.FPDFText_LoadFont(
            doc,
            fontPtr,
            fontBytes.byteLength,
            FPDF_FONT_TRUETYPE,
            false
          );
        }
      } finally {
        mod.pdfium.wasmExports.free(fontPtr);
      }

      if (!loadedFont) {
        throw new PdfEngineError('ENGINE_ERROR', 'Failed to load font for new text object');
      }

      const clampedSize = Math.max(8, Math.min(72, options.fontSize));
      const newObj = mod.FPDFPageObj_CreateTextObj(doc, loadedFont, clampedSize);
      if (!newObj) {
        throw new PdfEngineError('ENGINE_ERROR', 'Failed to create new text object');
      }

      const utf16Len = (options.text.length + 1) * 2;
      const utf16Ptr = checkedMalloc(mod, utf16Len);
      try {
        const dv = new DataView(
          heapU8(mod).buffer,
          heapU8(mod).byteOffset,
          heapU8(mod).byteLength
        );
        for (let i = 0; i < options.text.length; i++) {
          dv.setUint16(utf16Ptr + i * 2, options.text.charCodeAt(i), true);
        }
        dv.setUint16(utf16Ptr + options.text.length * 2, 0, true);
        if (!mod.FPDFText_SetText(newObj, utf16Ptr)) {
          mod.FPDFPageObj_Destroy(newObj);
          throw new PdfEngineError('ENGINE_ERROR', 'Failed to set text string');
        }
      } finally {
        mod.pdfium.wasmExports.free(utf16Ptr);
      }

      mod.FPDFPageObj_SetFillColor(
        newObj,
        options.color.r,
        options.color.g,
        options.color.b,
        options.color.a
      );

      const matPtr = checkedMalloc(mod, 24);
      try {
        const dv = new DataView(
          heapU8(mod).buffer,
          heapU8(mod).byteOffset,
          heapU8(mod).byteLength
        );
        dv.setFloat32(matPtr, 1, true);
        dv.setFloat32(matPtr + 4, 0, true);
        dv.setFloat32(matPtr + 8, 0, true);
        dv.setFloat32(matPtr + 12, 1, true);
        dv.setFloat32(matPtr + 16, options.x, true);
        dv.setFloat32(matPtr + 20, options.y, true);
        mod.FPDFPageObj_SetMatrix(newObj, matPtr);
      } finally {
        mod.pdfium.wasmExports.free(matPtr);
      }

      mod.FPDFPage_InsertObject(page, newObj);
      mod.FPDFPage_GenerateContent(page);
    } finally {
      if (loadedFont) mod.FPDFFont_Close(loadedFont);
      mod.FPDF_ClosePage(page);
    }

    return saveDocWithMod(mod, doc);
  } finally {
    if (doc) mod.FPDF_CloseDocument(doc);
    mod.pdfium.wasmExports.free(docPtr);
  }
}

export async function transformImageObject(
  engine: PdfiumEngine,
  pdfBytes: Uint8Array,
  options: TransformImageObjectOptions
): Promise<Uint8Array> {
  const { mod } = engine;
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);

  const docPtr = checkedMalloc(mod, pdfBytes.byteLength);
  heapU8(mod).set(pdfBytes, docPtr);
  let doc = 0;

  try {
    doc = mod.FPDF_LoadMemDocument(docPtr, pdfBytes.byteLength, '');
    if (!doc) throw new PdfEngineError('INVALID_PDF');

    const page = mod.FPDF_LoadPage(doc, options.pageIndex);
    if (!page) throw new PdfEngineError('INVALID_PDF');

    try {
      const obj = mod.FPDFPage_GetObject(page, options.objectIndex);
      if (!obj || mod.FPDFPageObj_GetType(obj) !== FPDF_PAGEOBJ_IMAGE) {
        throw new PdfEngineError('ENGINE_ERROR', 'Target object is not an image object');
      }

      // Measure actual current bounds in PDFium for maximum accuracy
      const boundsPtr = checkedMalloc(mod, 16);
      let curr: PdfRect = options.oldRect;
      try {
        if (
          mod.FPDFPageObj_GetBounds(
            obj,
            boundsPtr,
            boundsPtr + 4,
            boundsPtr + 8,
            boundsPtr + 12
          )
        ) {
          const dv = new DataView(
            heapU8(mod).buffer,
            heapU8(mod).byteOffset,
            heapU8(mod).byteLength
          );
          curr = {
            left: dv.getFloat32(boundsPtr, true),
            bottom: dv.getFloat32(boundsPtr + 4, true),
            right: dv.getFloat32(boundsPtr + 8, true),
            top: dv.getFloat32(boundsPtr + 12, true),
          };
        }
      } finally {
        mod.pdfium.wasmExports.free(boundsPtr);
      }

      const oldW = Math.max(0.001, curr.right - curr.left);
      const oldH = Math.max(0.001, curr.top - curr.bottom);
      const newW = Math.max(1, options.newRect.right - options.newRect.left);
      const newH = Math.max(1, options.newRect.top - options.newRect.bottom);

      // Relative positive scale + translation delta preserves negative `d < 0` orientation without flipping
      const sx = newW / oldW;
      const sy = newH / oldH;
      const tx = options.newRect.left - sx * curr.left;
      const ty = options.newRect.bottom - sy * curr.bottom;

      mod.FPDFPageObj_Transform(obj, sx, 0, 0, sy, tx, ty);
      mod.FPDFPage_GenerateContent(page);
    } finally {
      mod.FPDF_ClosePage(page);
    }

    return saveDocWithMod(mod, doc);
  } finally {
    if (doc) mod.FPDF_CloseDocument(doc);
    mod.pdfium.wasmExports.free(docPtr);
  }
}

export async function deletePageObjects(
  engine: PdfiumEngine,
  pdfBytes: Uint8Array,
  pageIndex: number,
  objectIndices: number[]
): Promise<Uint8Array> {
  const { mod } = engine;
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);
  if (objectIndices.length === 0) return pdfBytes;

  const docPtr = checkedMalloc(mod, pdfBytes.byteLength);
  heapU8(mod).set(pdfBytes, docPtr);
  let doc = 0;

  try {
    doc = mod.FPDF_LoadMemDocument(docPtr, pdfBytes.byteLength, '');
    if (!doc) throw new PdfEngineError('INVALID_PDF');

    const page = mod.FPDF_LoadPage(doc, pageIndex);
    if (!page) throw new PdfEngineError('INVALID_PDF');

    try {
      const sortedDesc = [...new Set(objectIndices)].sort((a, b) => b - a);
      for (const idx of sortedDesc) {
        const obj = mod.FPDFPage_GetObject(page, idx);
        if (obj) {
          mod.FPDFPage_RemoveObject(page, obj);
          mod.FPDFPageObj_Destroy(obj);
        }
      }
      mod.FPDFPage_GenerateContent(page);
    } finally {
      mod.FPDF_ClosePage(page);
    }

    return saveDocWithMod(mod, doc);
  } finally {
    if (doc) mod.FPDF_CloseDocument(doc);
    mod.pdfium.wasmExports.free(docPtr);
  }
}

export async function extractFullPageText(
  engine: PdfiumEngine,
  pdfBytes: Uint8Array,
  pageIndex: number
): Promise<string> {
  const { mod } = engine;
  validatePdfHeaderAndSize(pdfBytes, MAX_PDF_BYTES);

  const docPtr = checkedMalloc(mod, pdfBytes.byteLength);
  heapU8(mod).set(pdfBytes, docPtr);
  let doc = 0;

  try {
    doc = mod.FPDF_LoadMemDocument(docPtr, pdfBytes.byteLength, '');
    if (!doc) throw new PdfEngineError('INVALID_PDF');
    const page = mod.FPDF_LoadPage(doc, pageIndex);
    if (!page) throw new PdfEngineError('INVALID_PDF');
    let textPage = 0;
    try {
      textPage = mod.FPDFText_LoadPage(page);
      if (!textPage) return '';
      const charCount = mod.FPDFText_CountChars(textPage);
      if (charCount <= 0) return '';
      const byteLen = (charCount + 1) * 2;
      const bufPtr = checkedMalloc(mod, byteLen);
      try {
        const writtenChars = mod.FPDFText_GetText(textPage, 0, charCount, bufPtr);
        if (writtenChars <= 1) return '';
        const slice = heapU8(mod).slice(bufPtr, bufPtr + (writtenChars - 1) * 2);
        return new TextDecoder('utf-16le').decode(slice);
      } finally {
        mod.pdfium.wasmExports.free(bufPtr);
      }
    } finally {
      if (textPage) mod.FPDFText_ClosePage(textPage);
      mod.FPDF_ClosePage(page);
    }
  } finally {
    if (doc) mod.FPDF_CloseDocument(doc);
    mod.pdfium.wasmExports.free(docPtr);
  }
}

function saveDocWithMod(mod: WrappedPdfiumModule, doc: number): Uint8Array {
  const writer = mod.PDFiumExt_OpenFileWriter();
  if (!writer) {
    throw new PdfEngineError('ENGINE_ERROR', 'Failed to open PDFium file writer');
  }
  try {
    const ok = mod.PDFiumExt_SaveAsCopy(doc, writer);
    if (!ok) {
      throw new PdfEngineError('ENGINE_ERROR', 'Failed to save modified PDF');
    }
    const size = mod.PDFiumExt_GetFileWriterSize(writer);
    const outPtr = checkedMalloc(mod, Math.max(1, size));
    try {
      mod.PDFiumExt_GetFileWriterData(writer, outPtr, size);
      return heapU8(mod).slice(outPtr, outPtr + size);
    } finally {
      mod.pdfium.wasmExports.free(outPtr);
    }
  } finally {
    mod.PDFiumExt_CloseFileWriter(writer);
  }
}
