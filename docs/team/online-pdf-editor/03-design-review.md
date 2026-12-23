# 03 · Fresh-Eyes Design Review (Merged)

Raw per-lens reports are archived in `03-goldfish/{zoom-out,build-readiness,comprehension,design-critic}.md`.

## Must-Fix
1. **[build-readiness, zoom-out, comprehension]** (`02-spec.md:26-27, 40-42, 56-57, 60, 64, 66`) **Tier-1 font reuse & `opentype.js` safety**:
   - Real subsetted PDFs often lack a Unicode `cmap` (encoding sequential byte IDs `1..N`), omit `OS/2`, or embed Type1/CFF (`OTTO`) streams; `@cantoo/pdf-lib` `{ subset: true }` also strips `cmap`/`OS/2`.
   - *Resolution*: Slice WASM `Uint8Array` buffers and wrap `opentype.parse()` in `try/catch`; require a verified Unicode `cmap` subtable (`platformID === 0` or `platformID === 3` with `encodingID === 1 | 10`), reject `OTTO` CFF streams from `FPDF_FONT_TRUETYPE`, check `((os2?.fsType ?? 0) & 0x000F)` rejecting `0x0002` (Restricted) and `0x0004` (Preview & Print), and route non-Unicode/CFF subsets cleanly to Tier-2. Build Tier-1 unit test fixtures with `opentype.Font` embedded `{ subset: false }`.
2. **[build-readiness]** (`02-spec.md:61-64`) **PDFium bitmap initialization & `BGRA -> RGBA` swizzling**:
   - `FPDFBitmap_Create(w, h, 1)` creates an uninitialized `BGRA` buffer. Must call `FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xFFFFFFFF)` before `FPDF_RenderPageBitmap` and swizzle `BGRA -> RGBA` before drawing to `<canvas>` or running pixel assertions (`AC-4`).
3. **[build-readiness]** (`02-spec.md:44, 61-62`) **PDFium WASM memory lifecycle, text extraction & CTM transforms**:
   - Call `FPDFPageObj_Destroy` after `FPDFPage_RemoveObject`; load `FPDF_TEXTPAGE` via `FPDFText_LoadPage` for `FPDFTextObj_GetText`; transform moved/resized images via relative `FPDFPageObj_Transform` delta (`oldBounds -> newBounds`) rather than `FPDFPageObj_SetMatrix` (preventing upside-down flips when `d < 0`); compute effective font size `rawSize * hypot(a, b)` for scaled `Tm` matrices.
4. **[build-readiness]** (`02-spec.md:17, 52-53`) **`@fontsource/*` v5 subset `.woff2` filenames vs. Latin character scope**:
   - `@fontsource/*` v5 ships split `-latin-` and `-latin-ext-` `.woff2` files rather than combined files. Target `-latin-{400,700}-{normal,italic}.woff2` explicitly in `scripts/prepare-assets.mjs` (and scope Tier-2 guaranteed fallback in `Non-goals`/`AC-3` to basic Latin Unicode `U+0020..U+00FF`, or bundle unsplit SIL OFL `.ttf`s).
5. **[zoom-out, build-readiness]** (`02-spec.md:10, 34-36, 50, 66-68, 70`) **In-place `PDFDocument` page mutations instead of `copyPages` rebuild**:
   - Rebuilding a new `PDFDocument` via `copyPages` strips outlines, metadata, `/AcroForm /DR` & `/DA`, and breaks `/Parent -> /Kids` field hierarchies while rewriting unedited objects. Mutate the existing `PDFDocument` in place (`page.setRotation`, `removePage`, `insertPage`, reordering `/Pages` `/Kids` directly and pruning deleted page widget refs), reserving `copyPages` strictly for `insertExternalPdfPages`. Also note Y-down conversion for `drawSvgPath`.
