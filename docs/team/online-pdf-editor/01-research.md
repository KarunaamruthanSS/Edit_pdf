# 01 · Research: Online PDF Editor

> *Note: No Perplexity MCP tool is connected in this environment; live research was conducted via built-in web search (Dec 2026).*

## Summary
- **Core user pain**: PDFs store absolute glyph coordinates and **subsetted fonts** (only characters originally used in the file), not reflowable paragraphs—so editing one word in typical web editors triggers missing-glyph fallback, jarring font shifts, or whiteout boxes over backgrounds [1, 2].
- **Market gap**: **Adobe Acrobat Online** ($14.99–$24.99/mo) and **Smallpdf** ($9–$12/mo) paywall inline existing-text editing; **Sejda** ($5/wk or ~$7.50/mo) limits free use to 3 tasks/day and approximates missing proprietary web fonts; **Stirling-PDF** requires self-hosting; **PDFgear** is free but lags on heavy browser files [3, 4, 5, 6, 7].
- **How lossless font & style editing works**: Top editors avoid whiteout boxes by performing **page-object surgery** (removing the original text object so backgrounds stay intact) paired with a **two-tier font pipeline**: (1) reuse extracted embedded font bytes when edited characters exist in the subset, and (2) substitute metric-compatible open fonts (Arimo, Tinos, Cousine, Carlito, Caladea, Google Fonts) matching exact size, weight, italic, color, kerning, and baseline matrix when new glyphs are typed [8, 9, 10].
- **Recommended architecture (Node.js v24 + Browser WASM)**: **Option A — Client-side Web Worker Hybrid (`@embedpdf/pdfium` + `@cantoo/pdf-lib` + `@cantoo/fontkit` + `opentype.js`)** backed by a lightweight Node.js `v24.20.0` server streaming open `.ttf` fonts on demand. All components use permissive licenses (MIT / Apache-2.0 / BSD-3-Clause / SIL OFL-1.1), avoiding `mupdf`'s viral AGPL-3.0 [9, 10, 11, 14].
- **Key product boundary**: Span/line-level in-place text editing, existing image move/resize/delete, annotations, forms/signatures, and page ops are high-confidence buildable in v1; multi-paragraph automatic page reflow and scanned-bitmap OCR should be explicitly scoped out of v1 [1, 3, 8].

## Users and Their Problem
- **Who & how often**: Freelancers, SMB teams, HR/legal/ops staff, and individuals making urgent edits (updating dates, prices, typos, or clauses in invoices, resumes, contracts, and forms; signing; reorganizing pages) weekly or monthly without installing desktop software [3, 4, 6].
- **What they do today**: Upload private files to freemium web apps (hitting paywalls at download, daily task caps, or watermarks), round-trip PDF→Word→PDF (breaking multi-column grids and vectors), or draw white boxes with mismatched Arial text on top [1, 3, 4].
- **Why editing existing PDF text breaks fonts and styles (Technical Root Causes)**:
  1. **Subsetted embedded fonts & missing glyphs**: Exporters (Word, InDesign, Chrome) embed only used glyphs (e.g., `ABCDEF+Calibri-Bold` with 28 glyphs) to minimize size and respect font licenses. Typing any un-embedded character lacks a glyph outline, triggering abrupt fallback substitution [1, 2].
  2. **Custom glyph encodings & subset tags**: PDFs map character codes via custom `Encoding` / `ToUnicode` CMaps and 6-letter prefixes; naive editors fail to map `XYZABC+ArialMT` or CIDs back to standard Unicode font metrics [1, 8].
  3. **Positioning matrices without DOM reflow**: Text exists inside `BT…ET` streams as affine transform matrices (`[a b c d e f] Tm`), character/word spacing (`Tc`/`Tw`), and `TJ` kerning arrays. Mismatched glyph advance widths cause overlapping or gapped text [2, 13].
  4. **Whiteout damage**: Overlaying white rectangles ruins colored/textured backgrounds and leaves original text selectable/searchable ("ghost text") underneath [11, 13].

