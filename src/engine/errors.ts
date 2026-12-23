import type { PdfErrorCode } from '../shared/types';

export const UX_ERROR_MESSAGES: Record<PdfErrorCode, string> = {
  INVALID_PDF: 'Unable to open file. Please choose a valid, uncorrupted PDF document.',
  FILE_TOO_LARGE: 'File exceeds the 50 MB local memory limit. Please choose a smaller PDF.',
  ENCRYPTED_PDF: 'This PDF is password-protected. Remove encryption before opening or inserting it.',
  NON_LATIN_CHAR: 'Only Latin characters (U+0020–U+00FF) are supported by fallback fonts.',
  UNSUPPORTED_IMAGE: 'Unsupported image format. Please select a PNG or JPEG file.',
  IMAGE_TOO_LARGE: 'Image is too large. Please choose one under 25 MB and 64 megapixels.',
  LAST_PAGE_DELETE_FORBIDDEN: 'Cannot delete the only page',
  ENGINE_ERROR: 'An unexpected PDF engine error occurred.',
};

export const MAX_PDF_BYTES = 50 * 1024 * 1024;

export class PdfEngineError extends Error {
  readonly code: PdfErrorCode;

  constructor(code: PdfErrorCode, message?: string) {
    super(message ?? UX_ERROR_MESSAGES[code]);
    this.name = 'PdfEngineError';
    this.code = code;
  }
}

export function validatePdfHeaderAndSize(bytes: Uint8Array, totalSizeLimit = MAX_PDF_BYTES): void {
  if (!bytes || bytes.byteLength === 0) {
    throw new PdfEngineError('INVALID_PDF');
  }
  if (bytes.byteLength > totalSizeLimit) {
    throw new PdfEngineError('FILE_TOO_LARGE');
  }
  // PDF spec allows `%PDF-` within the first 1024 bytes (typically at offset 0)
  const scanLen = Math.min(bytes.byteLength, 1024);
  let foundHeader = false;
  for (let i = 0; i <= scanLen - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      foundHeader = true;
      break;
    }
  }
  if (!foundHeader) {
    throw new PdfEngineError('INVALID_PDF');
  }
}