6. **[build-readiness, comprehension]** (`02-spec.md:21, 31-32, 38-39, 66-67, 70-72`) **Non-destructive export-time `Flatten forms`, `PDFDropdown`, & signature rasterization**:
   - Resolve the `Flatten forms` vs. `workingPdfBytes` contradiction by adding an `EXPORT_PDF { flattenForms: boolean }` worker RPC (forking a flattened export copy only when checked, leaving `workingPdfBytes` editable). Include `PDFDropdown` (`options`, `selected`) and `PDFRadioGroup` in form inspection/update schemas, and specify rasterizing drawn/typed signatures to high-DPI (`2x`/`300 DPI`) PNG inserted via `addImageObject` so `AC-8` move/resize works uniformly.
7. **[design-critic, zoom-out, comprehension]** (`02-spec.md:8, 14-15, 25-29, 33-39, 64-65, 69, 73`) **Undo memory budget, kerning-split runs, Z-order/Form XObjects, and edge-case ACs**:
   - Clarify `AC-10` FIFO snapshot eviction within `128 MB` (`20` undo steps for PDFs `<= 5 MB`, `>= 1` step up to `50 MB`), commit edits only on `blur`/`pointerup`, and register a dirty-state `beforeunload` warning.
   - Group collinear adjacent same-style `FPDF_PAGEOBJ_TEXT` runs on inspect/replace; clarify whether users can also override color/size/font or move text runs; scope nested `FPDF_PAGEOBJ_FORM` XObjects and Z-order behavior honestly in `AC-2`/`AC-4`/`Non-goals`.
   - Move the `0`-text-object scanned-page banner into `AC-1`; define empty text `""` as deletion and `Escape` as cancel in `AC-2`; enforce `<= 50 MB` combined size and unencrypted/valid checks on `insertExternalPdfPages` in `AC-9`.

## Should-Fix
8. **[zoom-out]** (`02-spec.md:30, 49, 56, 69`) **Implement `addTextObject` in `pdfium-ops.ts` and drop `@cantoo/fontkit`**:
   - Writing new text via `FPDFPageObj_CreateTextObj` + `FPDFText_LoadFont` avoids `@cantoo/fontkit` subsetting (which strips `cmap`) so re-selected added text stays cleanly re-editable in place (`AC-5`) and removes an extra dependency.
9. **[build-readiness]** (`02-spec.md:51-53, 60, 70-76`) **FIFO worker queue, dual Node/Worker loader injection, Vite SPA entry points, & Edge Playwright config**:
   - Serialize Web Worker `onmessage` calls via a FIFO promise queue; inject `wasmBinary`/`fontLoader` in `pdfium-ops.ts` (`fs.readFile` in Vitest vs. `fetch` in Worker) using `pdfium.pdfium` Emscripten heap (`HEAPU8`, `_malloc`, `_free`); list `index.html`, `src/main.tsx`, and `worker: { format: 'es' }`; configure `playwright.config.ts` to use installed Microsoft Edge (`channel: 'msedge'`) with Chromium fallback.
10. **[design-critic, comprehension]** (`02-spec.md:7, 27-28, 31-35, 41, 44-49, 67`) **Keyboard/OS parity, unknown-font descriptor fallback, highlight `BlendMode.Multiply`, & untrusted-PDF safety**:
    - Support `Ctrl+Z`/`Ctrl+Y` and `Meta+Z`/`Meta+Shift+Z`, `Delete`/`Backspace` for selected objects, and `Tab` across form overlays; fallback unknown `BaseFont`s by PDF font descriptor flags (`Serif -> Tinos`, `FixedPitch -> Cousine`, else `Arimo`); require `BlendMode.Multiply` in `AC-7` keeping dark glyph pixels legible; exclude XFA forms with a warning banner and never execute embedded PDF JS/URI actions; clarify that drawn vector shapes/highlights undo via `Undo` (or object selection) in v1.

## Ideas
11. **[zoom-out]** (`02-spec.md:8, 33, 69, 74`) **Defer blank AcroForm schema authoring (`createFormField`) to v2**:
    - Keep existing AcroForm filling (`Text`, `CheckBox`, `Dropdown`, `RadioGroup`), flattening, and visual text/signature placement in v1, avoiding unrequested form-builder complexity.
12. **[design-critic]** (`02-spec.md:26, 41, 55`) **Lazy font loading assertion**:
    - Assert `0` `/fonts/*.ttf` network requests on initial upload until a Tier-2 edit or `Add Text` triggers on-demand font fetch.
