# UX Design & Handoff — Lossless Online PDF Editor

Clean, utility-first workspace modeled on modern document tools: light neutral canvas backdrop, crisp elevated white document sheet, zero decorative clutter, and 100% local-first execution (`0` server uploads, `0` `/fonts/*.ttf` requests on initial PDF load).

## 1. User Flows
1. **Open & Validate (`AC-1`)**: Landing view presents a centered dropzone (`Choose PDF` or drag-and-drop). Worker validates `%PDF-` header, size `<= 50 MB`, and encryption.
   - *Happy*: Editor shell mounts; page 1 renders `< 2000 ms` with `Select` tool active; `0` `.ttf` network fetches occur. If page has 0 text objects or document has XFA, show non-blocking `NoticeBanner` (`role="status"`).
   - *Unhappy*: Invalid, empty, corrupt, `> 50 MB`, or encrypted (`FPDF_ERR_PASSWORD`) files keep current state and show dismissible `ErrorBanner` (`role="alert"`).
2. **In-Place & New Text (`AC-2..AC-5`)**: With `Select`, hovering a grouped `InspectedTextLine` shows a dashed outline; clicking opens `InlineTextEditor` aligned over `pdfToViewportRect(line.bounds)` with transparent background (no whiteout box) and shows the Font Tier Pill + style controls in the Context Inspector Bar. `Add Text` (`tool-add-text`) places a new `InlineTextEditor` on page click (`Arimo`, `14 pt`, `#111827`). `Enter` or `blur` commits (`""` deletes existing run); `Escape` cancels unchanged. Characters `> U+00FF` on Tier-2/new text show a non-blocking warning and revert/reject unsupported glyphs.
3. **Images, Shapes & Highlights (`AC-6, AC-7`)**: `Add Image` (`PNG/JPEG`) inserts centered (max `50%` page width) and selects it. Clicking any existing/added `FPDF_PAGEOBJ_IMAGE` mounts `ObjectHandles` for drag-move, 4-corner proportional/free delta resize (`pointerup` commit), or `Delete`/`Backspace` removal. Shape tools (`Rect`, `Ellipse`, `Line`, `Ink`, `Highlight`) preview live in `ShapeCanvas` (`Highlight` uses `mix-blend-mode: multiply`, `opacity: 0.35`, `#FACC15`) and commit static PDF vectors on `pointerup`.
4. **AcroForms & Signatures (`AC-8`)**: `FormOverlay` renders `Tab`-ordered HTML inputs over existing `text | checkbox | dropdown | radio` widgets, committing on `change`/`blur`. Clicking `Signature` opens `SignatureModal` (`Draw` `2x`/300-DPI canvas, `Type`, `Upload`); `Place Signature` inserts a `2x` transparent PNG image selected with `ObjectHandles`.
5. **Pages, Undo & Export (`AC-9, AC-10`)**: `PageSidebar` supports page select, reorder (drag or `Move Up`/`Move Down`), rotate (`-90°`/`+90°`), `+ Blank Page`, `+ Merge PDF` (validated `<= 50 MB` combined, unencrypted), and `Delete Page` (disabled at `pageCount === 1`). Committed mutations enable `Undo`/`Redo` and `beforeunload`. `Download PDF` exports `<basename>-edited.pdf` locally, honoring `Flatten forms` without mutating session `workingPdfBytes`.

