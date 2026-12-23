import React, { useRef } from 'react';
import type {
  EditorTool,
  FallbackFontFamily,
  FontTierInfo,
  PageSummary,
  RgbaColor,
} from '../shared/types';
import { hexToRgba, rgbaToHex } from './color-utils';

export interface InspectorState {
  mode: 'idle' | 'existing-text' | 'new-text' | 'image' | 'shape';
  fontTier: FontTierInfo | null;
  fontFamily: FallbackFontFamily | 'original';
  fontSize: number;
  bold: boolean;
  italic: boolean;
  textColor: RgbaColor;
  strokeColor: RgbaColor;
  fillColor: RgbaColor;
  noFill: boolean;
  strokeWidth: number;
  imageSizeLabel?: string;
  pageSummary?: PageSummary;
  canDeleteSelection: boolean;
}

export interface ToolbarProps {
  fileName: string;
  isDirty: boolean;
  activeTool: EditorTool;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  flattenForms: boolean;
  isExporting: boolean;
  inspectorState: InspectorState;
  onToolChange: (tool: EditorTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomChange: (nextZoom: number) => void;
  onInspectorChange: (patch: Partial<InspectorState>) => void;
  onDeleteSelected: () => void;
  onToggleFlatten: (flatten: boolean) => void;
  onExport: () => void;
  onOpenFile: (file: File) => void;
  onPickImageFile: (file: File) => void;
}

const FONT_FAMILIES: FallbackFontFamily[] = [
  'Arimo',
  'Tinos',
  'Cousine',
  'Carlito',
  'Caladea',
];

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const Toolbar: React.FC<ToolbarProps> = ({
  fileName,
  isDirty,
  activeTool,
  canUndo,
  canRedo,
  zoom,
  flattenForms,
  isExporting,
  inspectorState,
  onToolChange,
  onUndo,
  onRedo,
  onZoomChange,
  onInspectorChange,
  onDeleteSelected,
  onToggleFlatten,
  onExport,
  onOpenFile,
  onPickImageFile,
}) => {
  const openPdfInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const stepZoom = (dir: -1 | 1) => {
    const idx = ZOOM_STEPS.findIndex((z) => Math.abs(z - zoom) < 0.05);
    if (idx >= 0) {
      const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, idx + dir));
      onZoomChange(ZOOM_STEPS[nextIdx]);
    } else {
      const next = Math.max(0.5, Math.min(2, Number((zoom + dir * 0.25).toFixed(2))));
      onZoomChange(next);
    }
  };

  return (
    <header className="editor-header">
      {/* Row 1 — Primary Toolbar */}
      <div className="toolbar-primary">
        <div className="toolbar-group">
          <span className="file-title" title={fileName}>
            {fileName}
            {isDirty && (
              <span className="dirty-dot" aria-label="Unsaved changes">
                •
              </span>
            )}
          </span>
          <button
            type="button"
            className="btn"
            data-testid="open-pdf-btn"
            aria-label="Open another PDF"
            onClick={() => openPdfInputRef.current?.click()}
          >
            Open PDF
          </button>
          <input
            ref={openPdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onOpenFile(f);
            }}
          />

          <div className="toolbar-divider" />

          <button
            type="button"
            className="btn"
            data-testid="undo-btn"
            aria-label="Undo"
            disabled={!canUndo}
            onClick={onUndo}
          >
            ↶ <span className="tool-label-text">Undo</span>
          </button>
          <button
            type="button"
            className="btn"
            data-testid="redo-btn"
            aria-label="Redo"
            disabled={!canRedo}
            onClick={onRedo}
          >
            ↷ <span className="tool-label-text">Redo</span>
          </button>
        </div>

        {/* Center Authoring Tools */}
        <div className="toolbar-group" role="toolbar" aria-label="Authoring tools">
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-select"
            aria-label="Select tool"
            aria-pressed={activeTool === 'select'}
            onClick={() => onToolChange('select')}
          >
            ↖ <span className="tool-label-text">Select</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-add-text"
            aria-label="Add Text"
            aria-pressed={activeTool === 'add-text'}
            onClick={() => onToolChange('add-text')}
          >
            T <span className="tool-label-text">Add Text</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-add-image"
            aria-label="Add Image"
            aria-pressed={activeTool === 'add-image'}
            onClick={() => imageInputRef.current?.click()}
          >
            🖼 <span className="tool-label-text">Add Image</span>
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg"
            data-testid="image-file-input"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onPickImageFile(f);
            }}
          />
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-rect"
            aria-label="Rectangle"
            aria-pressed={activeTool === 'rect'}
            onClick={() => onToolChange('rect')}
          >
            ▭ <span className="tool-label-text">Rect</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-ellipse"
            aria-label="Ellipse"
            aria-pressed={activeTool === 'ellipse'}
            onClick={() => onToolChange('ellipse')}
          >
            ◯ <span className="tool-label-text">Ellipse</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-line"
            aria-label="Line"
            aria-pressed={activeTool === 'line'}
            onClick={() => onToolChange('line')}
          >
            ╱ <span className="tool-label-text">Line</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-ink"
            aria-label="Freehand Ink"
            aria-pressed={activeTool === 'ink'}
            onClick={() => onToolChange('ink')}
          >
            ✎ <span className="tool-label-text">Ink</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-highlight"
            aria-label="Highlight"
            aria-pressed={activeTool === 'highlight'}
            onClick={() => onToolChange('highlight')}
          >
            🖍 <span className="tool-label-text">Highlight</span>
          </button>
          <button
            type="button"
            className="btn btn-tool"
            data-testid="tool-signature"
            aria-label="Signature"
            aria-pressed={activeTool === 'signature'}
            onClick={() => onToolChange('signature')}
          >
            ✒ <span className="tool-label-text">Signature</span>
          </button>
        </div>

        {/* Right Zoom & Export */}
        <div className="toolbar-group">
          <button
            type="button"
            className="btn"
            data-testid="zoom-out-btn"
            aria-label="Zoom out"
            disabled={zoom <= 0.5}
            onClick={() => stepZoom(-1)}
          >
            −
          </button>
          <span
            data-testid="zoom-label"
            style={{ minWidth: 44, textAlign: 'center', fontSize: 12.5, fontWeight: 600 }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn"
            data-testid="zoom-in-btn"
            aria-label="Zoom in"
            disabled={zoom >= 2}
            onClick={() => stepZoom(1)}
          >
            +
          </button>

          <div className="toolbar-divider" />

          <label className="inspector-field" style={{ cursor: 'pointer', color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              data-testid="flatten-forms-checkbox"
              checked={flattenForms}
              onChange={(e) => onToggleFlatten(e.target.checked)}
            />
            <span>Flatten forms</span>
          </label>

          <button
            type="button"
            className="btn btn-primary"
            data-testid="download-pdf-btn"
            disabled={isExporting}
            onClick={onExport}
          >
            {isExporting ? 'Exporting…' : 'Download PDF'}
          </button>
        </div>
      </div>

      {/* Row 2 — Context Inspector Bar */}
      <div className="inspector-bar" data-inspector-bar="true">
        {inspectorState.fontTier &&
          (inspectorState.mode === 'existing-text' ||
            inspectorState.mode === 'new-text' ||
            inspectorState.mode === 'idle') && (
            <span
              className={`font-tier-badge ${inspectorState.fontTier.tier}`}
              data-testid="font-tier-badge"
              role="status"
              aria-live="polite"
            >
              {inspectorState.fontTier.label}
            </span>
          )}

        {inspectorState.mode === 'idle' && (
          <>
            <span className="inspector-hint">
              Click any text line or image to edit, or choose an authoring tool above.
            </span>
            {inspectorState.pageSummary && (
              <span className="inspector-hint" style={{ marginLeft: 'auto' }}>
                {Math.round(inspectorState.pageSummary.widthPt)} ×{' '}
                {Math.round(inspectorState.pageSummary.heightPt)} pt
              </span>
            )}
          </>
        )}

        {(inspectorState.mode === 'existing-text' || inspectorState.mode === 'new-text') && (
          <>
            <label className="inspector-field">
              <span>Font</span>
              <select
                aria-label="Font family"
                data-testid="inspector-font-family"
                value={inspectorState.fontFamily}
                onChange={(e) =>
                  onInspectorChange({
                    fontFamily: e.target.value as FallbackFontFamily | 'original',
                  })
                }
              >
                {inspectorState.mode === 'existing-text' && (
                  <option value="original">Keep original</option>
                )}
                {FONT_FAMILIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>

            <label className="inspector-field">
              <span>Size</span>
              <input
                type="number"
                aria-label="Font size in points"
                data-testid="inspector-font-size"
                min={8}
                max={72}
                step={1}
                value={Math.round(inspectorState.fontSize)}
                onChange={(e) =>
                  onInspectorChange({
                    fontSize: Math.max(8, Math.min(72, Number(e.target.value) || 14)),
                  })
                }
                style={{ width: 58 }}
              />
            </label>

            <button
              type="button"
              className="btn btn-toggle"
              data-testid="inspector-bold-btn"
              aria-label="Bold"
              aria-pressed={inspectorState.bold}
              onClick={() => onInspectorChange({ bold: !inspectorState.bold })}
              style={{ fontWeight: 700, width: 32, padding: 0 }}
            >
              B
            </button>

            <button
              type="button"
              className="btn btn-toggle"
              data-testid="inspector-italic-btn"
              aria-label="Italic"
              aria-pressed={inspectorState.italic}
              onClick={() => onInspectorChange({ italic: !inspectorState.italic })}
              style={{ fontStyle: 'italic', width: 32, padding: 0 }}
            >
              I
            </button>

            <label className="inspector-field">
              <span>Color</span>
              <input
                type="color"
                aria-label="Text color"
                data-testid="inspector-color-input"
                value={rgbaToHex(inspectorState.textColor)}
                onChange={(e) =>
                  onInspectorChange({
                    textColor: hexToRgba(e.target.value, 255),
                  })
                }
              />
            </label>

            {inspectorState.canDeleteSelection && (
              <button
                type="button"
                className="btn btn-danger"
                data-testid="inspector-delete-btn"
                aria-label="Delete text line"
                onClick={onDeleteSelected}
              >
                Delete
              </button>
            )}
          </>
        )}

        {inspectorState.mode === 'image' && (
          <>
            <span className="inspector-hint">
              Image selected {inspectorState.imageSizeLabel ? `(${inspectorState.imageSizeLabel})` : ''}
            </span>
            <button
              type="button"
              className="btn btn-danger"
              data-testid="inspector-delete-btn"
              aria-label="Delete selected image"
              onClick={onDeleteSelected}
            >
              Delete
            </button>
          </>
        )}

        {inspectorState.mode === 'shape' && (
          <>
            <label className="inspector-field">
              <span>{activeTool === 'highlight' ? 'Highlight' : 'Stroke'}</span>
              <input
                type="color"
                aria-label="Stroke color"
                data-testid="inspector-color-input"
                value={rgbaToHex(inspectorState.strokeColor)}
                onChange={(e) =>
                  onInspectorChange({
                    strokeColor: hexToRgba(e.target.value, 255),
                  })
                }
              />
            </label>

            {(activeTool === 'rect' || activeTool === 'ellipse') && (
              <>
                <label className="inspector-field">
                  <span>Fill</span>
                  <input
                    type="color"
                    aria-label="Fill color"
                    data-testid="inspector-fill-color"
                    disabled={inspectorState.noFill}
                    value={rgbaToHex(inspectorState.fillColor)}
                    onChange={(e) =>
                      onInspectorChange({
                        fillColor: hexToRgba(e.target.value, 255),
                      })
                    }
                  />
                </label>
                <label className="inspector-field" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="inspector-no-fill-checkbox"
                    checked={inspectorState.noFill}
                    onChange={(e) => onInspectorChange({ noFill: e.target.checked })}
                  />
                  <span>No fill</span>
                </label>
              </>
            )}

            <label className="inspector-field">
              <span>Width</span>
              <input
                type="number"
                aria-label="Stroke width in points"
                data-testid="inspector-stroke-width"
                min={1}
                max={12}
                step={1}
                value={inspectorState.strokeWidth}
                onChange={(e) =>
                  onInspectorChange({
                    strokeWidth: Math.max(1, Math.min(12, Number(e.target.value) || 2)),
                  })
                }
                style={{ width: 54 }}
              />
            </label>
          </>
        )}
      </div>
    </header>
  );
};
