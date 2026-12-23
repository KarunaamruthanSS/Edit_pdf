import type { FallbackFontFamily, FallbackFontStyle } from '../shared/types';

const loadedBrowserFonts = new Map<string, Promise<void>>();

export function getFontVariantStyle(bold: boolean, italic: boolean): FallbackFontStyle {
  if (bold && italic) return 'BoldItalic';
  if (bold) return 'Bold';
  if (italic) return 'Italic';
  return 'Regular';
}

export function ensureBrowserFontLoaded(
  family: FallbackFontFamily,
  bold: boolean,
  italic: boolean
): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }
  const variant = getFontVariantStyle(bold, italic);
  const key = `${family}-${variant}`;
  let pending = loadedBrowserFonts.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const face = new FontFace(family, `url(/fonts/${key}.ttf)`, {
          weight: bold ? '700' : '400',
          style: italic ? 'italic' : 'normal',
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
      } catch {
        // Fallback gracefully to system font metrics in DOM preview if FontFace unsupported
      }
    })();
    loadedBrowserFonts.set(key, pending);
  }
  return pending;
}