## 2. Screens, Layout & States
- **Viewport Notice (`< 768px`)**: Non-blocking top strip (`role="status"`): recommends `>= 768px` while keeping controls usable via horizontal scroll.
- **Screen A — Empty / Upload (`App.tsx`)**: Full-height centered card (`max-width: 520px`) on `--bg-canvas`, dashed `--border-strong` border (turns `--accent` + `--accent-soft` fill on `dragover`), PDF icon, title, privacy subtitle, primary `Choose PDF` button, hidden `<input type="file" accept=".pdf,application/pdf">`, and top `ErrorBanner` slot.
- **Screen B — Active Editor Shell (`100vh` CSS Grid: `header 92px` / `sidebar 216px` + `viewport 1fr`)**:
  - **Row 1 — Primary `Toolbar.tsx` (`48px`)**: Left: File name + dirty dot (`•`), `Open PDF`; Undo, Redo | Center tool group (`role="toolbar"`): `Select`, `Add Text`, `Add Image`, `Rectangle`, `Ellipse`, `Line`, `Ink`, `Highlight`, `Signature` | Right: Zoom `-` / `%` / `+`, `Flatten forms` checkbox, primary `Download PDF` button.
  - **Row 2 — Context Inspector Bar (`44px`, inside `Toolbar.tsx`)**: Adapts to active tool/selection:
    - *Idle (`Select`, nothing selected)*: Muted hint + active page dimensions.
    - *Existing / New Text*: Font Tier Pill (`Original embedded font` or `Matched font: <Family> <Style>`), Font select (`Keep original` [existing only], `Arimo`, `Tinos`, `Cousine`, `Carlito`, `Caladea`), Size (`8–72` pt), `B`, `I`, Color (`#hex`), `Delete`.
    - *Image / Signature selected*: Bounds readout (`W × H pt`) + `Delete`.
    - *Shape / Ink / Highlight*: Stroke color, Fill color + `No fill` checkbox (Rect/Ellipse), Width (`1–12` pt; Highlight defaults `12 pt`, `#FACC15`).
  - **Left Rail — `PageSidebar.tsx` (`216px`, vertical scroll)**: Sticky header (`Pages (N)`, `+ Blank`, `+ PDF`) + numbered thumbnail cards (`1..N`, `132px` preview canvas/img, active `--accent` ring) with hover/focus action bar: `↑`, `↓`, `↺`, `↻`, `🗑`.
  - **Center — `PageViewport.tsx` (`1fr`, `--bg-canvas`, centered scroll)**: Non-blocking notice bar at top of viewport (`Scanned` / `XFA`), followed by elevated white page container (`box-shadow: var(--shadow-sheet)`) stacking in Z-order:
    1. `<canvas>` (`z-index: 1`): swizzled RGBA bitmap from PDFium.
    2. `FormOverlay.tsx` (`z-index: 2`): AcroForm widgets (`pointer-events: none` while drawing tools active).
    3. Interactive hit targets (`z-index: 3`): text-line & image bounding boxes (`Select` mode), `ObjectHandles.tsx` (`8×8px` `nw/ne/sw/se` corner grips), and `InlineTextEditor.tsx`.
    4. `ShapeCanvas.tsx` (`z-index: 4`): SVG vector drawing layer (active only for shape/ink/highlight tools).
- **Screen C — `SignatureModal.tsx`**: Centered modal (`480px`, backdrop `rgba(15,23,42,0.45)`) with tabs `Draw` (`800×320` internal `2x` canvas displayed at `400×160` CSS px, `#0F172A`/`#1D4ED8` ink swatches, `Clear`), `Type` (text input + lazy-loaded font selector rendered to `2x` canvas), and `Upload` (`PNG/JPEG` picker), plus `Cancel` and `Place Signature` (disabled when blank).
- **UI States**:
  - *Loading / Worker Busy*: Subtle top indeterminate progress bar (`2px`, `--accent`) + `aria-busy="true"` on viewport; mutating buttons disable only while an export/load is in flight (FIFO worker queue serializes fast edits smoothly).
  - *Hover / Selected*: Text lines show `1px dashed #3B82F6` on hover and `1.5px solid #2563EB` when editing; images show `1px dashed #64748B` on hover and `1.5px solid #2563EB` + white/blue corner handles when selected.

