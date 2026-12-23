import React, { useEffect, useRef } from 'react';
import type { PageSummary, ThumbnailResult } from '../shared/types';

export interface PageSidebarProps {
  pages: PageSummary[];
  activePageIndex: number;
  thumbnails: Record<number, ThumbnailResult | undefined>;
  onSelectPage: (pageIndex: number) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onRotatePage: (pageIndex: number, deltaDeg: 90 | -90) => void;
  onDeletePage: (pageIndex: number) => void;
  onInsertBlank: () => void;
  onInsertPdf: (file: File) => void;
}

const ThumbnailCanvas: React.FC<{ thumb?: ThumbnailResult; summary: PageSummary }> = ({
  thumb,
  summary,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !thumb) return;
    canvas.width = thumb.width;
    canvas.height = thumb.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const imgData = new ImageData(
      new Uint8ClampedArray(thumb.rgba),
      thumb.width,
      thumb.height
    );
    ctx.putImageData(imgData, 0, 0);
  }, [thumb]);

  if (!thumb) {
    return (
      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
        {Math.round(summary.widthPt)} × {Math.round(summary.heightPt)}
      </span>
    );
  }

  return <canvas ref={canvasRef} />;
};

export const PageSidebar: React.FC<PageSidebarProps> = ({
  pages,
  activePageIndex,
  thumbnails,
  onSelectPage,
  onMovePage,
  onRotatePage,
  onDeletePage,
  onInsertBlank,
  onInsertPdf,
}) => {
  const insertPdfInputRef = useRef<HTMLInputElement | null>(null);
  const onlyOnePage = pages.length <= 1;

  return (
    <aside className="page-sidebar" aria-label="Document pages" data-testid="page-sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">Pages ({pages.length})</span>
        <div className="sidebar-actions">
          <button
            type="button"
            className="btn btn-xs"
            data-testid="insert-blank-page-btn"
            aria-label="Insert blank page"
            onClick={onInsertBlank}
          >
            + Blank
          </button>
          <button
            type="button"
            className="btn btn-xs"
            data-testid="insert-pdf-btn"
            aria-label="Merge external PDF"
            onClick={() => insertPdfInputRef.current?.click()}
          >
            + PDF
          </button>
          <input
            ref={insertPdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            data-testid="insert-pdf-input"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onInsertPdf(file);
              }
            }}
          />
        </div>
      </div>

      <div className="sidebar-list">
        {pages.map((p, idx) => {
          const isActive = idx === activePageIndex;
          return (
            <div
              key={`page-${idx}`}
              className="page-thumb-card"
              data-testid={`page-thumb-${idx}`}
              role="button"
              tabIndex={0}
              aria-label={`Page ${idx + 1}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectPage(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectPage(idx);
                }
              }}
            >
              <div className="page-thumb-preview">
                <ThumbnailCanvas thumb={thumbnails[idx]} summary={p} />
              </div>

              <div className="page-thumb-footer" onClick={(e) => e.stopPropagation()}>
                <span>
                  #{idx + 1} {p.rotation ? `(${p.rotation}°)` : ''}
                </span>
                <div className="page-thumb-controls">
                  <button
                    type="button"
                    className="icon-btn-mini"
                    data-testid={`page-move-up-${idx}`}
                    aria-label={`Move page ${idx + 1} up`}
                    disabled={idx === 0}
                    onClick={() => onMovePage(idx, idx - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn-mini"
                    data-testid={`page-move-down-${idx}`}
                    aria-label={`Move page ${idx + 1} down`}
                    disabled={idx === pages.length - 1}
                    onClick={() => onMovePage(idx, idx + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="icon-btn-mini"
                    data-testid={`page-rotate-ccw-${idx}`}
                    aria-label={`Rotate page ${idx + 1} counter-clockwise`}
                    onClick={() => onRotatePage(idx, -90)}
                  >
                    ↺
                  </button>
                  <button
                    type="button"
                    className="icon-btn-mini"
                    data-testid={`page-rotate-cw-${idx}`}
                    aria-label={`Rotate page ${idx + 1} clockwise`}
                    onClick={() => onRotatePage(idx, 90)}
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    className="icon-btn-mini"
                    data-testid={`page-delete-${idx}`}
                    aria-label={
                      onlyOnePage
                        ? 'Cannot delete the only page'
                        : `Delete page ${idx + 1}`
                    }
                    title={onlyOnePage ? 'Cannot delete the only page' : 'Delete page'}
                    disabled={onlyOnePage}
                    onClick={() => onDeletePage(idx)}
                  >
                    🗑
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
