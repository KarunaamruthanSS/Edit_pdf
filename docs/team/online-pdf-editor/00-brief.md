# 00 · Brief: Online PDF Editor

- **Slug**: `online-pdf-editor`
- **Mode**: `full` (greenfield product with high technical risk around lossless PDF text/font/style editing and export)
- **Git Baseline**: None (workspace is not yet a git repository; empty greenfield project aside from `.agents/`).

## User Request
> Create a online pdf editor. User can editor everything online and user can download it without any font and style changes.

## Key Requirements & Questions for the Pipeline
1. **Comprehensive Online Editing ("edit everything online")**:
   - Edit existing PDF text in place, add new text, edit/add/move/delete images, shapes/annotations, signatures/forms, and page operations (reorder, rotate, delete, insert pages).
2. **Zero Font & Style Degradation on Download ("without any font and style changes")**:
   - Existing PDFs often embed **subsetted fonts** (missing glyphs for characters not originally in the document) with custom encodings/ToUnicode maps, exact positioning matrices, colors, kerning, and vector graphics.
   - Must identify a realistic, proven technical architecture (e.g., MuPDF WASM / PDFium WASM / pdf-lib + PDF.js + font extraction/matching/fallback embedding / server-side Python PyMuPDF `fitz` + font tools) that preserves visual fidelity, styles, and fonts accurately when saving and downloading.