## Competitors and Alternatives

| Product | What They Do | Price / Model | Where They Are Weak |
| :--- | :--- | :--- | :--- |
| **Sejda Web** [3] | In-browser existing-text edit, forms, sign, images, page ops | Free (3 tasks/day, ≤50 MB / 200 pp); $5/7-day pass; ~$7.50–$8.50/mo | Web editor approximates un-embedded proprietary fonts (kerning/line-wrap shifts on longer edits); requires cloud upload. |
| **Adobe Acrobat Online** [5] | Viewing, comments, fill/sign; paid inline text & image edit | Free basic markup; Standard $14.99/mo, Pro $19.99–$24.99/mo | Existing-text editing locked behind costly subscription with annual cancellation fees; complex layout edits push desktop app. |
| **Smallpdf** [4] | Cloud PDF suite (convert, sign, annotate, Pro text edit) | Free (strict daily cap, overlay markup only); Pro ~$9–$12/mo | Direct modification of existing text requires paid Pro subscription; cloud upload required. |
| **PDFgear** [6] | Free web & desktop PDF editor, inline text edit, OCR, AI chat | 100% Free (no watermark or signup) | Web version lags on large/complex PDFs; deepest font-matched editing relies on native OS desktop app (*low confidence: single-source review*). |
| **Stirling-PDF** [7] | Open-source self-hosted PDF suite (60+ tools, grouped text edit) | Free self-hosted OSS (Docker/Java); paid enterprise plans | Requires technical Docker/server setup; complex embedded-font regeneration can shift text alignment. |

## Technical Architecture Options (Node.js v24 + Browser / WASM)

*Environment constraint*: Python is unavailable on this machine; Node.js `v24.20.0` is active (`PROJECT-MAP.md`).

### How Top Web Editors Preserve Fonts, Styles & Backgrounds
1. **Extract Style & Font Stream**: Query each text object's matrix `[a,b,c,d,e,f]` (exact font size, baseline `(x,y)`, rotation/shear), fill/stroke RGB/CMYK color, char spacing, and font descriptor (`BaseFont`, weight/`StemV`, `ItalicAngle`, raw embedded `.ttf`/`.otf`/CFF stream via `FPDFFont_GetFontData`) [8, 9].
2. **Tier-1 Embedded Subset Reuse**: Parse extracted font bytes with `opentype.js`. If every character in the edited run maps to a present non-`.notdef` glyph in the subset, keep/write with the embedded font so glyph shapes remain 100% identical [8, 12].
3. **Tier-2 Metric-Compatible Font Matching**: If the user types a character missing from the subset, strip `ABCDEF+` and match family + weight + italic to SIL OFL-1.1 metric-compatible fonts (**Arimo**/Liberation Sans ↔ Arial/Helvetica, **Tinos**/Liberation Serif ↔ Times, **Cousine**/Liberation Mono ↔ Courier, **Carlito** ↔ Calibri, **Caladea** ↔ Cambria) or an on-demand Google Fonts `.ttf` via `@cantoo/fontkit` / `FPDFText_LoadFont`, preserving advance widths, baseline, size, weight, italic, and color [8, 10, 11].
4. **Object-Level Removal (Background Safe)**: Delete the old text object via `FPDFPage_RemoveObject` and insert the updated text object via `FPDFPageObj_CreateTextObj` + `FPDFPage_GenerateContent`—leaving underlying vector/image backgrounds untouched and leaving zero ghost text [8, 9].

### Architecture Comparison

