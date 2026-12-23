declare module 'opentype.js' {
  export interface GlyphOptions {
    name: string;
    unicode?: number;
    unicodes?: number[];
    advanceWidth: number;
    path?: Path;
  }

  export class Path {
    constructor();
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    close(): void;
  }

  export class Glyph {
    name: string;
    unicode?: number;
    unicodes: number[];
    advanceWidth: number;
    path: Path;
    index: number;
    constructor(options: GlyphOptions);
  }

  export interface FontOptions {
    familyName: string;
    styleName: string;
    unitsPerEm: number;
    ascender: number;
    descender: number;
    glyphs: Glyph[];
    tables?: {
      os2?: {
        fsType?: number;
        usWeightClass?: number;
        fsSelection?: number;
      };
      [key: string]: unknown;
    };
  }

  export class Font {
    names: Record<string, unknown>;
    unitsPerEm: number;
    ascender: number;
    descender: number;
    supported: boolean;
    outlinesFormat?: string;
    tables: {
      os2?: {
        fsType?: number;
        usWeightClass?: number;
        fsSelection?: number;
      };
      cmap?: {
        version?: number;
        numTables?: number;
        format?: number;
        glyphIndexMap?: Record<number, number>;
      };
      [key: string]: unknown;
    };
    glyphs: {
      length: number;
      get(index: number): Glyph;
    };
    constructor(options: FontOptions);
    hasChar(ch: string): boolean;
    charToGlyphIndex(ch: string): number;
    toArrayBuffer(): ArrayBuffer;
  }

  export function parse(buffer: ArrayBuffer, opt?: { lowMemory?: boolean }): Font;
}
