import { PdfEngineError } from './errors';

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 64 * 1024 * 1024;

export type SupportedImageFormat = 'png' | 'jpeg';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readPngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(12, false) !== 0x49484452) return null; // IHDR
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
}

function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      if (offset + 9 > bytes.byteLength) return null;
      return { height: view.getUint16(offset + 5, false), width: view.getUint16(offset + 7, false) };
    }
    const segmentLength = view.getUint16(offset + 2, false);
    if (segmentLength < 2) return null;
    offset += 2 + segmentLength;
  }
  return null;
}

/**
 * Identify an image from its content (never its declared MIME type) and reject it if decoding
 * would need excessive memory. Reads headers only, so it is safe to call before any decoder.
 */
export function validateImage(bytes: Uint8Array): SupportedImageFormat {
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new PdfEngineError('IMAGE_TOO_LARGE');
  }
  const isPng = PNG_SIGNATURE.every((b, i) => bytes[i] === b);
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const size = isPng ? readPngSize(bytes) : isJpeg ? readJpegSize(bytes) : null;
  if (!size || size.width === 0 || size.height === 0) {
    throw new PdfEngineError('UNSUPPORTED_IMAGE');
  }
  if (size.width * size.height > MAX_IMAGE_PIXELS) {
    throw new PdfEngineError('IMAGE_TOO_LARGE');
  }
  return isPng ? 'png' : 'jpeg';
}
