# Lossless Online PDF Editor

Edit PDFs in the browser while keeping their original fonts and styling. Files are processed entirely on your device and are never uploaded: there is no server component.

## Features

- **Text:** edit existing text in place, or add new text
- **Images:** insert, move, resize and delete PNG and JPEG images
- **Drawing:** rectangles, ellipses, lines, freehand ink and highlights
- **Forms:** fill in text fields, checkboxes, dropdowns and radio buttons, and optionally flatten them on export
- **Signatures:** draw, type or upload one
- **Pages:** reorder, rotate, delete, insert blank pages, or merge in another PDF
- **Undo and redo:** up to 20 steps

## Getting started

You need [Node.js](https://nodejs.org/) 22.12 or newer.

```sh
npm install
npm run dev
```

Open the URL that Vite prints (usually <http://localhost:5173>) and choose a PDF.

`npm install` also runs `scripts/prepare-assets.mjs`, which generates `public/pdfium.wasm` and `public/fonts/`. If those are missing, run `node scripts/prepare-assets.mjs`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Type-check only |
| `npm test` | Run the unit and engine tests (Vitest) |
| `npm run test:e2e` | Run the browser tests (Playwright; needs Microsoft Edge) |

## How it works

The React UI sends each edit to a Web Worker, which holds the document and applies edits one at a time.

| Path | Contents |
| --- | --- |
| `src/ui/` | React components |
| `src/worker/` | The worker and its typed client |
| `src/engine/` | PDF operations, font matching, undo history and input checks |
| `src/shared/` | Shared types and coordinate conversion |
| `tests/` | `unit/`, `engine/` and `e2e/` tests |
| `docs/team/` | Research, spec and design notes |

Two libraries do the PDF work: [PDFium](https://www.npmjs.com/package/@embedpdf/pdfium) (WebAssembly) renders pages and edits text and existing images, and [pdf-lib](https://www.npmjs.com/package/@cantoo/pdf-lib) handles shapes, new images, forms and page operations.

When you edit text, the original font is reused if it contains every character you typed. Otherwise the closest match from Arimo, Tinos, Cousine, Carlito or Caladea is embedded, and the toolbar shows which font was used.

## Limits

- PDFs up to 50 MB; images up to 25 MB and 64 megapixels
- Password-protected PDFs can't be opened
- Fallback fonts cover Latin characters only (U+0020–U+00FF)
- Text in scanned pages can't be edited, because there is no OCR
- Dynamic XFA forms can't be filled in
- Best on screens at least 768 px wide

## Deployment

Run `npm run build` and serve `dist/` from the root of a domain with any static host. Assets are loaded from absolute paths, so hosting in a subfolder won't work without changes.

Configure the host to send the headers defined in [`security-headers.ts`](security-headers.ts). `npm run preview` already does. The build also adds the Content-Security-Policy to `index.html`, but that alone doesn't cover the Web Worker or prevent the page being framed by other sites.

## Security

PDFs and images are treated as untrusted input:

- File sizes, image dimensions and rendered page sizes are capped, so a crafted file can't exhaust memory through them.
- Images are identified by their content, not their file name or declared type.
- The Content-Security-Policy blocks inline scripts and connections to other origins.

Editing doesn't sanitise a document. Scripts, links and attachments already in a PDF may still be there after export.

## Font licences

The bundled fallback fonts are licensed under the SIL Open Font License 1.1. The licence texts are in `node_modules/@fontsource/*/LICENSE` after installation.