| Option | Core npm Packages (Dec 2026) | License | Pros | Cons | Effort / Risk |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **A. PDFium WASM + PDF-Lib Hybrid (Web Worker + Node v24 Font Host)** *(Recommended)* | `@embedpdf/pdfium` (`2.15.1`), `@cantoo/pdf-lib` (`2.11.1`, active `pdf-lib` fork), `@cantoo/fontkit`, `opentype.js` (`2.0.2`) [9, 11, 12] | **MIT / Apache-2.0 / BSD-3-Clause** (100% Permissive) | C-level object surgery for existing text & existing images (`FPDFPage_RemoveObject`, `FPDFPageObj_SetMatrix`, `FPDFFont_GetFontData`, `FPDFText_LoadFont`) + `@cantoo/pdf-lib` for clean AcroForms, vector shapes, signatures, and page reorder/rotate/delete; local-first privacy. | ~5–8 MB WASM download; requires careful WASM handle cleanup in Web Worker and PDF↔DOM coordinate sync. | **Med-High Effort / Low-Med Risk** |
| **B. Pure JS Cover-and-Rewrite** | `pdfjs-dist` (`6.5.438`), `@cantoo/pdf-lib` (`2.11.1`) or `pdf-lib` + `@pdf-lib/fontkit`, `opentype.js` (`2.0.2`) [11, 12] | **Apache-2.0 / MIT** (Permissive) | Pure JS/TS (no WASM C pointers); mature `pdfjs-dist` viewer/text layer. | `pdf-lib` cannot safely remove individual `Tj`/`TJ` runs or move existing inline images inside compressed streams; whiteout boxes break backgrounds & leave ghost selectable text [11, 13]. | **Medium Effort / High Fidelity Risk** |
| **C. MuPDF WASM All-in-One** | `mupdf` (`1.28.6` official Artifex WASM) [13, 14] | **AGPL-3.0-or-later** (or paid Artifex commercial) | Single engine with structured text, annotations, AcroForms, `insertText`, `insertImage`, and `applyRedaction` stream removal [13, 14]. | **AGPL-3.0 viral network copyleft** forces entire web app to be open-sourced under AGPL unless commercial license is purchased. | **Medium Effort / High Legal Risk** |
| **D. Node.js v24 Server-Side PDF Engine + Thin Browser UI** | Node v24 server running `@embedpdf/pdfium` + `@cantoo/pdf-lib` [9, 11] | **MIT / Apache-2.0** | Keeps WASM memory and 15–30 MB font library off low-end mobile browsers. | Uploading sensitive user PDFs creates privacy/GDPR exposure, server RAM contention, and edit round-trip latency. | **Med-High Effort / Medium Ops Risk** |

**Recommendation**: **Option A**. Execute `@embedpdf/pdfium` + `@cantoo/pdf-lib` + `@cantoo/fontkit` + `opentype.js` inside a browser **Web Worker** so all 6 capabilities—(1) in-place existing text object replacement, (2) new text, (3) existing & new image add/move/resize/delete, (4) vector shapes/highlights/annotations, (5) AcroForms & drawn/typed/image signatures, and (6) page reorder/rotate/delete/insert—run locally with zero privacy risk, while a lightweight **Node.js v24** app serves the frontend and streams SIL OFL-1.1 metric-compatible / open `.ttf` fonts on demand.

## Risks and Unknowns
- **Legal / Font Licensing**: Do not use `mupdf` unless AGPL-3.0 open-sourcing is acceptable [14]. Check embedded font `OS/2` `fsType` restricted-embedding bits before re-embedding extracted font data; distribute only SIL OFL-1.1 / Apache-2.0 fallback fonts [10].
- **Security**: Untrusted PDFs can trigger parser memory exploits or embedded PDF JS/URI payloads. Sandbox PDFium WASM in a Web Worker, disable PDF JavaScript action execution, and process files client-side without server persistence.
- **Performance**: Rendering 100+ pages at high DPI can exhaust browser WASM memory. Virtualize the page list, render visible viewports lazily, and explicitly release handles (`FPDFPage_Close`, `FPDFPageObj_Destroy`, `FPDFFont_Close`) [8, 9].
- **Data & Fidelity Unknowns**: (1) Scanned PDFs are flat bitmaps without text objects (require OCR, e.g., `tesseract.js`, if scoped in later); (2) editing text to be much wider than its original line does not auto-reflow surrounding paragraphs in PDF coordinates; (3) subsetted CJK/RTL vertical CIDFonts have complex glyph shaping that may require user-selectable fallback fonts.

