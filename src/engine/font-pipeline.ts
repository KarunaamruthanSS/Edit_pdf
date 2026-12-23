import * as opentype from 'opentype.js';
import type {
  FallbackFontFamily,
  FallbackFontStyle,
  FontTierInfo,
} from '../shared/types';
import { PdfEngineError } from './errors';

// PDF ISO 32000-1 Table 123 FontDescriptor Flags (1-based bit positions -> 0-based masks)
export const PDF_FONT_FLAG_FIXED_PITCH = 1 << 0; // bit 1
export const PDF_FONT_FLAG_SERIF = 1 << 1; // bit 2
export const PDF_FONT_FLAG_SYMBOLIC = 1 << 2; // bit 3
export const PDF_FONT_FLAG_SCRIPT = 1 << 3; // bit 4
export const PDF_FONT_FLAG_NONSYMBOLIC = 1 << 5; // bit 6
export const PDF_FONT_FLAG_ITALIC = 1 << 6; // bit 7
export const PDF_FONT_FLAG_FORCE_BOLD = 1 << 18; // bit 19

export type FontLoader = (fileName: string) => Promise<Uint8Array>;

const STANDARD_14_LATIN_FONTS = new Set<string>([
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Helvetica-BoldOblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Times-BoldItalic',
  'Courier',
  'Courier-Bold',
  'Courier-Oblique',
  'Courier-BoldOblique',
]);

export function stripSubsetPrefix(fontName: string): string {
  return (fontName || '').trim().replace(/^[A-Z]{6}\+/, '');
}

export function isStandard14LatinFont(fontName: string): boolean {
  return STANDARD_14_LATIN_FONTS.has(fontName.trim());
}

export function isSupportedLatin1Text(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x0020 || cp > 0x00ff) {
      return false;
    }
  }
  return true;
}

export function isWinAnsiStandard14Text(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x0020 || cp > 0x00ff || (cp >= 0x007f && cp <= 0x009f)) {
      return false;
    }
  }
  return true;
}

export function isOttoCffHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f && // 'O'
    bytes[1] === 0x54 && // 'T'
    bytes[2] === 0x54 && // 'T'
    bytes[3] === 0x4f // 'O'
  );
}

/**
 * Inspects the raw SFNT directory and `cmap` table header to verify at least one
 * Unicode `cmap` subtable (`platformID === 0`, or `platformID === 3` with `encodingID === 1 | 10`).
 */
