# Fresh-Eyes Review (`comprehension`)

**1. What the feature does and does not do**
- **Does**: Lets desktop/tablet browser users (`>= 768px`) locally open unencrypted PDFs (`<= 50 MB`) and edit existing text in place without whiteout boxes or ghost text—reusing embedded subset/Standard-14 fonts when all characters exist, or substituting metric-matched open fonts (`Arimo`/`Tinos`/`Cousine`/`Carlito`/`Caladea`) with a UI badge when new characters are typed (`02-spec.md:6-10`, `02-spec.md:25-28`).
- **Also does**: Adds new styled text; adds/moves/resizes/deletes existing and new PNG/JPEG images; draws shapes, ink, and highlights; fills, creates, and optionally flattens AcroForms; places drawn/typed/image signatures; reorders/rotates/inserts/deletes pages; supports undo/redo; and downloads `<name>-edited.pdf` with zero server uploads (`02-spec.md:29-34`).
- **Does not**: Reflow overflowing text across lines/pages, run OCR on scanned pages, apply cryptographic PKCS#7/X.509 signatures, sync/store files in the cloud, or shape CJK/RTL/vertical CIDFonts (`02-spec.md:12-17`).

**2. What the implementation plan builds**
- Scaffolds a greenfield Node v24 + React 19 + Vite + TypeScript SPA with a build script that stages `pdfium.wasm` and decompresses five Fontsource `.woff2` families into static `.ttf` files under `public/` (`02-spec.md:53-56`).
- Runs a Web Worker holding canonical `workingPdfBytes` + bounded undo/redo stacks (`20` steps / `128 MB`), combining `@embedpdf/pdfium` WASM, `opentype.js`, and `@cantoo/pdf-lib` (`02-spec.md:38-44`, `02-spec.md:57-71`).
- Builds the React canvas/overlay editor UI and verifies AC-1..AC-10 with Vitest unit/engine suites and Playwright E2E tests (`02-spec.md:72-76`).

**3. Ambiguities and contradictions on a cold read**
- **`Flatten forms` vs. direct `workingPdfBytes` download** (`02-spec.md:21`, `02-spec.md:32`, `02-spec.md:39`): Form flattening is an export-time option, contradicting "`Download` exports `workingPdfBytes` directly" unless flattening forks an export copy.
- **Split `FPDF_PAGEOBJ_TEXT` runs vs. "lines/spans"** (`02-spec.md:8`, `02-spec.md:26`, `02-spec.md:64`): Unclear when PDFs split a single visual word/line into multiple kerned `FPDF_PAGEOBJ_TEXT` runs.
- **Restyling/moving existing text** (`02-spec.md:26-27`, `02-spec.md:29`, `02-spec.md:73`): Unclear whether users can restyle/move existing or re-selected text via the font/color/size inspector or only edit its characters.
- **`OS/2.fsType` legality check** (`02-spec.md:26`, `02-spec.md:42`, `02-spec.md:60`): Rejecting only `0x0002` misses `0x0004` (Preview & Print) and bitmasking `(fsType & 0x000F)` semantics.
- **Post-placement editability & signature rasterization** (`02-spec.md:29-32`, `02-spec.md:67`): Signature rasterization DPI and whether drawn shapes/highlights/new form fields can later be selected/deleted are unstated (beyond Undo).
- **Inserted external PDFs & `128 MB` undo cap** (`02-spec.md:25`, `02-spec.md:33-34`): Unstated whether inserted external PDFs enforce `50 MB`/encryption checks, and `128 MB` fits only ~2 snapshots of a `50 MB` file rather than 20.
