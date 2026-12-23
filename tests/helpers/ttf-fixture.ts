import fs from 'node:fs/promises';
import path from 'node:path';
import * as opentypeModule from 'opentype.js';

// Plain Node (Playwright) exposes this CommonJS package only as a default export; Vitest does not.
const opentype =
  (opentypeModule as { default?: typeof opentypeModule }).default ?? opentypeModule;

let cachedArimoBytes: Uint8Array | null = null;

export async function loadBaseArimoTtf(): Promise<Uint8Array> {
  if (!cachedArimoBytes) {
    const p = path.resolve(process.cwd(), 'public', 'fonts', 'Arimo-Regular.ttf');
    cachedArimoBytes = new Uint8Array(await fs.readFile(p));
  }
  return cachedArimoBytes.slice();
}

interface SfntTableRecord {
  tag: string;
  checksum: number;
  data: Uint8Array;
}

function parseSfntTables(ttfBytes: Uint8Array): { sfntVersion: number; tables: SfntTableRecord[] } {
  const view = new DataView(ttfBytes.buffer, ttfBytes.byteOffset, ttfBytes.byteLength);
  const sfntVersion = view.getUint32(0, false);
  const numTables = view.getUint16(4, false);
  const tables: SfntTableRecord[] = [];
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(
      ttfBytes[rec],
      ttfBytes[rec + 1],
      ttfBytes[rec + 2],
      ttfBytes[rec + 3]
    );
    const checksum = view.getUint32(rec + 4, false);
    const offset = view.getUint32(rec + 8, false);
    const length = view.getUint32(rec + 12, false);
    tables.push({
      tag,
      checksum,
      data: ttfBytes.slice(offset, offset + length),
    });
  }
  return { sfntVersion, tables };
}

function assembleSfntTables(sfntVersion: number, tables: SfntTableRecord[]): Uint8Array {
  const numTables = tables.length;
  const entrySelector = Math.floor(Math.log2(numTables));
  const searchRange = (1 << entrySelector) * 16;
  const rangeShift = numTables * 16 - searchRange;

  const headerLen = 12 + numTables * 16;
  let totalLen = headerLen;
  for (const t of tables) {
    totalLen += (t.data.byteLength + 3) & ~3;
  }

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, sfntVersion, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, rangeShift, false);

  let dataOffset = headerLen;
  for (let i = 0; i < numTables; i++) {
    const t = tables[i];
    const rec = 12 + i * 16;
    for (let c = 0; c < 4; c++) {
      out[rec + c] = t.tag.charCodeAt(c);
    }
    view.setUint32(rec + 4, t.checksum, false);
    view.setUint32(rec + 8, dataOffset, false);
    view.setUint32(rec + 12, t.data.byteLength, false);
    out.set(t.data, dataOffset);
    dataOffset += (t.data.byteLength + 3) & ~3;
  }
  return out;
}

