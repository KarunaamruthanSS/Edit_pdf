import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PDF_FONT_FLAG_FIXED_PITCH,
  PDF_FONT_FLAG_FORCE_BOLD,
  PDF_FONT_FLAG_ITALIC,
  PDF_FONT_FLAG_SERIF,
  hasValidUnicodeCmapSubtable,
  isOttoCffHeader,
  matchTier2Font,
  resolveFontForTextEdit,
  stripSubsetPrefix,
} from '../../src/engine/font-pipeline';
import { buildOttoCffFont, buildTrueTypeSubsetTtf } from '../helpers/ttf-fixture';

const diskFontLoader = async (fileName: string): Promise<Uint8Array> => {
  const fullPath = path.resolve(process.cwd(), 'public', 'fonts', fileName);
  const buf = await fs.readFile(fullPath);
  return new Uint8Array(buf);
};

describe('font-pipeline — Safe Two-Tier Font Pipeline (AC-2, AC-3)', () => {
  it('strips 6-letter uppercase subset prefixes cleanly', () => {
    expect(stripSubsetPrefix('ABCDEF+Calibri-Bold')).toBe('Calibri-Bold');
    expect(stripSubsetPrefix('XYZQWE+TimesNewRomanPS-ItalicMT')).toBe('TimesNewRomanPS-ItalicMT');
    expect(stripSubsetPrefix('ArialMT')).toBe('ArialMT');
  });

  it('reuses Tier-1 embedded TrueType subset when Unicode cmap, fsType, and glyphs all pass', async () => {
    const subsetBytes = await buildTrueTypeSubsetTtf({
      allowedChars: 'Invoice #1024',
      fsType: 0,
    });
    expect(isOttoCffHeader(subsetBytes)).toBe(false);
    expect(hasValidUnicodeCmapSubtable(subsetBytes)).toBe(true);

    const resolved = await resolveFontForTextEdit({
      baseFontName: 'ABCDEF+Arimo-Regular',
      embeddedFontBytes: subsetBytes,
      fontFlags: 32,
      fontWeight: 400,
      italicAngle: 0,
      newText: 'Invoice #2042', // all chars exist in 'Invoice #1024'
      fontLoader: () => {
        throw new Error('Tier-2 fontLoader must NOT be called for Tier-1 reuse');
      },
    });

    expect(resolved.tier).toBe('tier1');
    expect(resolved.tierInfo.label).toBe('Original embedded font');
    expect(resolved.fontBytes).toEqual(subsetBytes);
  });

  it('falls back to Tier-2 when a Latin character is missing from the embedded subset', async () => {
    const subsetBytes = await buildTrueTypeSubsetTtf({
      allowedChars: 'Invoice 10',
    });
    const resolved = await resolveFontForTextEdit({
      baseFontName: 'QWERTY+Calibri-Bold',
      embeddedFontBytes: subsetBytes,
      fontFlags: 32,
      fontWeight: 700,
      italicAngle: 0,
      newText: 'Invoice 99', // '9' is absent from subset
      fontLoader: diskFontLoader,
    });

    expect(resolved.tier).toBe('tier2');
    expect(resolved.tierInfo.matchedFamily).toBe('Carlito');
    expect(resolved.tierInfo.matchedStyle).toBe('Bold');
    expect(resolved.tierInfo.label).toBe('Matched font: Carlito Bold');
    expect(resolved.fontBytes.byteLength).toBeGreaterThan(10000);
  });

  it('rejects OTTO CFF OpenType fonts and falls back to Tier-2 without crashing', async () => {
    const ottoBytes = buildOttoCffFont('Section 4');
    expect(isOttoCffHeader(ottoBytes)).toBe(true);

    const resolved = await resolveFontForTextEdit({
      baseFontName: 'ASDFGH+Cambria-Italic',
      embeddedFontBytes: ottoBytes,
      fontFlags: PDF_FONT_FLAG_SERIF | PDF_FONT_FLAG_ITALIC,
      fontWeight: 400,
      italicAngle: -12,
      newText: 'Section 4',
      fontLoader: diskFontLoader,
    });

    expect(resolved.tier).toBe('tier2');
    expect(resolved.tierInfo.matchedFamily).toBe('Caladea');
    expect(resolved.tierInfo.matchedStyle).toBe('Italic');
    expect(resolved.tierInfo.label).toBe('Matched font: Caladea Italic');
  });

  it('rejects fonts lacking a Unicode cmap subtable (e.g. MacRoman platformID=1 encodingID=0)', async () => {
    const nonUnicodeBytes = await buildTrueTypeSubsetTtf({
      allowedChars: 'ABC 123',
      platformID: 1,
      encodingID: 0,
    });
    expect(hasValidUnicodeCmapSubtable(nonUnicodeBytes)).toBe(false);

    const resolved = await resolveFontForTextEdit({
      baseFontName: 'ZXCVBN+ArialMT',
      embeddedFontBytes: nonUnicodeBytes,
      fontFlags: 32,
      fontWeight: 400,
      italicAngle: 0,
      newText: 'ABC',
      fontLoader: diskFontLoader,
    });

    expect(resolved.tier).toBe('tier2');
    expect(resolved.tierInfo.matchedFamily).toBe('Arimo');
    expect(resolved.tierInfo.matchedStyle).toBe('Regular');
  });

  it('rejects restricted OS/2.fsType (0x0002 and 0x0004) and falls back to Tier-2', async () => {
    for (const restrictedFsType of [0x0002, 0x0004]) {
      const restrictedBytes = await buildTrueTypeSubsetTtf({
        allowedChars: 'Paid',
        fsType: restrictedFsType,
      });
      const resolved = await resolveFontForTextEdit({
        baseFontName: 'POIUYT+TimesNewRomanPS-BoldItalicMT',
        embeddedFontBytes: restrictedBytes,
        fontFlags: PDF_FONT_FLAG_SERIF | PDF_FONT_FLAG_ITALIC | PDF_FONT_FLAG_FORCE_BOLD,
        fontWeight: 700,
        italicAngle: -15,
        newText: 'Paid',
        fontLoader: diskFontLoader,
      });

      expect(resolved.tier).toBe('tier2');
      expect(resolved.tierInfo.matchedFamily).toBe('Tinos');
      expect(resolved.tierInfo.matchedStyle).toBe('BoldItalic');
      expect(resolved.tierInfo.label).toBe('Matched font: Tinos BoldItalic');
    }
  });

  it('matches unknown BaseFont names via PDF FontDescriptor flags (FixedPitch -> Cousine, Serif -> Tinos, else Arimo)', () => {
    expect(
      matchTier2Font({
        baseFontName: 'LMNOPQ+MysteryTerminal',
        fontFlags: PDF_FONT_FLAG_FIXED_PITCH,
        fontWeight: 400,
        italicAngle: 0,
      })
    ).toEqual({
      family: 'Cousine',
      style: 'Regular',
      fileName: 'Cousine-Regular.ttf',
      isBold: false,
      isItalic: false,
    });

    expect(
      matchTier2Font({
        baseFontName: 'LMNOPQ+CustomBook',
        fontFlags: PDF_FONT_FLAG_SERIF | PDF_FONT_FLAG_FORCE_BOLD,
        fontWeight: 700,
        italicAngle: 0,
      })
    ).toEqual({
      family: 'Tinos',
      style: 'Bold',
      fileName: 'Tinos-Bold.ttf',
      isBold: true,
      isItalic: false,
    });

    expect(
      matchTier2Font({
        baseFontName: 'LMNOPQ+BrandDisplay',
        fontFlags: 32,
        fontWeight: 400,
        italicAngle: 0,
      })
    ).toEqual({
      family: 'Arimo',
      style: 'Regular',
      fileName: 'Arimo-Regular.ttf',
      isBold: false,
      isItalic: false,
    });
  });

  it('supports Latin-1 (U+0020..U+00FF) in Tier-2 and rejects non-Latin (> U+00FF) with NON_LATIN_CHAR', async () => {
    const latin1 = await resolveFontForTextEdit({
      baseFontName: 'Courier-Bold',
      embeddedFontBytes: null,
      fontFlags: PDF_FONT_FLAG_FIXED_PITCH,
      fontWeight: 700,
      italicAngle: 0,
      newText: 'Café £120.00 ©',
      overrideFamily: 'Cousine',
      fontLoader: diskFontLoader,
    });
    expect(latin1.tier).toBe('tier2');
    expect(latin1.tierInfo.matchedFamily).toBe('Cousine');

    await expect(
      resolveFontForTextEdit({
        baseFontName: 'Arial',
        embeddedFontBytes: null,
        fontFlags: 32,
        fontWeight: 400,
        italicAngle: 0,
        newText: 'Hello 東京',
        fontLoader: diskFontLoader,
      })
    ).rejects.toMatchObject({
      code: 'NON_LATIN_CHAR',
    });
  });
});