## 3. UX Copy & Messaging
| Context | Exact Visible Copy |
| :--- | :--- |
| Dropzone title / sub | `Edit PDFs locally with lossless font fidelity` / `100% browser-based — your files never leave your device. Max 50 MB.` |
| Dropzone CTA | `Choose PDF` (drag-over: `Drop PDF to open`) |
| Idle inspector hint | `Click any text line or image to edit, or choose an authoring tool above.` |
| Font Tier-1 / Tier-2 | `Original embedded font` / `Matched font: <Family> <Style>` (e.g. `Matched font: Arimo Bold`) |
| Export controls | Checkbox: `Flatten forms` · Button: `Download PDF` (busy: `Exporting…`) |
| Sidebar controls | `Pages (<N>)` · `+ Blank` · `+ PDF` · Disabled delete tooltip: `Cannot delete the only page` |
| Signature modal | Title: `Add Signature` · Tabs: `Draw`, `Type`, `Upload` · Actions: `Clear`, `Cancel`, `Place Signature` |
| Notice: `< 768px` | `Desktop or tablet screen (768px+) recommended for accurate PDF editing.` |
| Notice: Scanned page | `Scanned page detected — existing text isn't selectable without OCR, but you can add text, shapes, images, and signatures.` |
| Notice: XFA form | `Dynamic XFA form detected — interactive XFA fields aren't supported; standard viewing and annotations remain available.` |
| Error: Invalid/corrupt | `Unable to open file. Please choose a valid, uncorrupted PDF document.` |
| Error: `> 50 MB` | `File exceeds the 50 MB local memory limit. Please choose a smaller PDF.` |
| Error: Encrypted | `This PDF is password-protected. Remove encryption before opening or inserting it.` |
| Error: Non-Latin char | `Only Latin characters (U+0020–U+00FF) are supported by fallback fonts.` |
| Error: Bad image | `Unsupported image format. Please select a PNG or JPEG file.` |

## 4. Accessibility & Keyboard Contract (WCAG 2.1 AA)
- **Contrast & Focus**: Text contrast `>= 4.5:1` (`--text-primary #0F172A` on `#FFFFFF`/`#F8FAFC`); UI borders/icons `>= 3:1`. All interactive elements show `:focus-visible { outline: 2px solid #2563EB; outline-offset: 2px }`.
- **Keyboard Shortcuts** (ignored when typing inside inputs/selects except `Enter`/`Escape` in `InlineTextEditor`):
  - `Enter` (commit inline text edit) · `Escape` (cancel inline text edit, close `SignatureModal`, or clear selection/revert to `Select` tool)
  - `Delete` / `Backspace` (delete selected image/signature or active object when not focused in text input)
  - `Tab` / `Shift+Tab` (traverse `FormOverlay` fields sorted by `(Math.round(top / 8), left)` reading order)
  - `Ctrl+Z` / `Meta+Z` (Undo) · `Ctrl+Y` / `Meta+Shift+Z` / `Ctrl+Shift+Z` (Redo)