## Sources
1. Amyuni / Smallpdf — *Why Editing PDF Text Changes Fonts: Font Subsetting, Missing Glyphs & Encodings* (https://www.amyuni.com/forum/viewtopic.php?t=3410; cross-checked: https://smallpdf.com/blog/edit-pdf-text), verified Dec 2026.
2. Adobe Acrobat Docs — *Edit text in PDFs & font substitution fallback behavior* (https://helpx.adobe.com/acrobat/using/edit-text-pdfs.html), verified Dec 2026.
3. Sejda — *Sejda Web & Desktop PDF Editor Features, Font Limits & Pricing* (https://www.sejda.com/pdf-editor & https://www.sejda.com/pricing), verified Dec 2026.
4. Smallpdf — *Smallpdf Pricing & Pro Inline Text Editing Gate* (https://smallpdf.com/pricing), verified Dec 2026.
5. Adobe — *Adobe Acrobat Online & Subscription Pricing / Cancellation Terms* (https://www.adobe.com/acrobat/pricing.html), verified Dec 2026.
6. PDFgear — *PDFgear Free Online & Desktop PDF Editor* (https://www.pdfgear.com/edit-pdf/), verified Dec 2026 (*browser large-file lag claim: low confidence, single-source review summary*).
7. Stirling-PDF — *Open-Source Self-Hosted PDF Toolkit & Text Editor* (https://www.stirling.com/ & https://github.com/Stirling-Tools/Stirling-PDF), verified Dec 2026.
8. Google PDFium — *`fpdf_edit.h` Public C API (`FPDFFont_GetFontData`, `FPDFFont_GetBaseFontName`, `FPDFPageObj_CreateTextObj`, `FPDFPage_RemoveObject`, `FPDFText_LoadFont`)* (https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_edit.h), verified Dec 2026.
9. EmbedPDF — *`@embedpdf/pdfium` v2.15.1 WASM Package (MIT / Apache-2.0)* (https://www.npmjs.com/package/@embedpdf/pdfium & https://github.com/embedpdf/embedpdf-viewer), verified Dec 2026.
10. ArchWiki / SIL — *Metric-Compatible Fonts (Arimo, Tinos, Cousine, Carlito, Caladea, Liberation) & SIL OFL 1.1* (https://wiki.archlinux.org/title/Metric-compatible_fonts & https://openfontlicense.org/), verified Dec 2026.
11. Cantoo — *`@cantoo/pdf-lib` v2.11.1 & `@cantoo/fontkit` Active MIT Fork* (https://www.npmjs.com/package/@cantoo/pdf-lib & https://github.com/cantoo-scribe/pdf-lib), verified Dec 2026.
12. Mozilla & OpenType.js — *`pdfjs-dist` v6.5.438 (Apache-2.0) & `opentype.js` v2.0.2 (MIT)* (https://www.npmjs.com/package/pdfjs-dist & https://www.npmjs.com/package/opentype.js), verified Dec 2026.
13. Artifex — *MuPDF.js Documentation: Content Stream Redactions (`applyRedactions`) & Text/Annotation APIs* (https://mupdfjs.readthedocs.io/en/latest/), verified Dec 2026.
14. Artifex — *`mupdf` v1.28.6 npm WASM Package & AGPL-3.0-or-later Licensing* (https://www.npmjs.com/package/mupdf & https://github.com/ArtifexSoftware/mupdf.js), verified Dec 2026.

STATUS: done
OUTPUT: c:\Users\Karuna\Documents\Projects\demo\docs\team\online-pdf-editor\01-research.md
NEXT: Scope 02-prd.md around Option A (client-side PDFium WASM + @cantoo/pdf-lib + two-tier font preservation), covering all 6 editing capabilities while explicitly scoping existing-text editing to span/line-level object replacement (with subtle badge when metric-compatible font fallback triggers) rather than full multi-paragraph page reflow or scanned-image OCR.
