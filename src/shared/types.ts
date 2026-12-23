export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfRect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type FallbackFontFamily = 'Arimo' | 'Tinos' | 'Cousine' | 'Carlito' | 'Caladea';
export type FallbackFontStyle = 'Regular' | 'Bold' | 'Italic' | 'BoldItalic';

export type EditorTool =
  | 'select'
  | 'add-text'
  | 'add-image'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'ink'
  | 'highlight'
  | 'signature';

export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface PageSummary {
  pageIndex: number;
  widthPt: number;
  heightPt: number;
  rotation: PageRotation;
  hasText: boolean;
  objectCount: number;
}

export interface FontTierInfo {
  tier: 'tier1' | 'tier2';
  originalFontName: string;
  matchedFamily?: FallbackFontFamily;
  matchedStyle?: FallbackFontStyle;
  reason?: string;
  label: string;
}

export interface InspectedTextLine {
  lineIndex: number;
  objectIndices: number[];
  text: string;
  bounds: PdfRect;
  originX: number;
  originY: number;
  rotationDeg: number;
  matrix: Matrix2D;
  rawFontSize: number;
  effectiveFontSize: number;
  fontName: string;
  fontFlags: number;
  isBold: boolean;
  isItalic: boolean;
  color: RgbaColor;
  tier1Eligible: boolean;
  defaultMatchedFamily: FallbackFontFamily;
  defaultMatchedStyle: FallbackFontStyle;
}

export interface InspectedImageObj {
  imageIndex: number;
  objectIndex: number;
  bounds: PdfRect;
  matrix: Matrix2D;
  pixelWidth: number;
  pixelHeight: number;
}

export type FormFieldType = 'text' | 'checkbox' | 'dropdown' | 'radio';

export interface FormFieldItem {
  name: string;
  widgetId: string;
  type: FormFieldType;
  pageIndex: number;
  bounds: PdfRect;
  value: string | boolean;
  options?: string[];
  radioOptionValue?: string;
  readOnly?: boolean;
  multiline?: boolean;
}

export interface TextStyleOverride {
  fontFamily?: FallbackFontFamily;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: RgbaColor;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'ink' | 'highlight';

export interface ShapePayload {
  kind: ShapeKind;
  pageIndex: number;
  rect?: PdfRect;
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  points?: Array<{ x: number; y: number }>;
  strokeColor: RgbaColor;
  fillColor?: RgbaColor | null;
  strokeWidth: number;
  opacity?: number;
}

export interface DocumentNotices {
  isScannedPage: boolean;
  hasXfa: boolean;
}

export interface InspectedPageResult {
  pageIndex: number;
  scale: number;
  bitmapWidth: number;
  bitmapHeight: number;
  rgba: Uint8Array;
  pageSummary: PageSummary;
  pages: PageSummary[];
  textLines: InspectedTextLine[];
  images: InspectedImageObj[];
  formFields: FormFieldItem[];
  notices: DocumentNotices;
}

export interface ThumbnailResult {
  pageIndex: number;
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type EditCommand =
  | {
      type: 'EDIT_TEXT_LINE';
      pageIndex: number;
      lineIndex: number;
      objectIndices: number[];
      newText: string;
      styleOverride?: TextStyleOverride;
    }
  | {
      type: 'ADD_TEXT';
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
  | {
      type: 'ADD_IMAGE';
      pageIndex: number;
      imageBytes: Uint8Array;
      mimeType: 'image/png' | 'image/jpeg';
      targetRect?: PdfRect;
    }
  | {
      type: 'TRANSFORM_IMAGE';
      pageIndex: number;
      objectIndex: number;
      oldRect: PdfRect;
      newRect: PdfRect;
    }
  | {
      type: 'DELETE_OBJECTS';
      pageIndex: number;
      objectIndices: number[];
    }
  | {
      type: 'ADD_SHAPE';
      shape: ShapePayload;
    }
  | {
      type: 'UPDATE_FORM_FIELD';
      name: string;
      value: string | boolean;
    }
  | {
      type: 'REORDER_PAGES';
      fromIndex: number;
      toIndex: number;
    }
  | {
      type: 'ROTATE_PAGE';
      pageIndex: number;
      deltaDeg: 90 | -90 | 180 | 270;
    }
  | {
      type: 'DELETE_PAGE';
      pageIndex: number;
    }
  | {
      type: 'INSERT_BLANK_PAGE';
      afterPageIndex: number;
      widthPt?: number;
      heightPt?: number;
    }
  | {
      type: 'INSERT_EXTERNAL_PDF';
      afterPageIndex: number;
      externalPdfBytes: Uint8Array;
    };

export interface UndoRedoMeta {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  isDirty: boolean;
}

export type PdfErrorCode =
  | 'INVALID_PDF'
  | 'FILE_TOO_LARGE'
  | 'ENCRYPTED_PDF'
  | 'NON_LATIN_CHAR'
  | 'UNSUPPORTED_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'LAST_PAGE_DELETE_FORBIDDEN'
  | 'ENGINE_ERROR';

export type WorkerRequest =
  | { id: number; type: 'LOAD_PDF'; pdfBytes: Uint8Array; fileName: string; scale: number }
  | { id: number; type: 'RENDER_PAGE'; pageIndex: number; scale: number }
  | { id: number; type: 'RENDER_THUMBNAIL'; pageIndex: number; maxWidth: number }
  | { id: number; type: 'APPLY_EDIT'; command: EditCommand; activePageIndex: number; scale: number }
  | {
      id: number;
      type: 'PREVIEW_FONT_TIER';
      pageIndex: number;
      lineIndex: number;
      candidateText: string;
      overrideFamily?: FallbackFontFamily;
      overrideBold?: boolean;
      overrideItalic?: boolean;
    }
  | { id: number; type: 'UNDO'; activePageIndex: number; scale: number }
  | { id: number; type: 'REDO'; activePageIndex: number; scale: number }
  | { id: number; type: 'EXPORT_PDF'; flattenForms: boolean };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      type: 'PAGE_STATE';
      page: InspectedPageResult;
      history: UndoRedoMeta;
      lastFontTier?: FontTierInfo;
    }
  | {
      id: number;
      ok: true;
      type: 'THUMBNAIL';
      thumbnail: ThumbnailResult;
    }
  | {
      id: number;
      ok: true;
      type: 'FONT_TIER_PREVIEW';
      fontTier: FontTierInfo;
    }
  | {
      id: number;
      ok: true;
      type: 'EXPORTED_PDF';
      pdfBytes: Uint8Array;
    }
  | {
      id: number;
      ok: false;
      code: PdfErrorCode;
      message: string;
    };