- **ARIA**: `ErrorBanner` uses `role="alert"`; non-blocking notices and font-tier changes use `role="status"` (`aria-live="polite"`); tool buttons use `aria-pressed`; active page thumb uses `aria-current="page"`; `SignatureModal` uses `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trap, and restores trigger focus on close. Every icon button has an explicit `aria-label`.
- **Strict Lazy-Font Rule (`AC-1`)**: UI chrome uses system sans-serif. Never declare eager CSS `@font-face` rules that prefetch `/fonts/*.ttf` on initial load; register browser `FontFace` instances on demand only when Tier-2 edit, `Add Text`, or Signature `Type` tab runs.

## 5. Engineer & QA Handoff
- **CSS Tokens (`src/styles/app.css`)**:
  - Surfaces: `--bg-canvas: #E2E8F0`; `--bg-surface: #FFFFFF`; `--bg-toolbar: #F8FAFC`; `--shadow-sheet: 0 4px 20px rgba(15,23,42,0.12)`.
  - Text & Borders: `--text-primary: #0F172A`; `--text-muted: #475569`; `--border: #CBD5E1`; `--border-strong: #94A3B8`.
  - Accents & Status: `--accent: #2563EB`; `--accent-soft: #EFF6FF`; `--tier1-bg: #DCFCE7`; `--tier1-fg: #166534`; `--tier2-bg: #FEF3C7`; `--tier2-fg: #92400E`; `--error-bg: #FEF2F2`; `--error-fg: #991B1B`; `--notice-bg: #EFF6FF`; `--notice-fg: #1E40AF`.
  - Breakpoints: `>= 1024px` full toolbar labels; `768px–1023px` compact icon-first toolbar + `180px` sidebar; `< 768px` shows viewport notice banner.
- **Component Props Contract (`src/ui/`)**:
  - `Toolbar`: `{ fileName, isDirty, activeTool, canUndo, canRedo, zoom, flattenForms, isExporting, inspectorState, onToolChange, onUndo, onRedo, onZoomChange, onInspectorChange, onToggleFlatten, onExport, onOpenFile }`
  - `PageSidebar`: `{ pages: PageSummary[], activePageIndex, onSelectPage, onMovePage, onRotatePage, onDeletePage, onInsertBlank, onInsertPdf }`
  - `PageViewport`: `{ pageBitmap, pageSummary, zoom, activeTool, textLines, images, formFields, selectedObject, editingLine, notices, onCommitTextEdit, onAddText, onTransformImage, onDeleteObject, onCommitShape, onUpdateFormField }`
  - `InlineTextEditor`: `{ rect, initialText, style, fontStatus, onCommit, onCancel }` · `ObjectHandles`: `{ rect, zoom, onTransformCommit, onDelete }`
  - `ShapeCanvas`: `{ tool, strokeColor, fillColor, strokeWidth, zoom, pageSummary, onCommitShape }` · `FormOverlay`: `{ fields, zoom, pageSummary, disabled, onChangeField }`
  - `SignatureModal`: `{ isOpen, onClose, onApplyPng: (pngBytes: Uint8Array, widthPt: number, heightPt: number) => void }` · `ErrorBanner`: `{ message: string | null, onDismiss: () => void }`
- **Deterministic `data-testid` Contract (0-based `<idx>`)**:
  - Upload & Alerts: `upload-dropzone`, `file-input`, `error-banner`, `error-dismiss-btn`, `notice-scanned`, `notice-xfa`, `notice-viewport`
  - Toolbar & Inspector: `open-pdf-btn`, `undo-btn`, `redo-btn`, `tool-select`, `tool-add-text`, `tool-add-image`, `image-file-input`, `tool-rect`, `tool-ellipse`, `tool-line`, `tool-ink`, `tool-highlight`, `tool-signature`, `zoom-out-btn`, `zoom-label`, `zoom-in-btn`, `flatten-forms-checkbox`, `download-pdf-btn`, `font-tier-badge`, `inspector-font-family`, `inspector-font-size`, `inspector-bold-btn`, `inspector-italic-btn`, `inspector-color-input`, `inspector-stroke-width`, `inspector-fill-color`, `inspector-no-fill-checkbox`, `inspector-delete-btn`
  - Sidebar: `page-sidebar`, `insert-blank-page-btn`, `insert-pdf-btn`, `insert-pdf-input`, `page-thumb-<idx>`, `page-move-up-<idx>`, `page-move-down-<idx>`, `page-rotate-ccw-<idx>`, `page-rotate-cw-<idx>`, `page-delete-<idx>`
  - Viewport & Overlays: `page-viewport`, `page-canvas`, `text-hit-<idx>`, `inline-text-editor`, `inline-text-input`, `image-hit-<idx>`, `object-handles`, `handle-nw`, `handle-ne`, `handle-sw`, `handle-se`, `shape-canvas`, `form-field-<name>`
  - Signature Modal: `signature-modal`, `sig-tab-draw`, `sig-tab-type`, `sig-tab-upload`, `sig-draw-canvas`, `sig-type-input`, `sig-upload-input`, `sig-clear-btn`, `sig-cancel-btn`, `signature-apply`