export function hasValidUnicodeCmapSubtable(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 16 || isOttoCffHeader(bytes)) {
    return false;
  }
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const numTables = view.getUint16(4, false);
    if (12 + numTables * 16 > bytes.byteLength) {
      return false;
    }

    let cmapOffset = -1;
    let cmapLength = 0;
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag = String.fromCharCode(
        bytes[rec],
        bytes[rec + 1],
        bytes[rec + 2],
        bytes[rec + 3]
      );
      if (tag === 'cmap') {
        cmapOffset = view.getUint32(rec + 8, false);
        cmapLength = view.getUint32(rec + 12, false);
        break;
      }
    }

    if (cmapOffset < 0 || cmapOffset + 4 > bytes.byteLength || cmapLength < 4) {
      return false;
    }

    const numSubtables = view.getUint16(cmapOffset + 2, false);
    if (cmapOffset + 4 + numSubtables * 8 > bytes.byteLength) {
      return false;
    }

    for (let i = 0; i < numSubtables; i++) {
      const rec = cmapOffset + 4 + i * 8;
      const platformID = view.getUint16(rec, false);
      const encodingID = view.getUint16(rec + 2, false);
      if (platformID === 0 || (platformID === 3 && (encodingID === 1 || encodingID === 10))) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function readBinaryOs2FsType(bytes: Uint8Array): number | null {
  if (!bytes || bytes.byteLength < 16) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const numTables = view.getUint16(4, false);
    if (12 + numTables * 16 > bytes.byteLength) return null;
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag = String.fromCharCode(
        bytes[rec],
        bytes[rec + 1],
        bytes[rec + 2],
        bytes[rec + 3]
      );
      if (tag === 'OS/2') {
        const offset = view.getUint32(rec + 8, false);
        const length = view.getUint32(rec + 12, false);
        if (offset + 10 <= bytes.byteLength && length >= 10) {
          return view.getUint16(offset + 8, false);
        }
        return null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isRestrictedFsType(fsType: number): boolean {
  const mask = fsType & 0x000f;
  return mask === 0x0002 || mask === 0x0004 || (mask & 0x0002) !== 0 || (mask & 0x0004) !== 0;
}

export interface MatchTier2Input {
  baseFontName: string;
  fontFlags: number;
  fontWeight: number;
  italicAngle: number;
  overrideFamily?: FallbackFontFamily;
  overrideBold?: boolean;
  overrideItalic?: boolean;
}

export interface MatchedTier2Descriptor {
  family: FallbackFontFamily;
  style: FallbackFontStyle;
  fileName: string;
  isBold: boolean;
  isItalic: boolean;
}

export function detectFontBoldItalic(
  baseFontName: string,
  fontFlags: number,
  fontWeight: number,
  italicAngle: number
): { isBold: boolean; isItalic: boolean } {
  const clean = stripSubsetPrefix(baseFontName);
  const isBold =
    fontWeight >= 600 ||
    (fontFlags & PDF_FONT_FLAG_FORCE_BOLD) !== 0 ||
    /bold|black|heavy|demi|semibold|extrabold/i.test(clean);
  const isItalic =
    Math.abs(italicAngle) > 0.5 ||
    (fontFlags & PDF_FONT_FLAG_ITALIC) !== 0 ||
    /italic|oblique|slanted|inclined/i.test(clean);
  return { isBold, isItalic };
}

export function matchTier2Font(input: MatchTier2Input): MatchedTier2Descriptor {
  const clean = stripSubsetPrefix(input.baseFontName);
  const compact = clean.toLowerCase().replace(/[^a-z0-9]/g, '');

  let family: FallbackFontFamily;
  if (input.overrideFamily) {
    family = input.overrideFamily;
  } else if (compact.includes('calibri') || compact.includes('carlito')) {
    family = 'Carlito';
  } else if (compact.includes('cambria') || compact.includes('caladea')) {
    family = 'Caladea';
  } else if (
    compact.includes('courier') ||
    compact.includes('cousine') ||
    compact.includes('consolas') ||
    compact.includes('menlo') ||
    compact.includes('monaco') ||
    compact.includes('lucidaconsole') ||
    compact.includes('monospace') ||
    compact.endsWith('mono')
  ) {
    family = 'Cousine';
  } else if (
    compact.includes('times') ||
    compact.includes('tinos') ||
    compact.includes('georgia') ||
    compact.includes('garamond') ||
    compact.includes('palatino') ||
    compact.includes('baskerville') ||
    compact.includes('bookantiqua') ||
    compact.includes('minion')
  ) {
    family = 'Tinos';
  } else if (
    compact.includes('arial') ||
    compact.includes('helvetica') ||
    compact.includes('arimo') ||
    compact.includes('verdana') ||
    compact.includes('tahoma') ||
    compact.includes('trebuchet') ||
    compact.includes('segoe') ||
    compact.includes('roboto') ||
    compact.includes('opensans') ||
    compact.includes('inter') ||
    compact.includes('lato')
  ) {
    family = 'Arimo';
  } else if ((input.fontFlags & PDF_FONT_FLAG_FIXED_PITCH) !== 0) {
    family = 'Cousine';
  } else if ((input.fontFlags & PDF_FONT_FLAG_SERIF) !== 0) {
    family = 'Tinos';
  } else {
    family = 'Arimo';
  }

  const intrinsic = detectFontBoldItalic(
    input.baseFontName,
    input.fontFlags,
    input.fontWeight,
    input.italicAngle
  );
  const isBold = input.overrideBold !== undefined ? input.overrideBold : intrinsic.isBold;
  const isItalic = input.overrideItalic !== undefined ? input.overrideItalic : intrinsic.isItalic;

  const style: FallbackFontStyle =
    isBold && isItalic
      ? 'BoldItalic'
      : isBold
        ? 'Bold'
        : isItalic
          ? 'Italic'
          : 'Regular';

  return {
    family,
    style,
    fileName: `${family}-${style}.ttf`,
    isBold,
    isItalic,
  };
}

export function canReuseEmbeddedSubsetForInspection(embeddedFontBytes: Uint8Array | null): boolean {
  if (!embeddedFontBytes || embeddedFontBytes.byteLength < 16) return false;
  if (isOttoCffHeader(embeddedFontBytes)) return false;
  const safeCopy = embeddedFontBytes.slice();
  if (!hasValidUnicodeCmapSubtable(safeCopy)) return false;
  try {
    const parsed = opentype.parse(safeCopy.buffer);
    if (!parsed || !parsed.supported) return false;
    const os2FsType = parsed.tables?.os2?.fsType ?? readBinaryOs2FsType(safeCopy) ?? 0;
    if (isRestrictedFsType(os2FsType)) return false;
    return true;
  } catch {
    return false;
  }
}

export interface ResolveFontInput {
  baseFontName: string;
  embeddedFontBytes: Uint8Array | null;
  fontFlags: number;
  fontWeight: number;
  italicAngle: number;
  newText: string;
  overrideFamily?: FallbackFontFamily;
  overrideBold?: boolean;
  overrideItalic?: boolean;
  fontLoader: FontLoader;
}

export interface ResolvedFontResult {
  tier: 'tier1' | 'tier2';
  fontBytes: Uint8Array;
  standard14Name?: string;
  tierInfo: FontTierInfo;
}

export async function resolveFontForTextEdit(input: ResolveFontInput): Promise<ResolvedFontResult> {
  const intrinsic = detectFontBoldItalic(
    input.baseFontName,
    input.fontFlags,
    input.fontWeight,
    input.italicAngle
  );
  const hasStyleOverride =
    input.overrideFamily !== undefined ||
    (input.overrideBold !== undefined && input.overrideBold !== intrinsic.isBold) ||
    (input.overrideItalic !== undefined && input.overrideItalic !== intrinsic.isItalic);

  if (!hasStyleOverride) {
    // 1a. Try Tier-1 embedded TrueType subset
    if (input.embeddedFontBytes && input.embeddedFontBytes.byteLength >= 16) {
      const safeCopy = input.embeddedFontBytes.slice();
      if (!isOttoCffHeader(safeCopy) && hasValidUnicodeCmapSubtable(safeCopy)) {
        try {
          const parsed = opentype.parse(safeCopy.buffer);
          const os2FsType = parsed.tables?.os2?.fsType ?? readBinaryOs2FsType(safeCopy) ?? 0;
          if (parsed && parsed.supported && !isRestrictedFsType(os2FsType)) {
            let allGlyphsPresent = true;
            for (const ch of input.newText) {
              if (parsed.charToGlyphIndex(ch) <= 0) {
                allGlyphsPresent = false;
                break;
              }
            }
            if (allGlyphsPresent) {
              return {
                tier: 'tier1',
                fontBytes: safeCopy,
                tierInfo: {
                  tier: 'tier1',
                  originalFontName: input.baseFontName,
                  label: 'Original embedded font',
                },
              };
            }
          }
        } catch {
          // Fall through cleanly to Tier-2
        }
      }
    } else if (
      (!input.embeddedFontBytes || input.embeddedFontBytes.byteLength === 0) &&
      isStandard14LatinFont(input.baseFontName) &&
      isWinAnsiStandard14Text(input.newText)
    ) {
      // 1b. Unembedded Standard-14 WinAnsi font
      return {
        tier: 'tier1',
        fontBytes: new Uint8Array(0),
        standard14Name: input.baseFontName.trim(),
        tierInfo: {
          tier: 'tier1',
          originalFontName: input.baseFontName,
          label: 'Original embedded font',
        },
      };
    }
  }

  // 2. Tier-2 SIL OFL-1.1 metric-compatible Latin fallback (.ttf)
  if (!isSupportedLatin1Text(input.newText)) {
    throw new PdfEngineError('NON_LATIN_CHAR');
  }

  const matched = matchTier2Font({
    baseFontName: input.baseFontName,
    fontFlags: input.fontFlags,
    fontWeight: input.fontWeight,
    italicAngle: input.italicAngle,
    overrideFamily: input.overrideFamily,
    overrideBold: input.overrideBold,
    overrideItalic: input.overrideItalic,
  });

  const fontBytes = await input.fontLoader(matched.fileName);

  return {
    tier: 'tier2',
    fontBytes,
    tierInfo: {
      tier: 'tier2',
      originalFontName: input.baseFontName,
      matchedFamily: matched.family,
      matchedStyle: matched.style,
      label: `Matched font: ${matched.family} ${matched.style}`,
    },
  };
}