function buildFormat4CmapTable(
  mappings: ReadonlyArray<{ codePoint: number; glyphId: number }>,
  platformID = 3,
  encodingID = 1
): Uint8Array {
  const sorted = [...mappings]
    .filter((m) => m.codePoint >= 0 && m.codePoint < 0xffff && m.glyphId > 0)
    .sort((a, b) => a.codePoint - b.codePoint);

  const segCount = sorted.length + 1;
  const subtableLen = 16 + 8 * segCount;
  const totalLen = 12 + subtableLen;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);

  // cmap header
  view.setUint16(0, 0, false); // version
  view.setUint16(2, 1, false); // numTables
  view.setUint16(4, platformID, false);
  view.setUint16(6, encodingID, false);
  view.setUint32(8, 12, false); // subtable offset

  // Format 4 header
  const s = 12;
  const entrySelector = Math.floor(Math.log2(segCount));
  const searchRange = 2 * (1 << entrySelector);
  const segCountX2 = segCount * 2;
  const rangeShift = segCountX2 - searchRange;

  view.setUint16(s + 0, 4, false); // format
  view.setUint16(s + 2, subtableLen, false);
  view.setUint16(s + 4, 0, false); // language
  view.setUint16(s + 6, segCountX2, false);
  view.setUint16(s + 8, searchRange, false);
  view.setUint16(s + 10, entrySelector, false);
  view.setUint16(s + 12, rangeShift, false);

  const endCountPos = s + 14;
  const startCountPos = endCountPos + segCount * 2 + 2; // +2 for reservedPad
  const idDeltaPos = startCountPos + segCount * 2;
  const idRangeOffsetPos = idDeltaPos + segCount * 2;

  for (let i = 0; i < sorted.length; i++) {
    const { codePoint, glyphId } = sorted[i];
    const delta = (glyphId - codePoint) & 0xffff;
    view.setUint16(endCountPos + i * 2, codePoint, false);
    view.setUint16(startCountPos + i * 2, codePoint, false);
    view.setUint16(idDeltaPos + i * 2, delta, false);
    view.setUint16(idRangeOffsetPos + i * 2, 0, false);
  }

  // Terminator segment 0xFFFF
  const last = sorted.length;
  view.setUint16(endCountPos + last * 2, 0xffff, false);
  view.setUint16(startCountPos + last * 2, 0xffff, false);
  view.setUint16(idDeltaPos + last * 2, 1, false);
  view.setUint16(idRangeOffsetPos + last * 2, 0, false);

  return buf;
}

/**
 * Builds an authentic TrueType (`0x00010000`, `glyf`/`loca`) subset `.ttf`
 * whose `cmap` only maps the characters in `allowedChars`, with configurable
 * `OS/2.fsType` and `cmap` `(platformID, encodingID)`.
 */
export async function buildTrueTypeSubsetTtf(options: {
  allowedChars: string;
  fsType?: number;
  platformID?: number;
  encodingID?: number;
}): Promise<Uint8Array> {
  const baseBytes = await loadBaseArimoTtf();
  const parsed = opentype.parse(baseBytes.slice().buffer);

  const uniqueChars = Array.from(new Set(Array.from(options.allowedChars)));
  const mappings = uniqueChars.map((ch) => ({
    codePoint: ch.codePointAt(0)!,
    glyphId: parsed.charToGlyphIndex(ch),
  }));

  const { sfntVersion, tables } = parseSfntTables(baseBytes);
  const newCmap = buildFormat4CmapTable(
    mappings,
    options.platformID ?? 3,
    options.encodingID ?? 1
  );

  for (const table of tables) {
    if (table.tag === 'cmap') {
      table.data = newCmap;
    } else if (table.tag === 'OS/2' && options.fsType !== undefined) {
      const copy = table.data.slice();
      const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
      view.setUint16(8, options.fsType, false);
      table.data = copy;
    }
  }

  return assembleSfntTables(sfntVersion, tables);
}

/**
 * Builds an OpenType CFF (`OTTO` header) font using `opentype.Font`.
 */
export function buildOttoCffFont(chars: string): Uint8Array {
  const notdefPath = new opentype.Path();
  notdefPath.moveTo(0, 0);
  notdefPath.lineTo(500, 0);
  notdefPath.lineTo(250, 700);
  notdefPath.close();

  const glyphs: opentypeModule.Glyph[] = [
    new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: notdefPath }),
  ];

  for (const ch of Array.from(new Set(Array.from(chars)))) {
    const p = new opentype.Path();
    p.moveTo(10, 0);
    p.lineTo(480, 0);
    p.lineTo(240, 680);
    p.close();
    const cp = ch.codePointAt(0)!;
    glyphs.push(
      new opentype.Glyph({
        name: cp === 32 ? 'space' : `g${cp}`,
        unicode: cp,
        advanceWidth: 500,
        path: p,
      })
    );
  }

  const font = new opentype.Font({
    familyName: 'CffSample',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  });

  return new Uint8Array(font.toArrayBuffer());
}
