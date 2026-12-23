import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import wawoff2 from 'wawoff2';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const fontsOutDir = path.join(publicDir, 'fonts');

const FAMILIES = [
  { id: 'arimo', family: 'Arimo' },
  { id: 'tinos', family: 'Tinos' },
  { id: 'cousine', family: 'Cousine' },
  { id: 'carlito', family: 'Carlito' },
  { id: 'caladea', family: 'Caladea' },
];

const VARIANTS = [
  { weight: '400', style: 'normal', suffix: 'Regular' },
  { weight: '700', style: 'normal', suffix: 'Bold' },
  { weight: '400', style: 'italic', suffix: 'Italic' },
  { weight: '700', style: 'italic', suffix: 'BoldItalic' },
];

async function findPdfiumWasm() {
  const candidates = [
    path.join(rootDir, 'node_modules', '@embedpdf', 'pdfium', 'dist', 'pdfium.wasm'),
    path.join(rootDir, 'node_modules', '@embedpdf', 'pdfium', 'pdfium.wasm'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error('Could not locate pdfium.wasm in node_modules/@embedpdf/pdfium');
}

async function main() {
  await fs.mkdir(fontsOutDir, { recursive: true });

  const wasmSrc = await findPdfiumWasm();
  const wasmDest = path.join(publicDir, 'pdfium.wasm');
  await fs.copyFile(wasmSrc, wasmDest);

  for (const { id, family } of FAMILIES) {
    const filesDir = path.join(rootDir, 'node_modules', '@fontsource', id, 'files');
    for (const { weight, style, suffix } of VARIANTS) {
      const woff2Path = path.join(filesDir, `${id}-latin-${weight}-${style}.woff2`);
      const ttfDest = path.join(fontsOutDir, `${family}-${suffix}.ttf`);
      const woff2Buf = await fs.readFile(woff2Path);
      const ttfBytes = await wawoff2.decompress(woff2Buf);
      await fs.writeFile(ttfDest, Buffer.from(ttfBytes));
    }
  }

  console.log('Prepared public/pdfium.wasm and 20 SIL OFL-1.1 .ttf font variants in public/fonts/');
}

main().catch((err) => {
  console.error('prepare-assets failed:', err);
  process.exit(1);
});
