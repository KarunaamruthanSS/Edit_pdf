import React, { useEffect, useRef } from 'react';
import {
  getViewportDimensions,
  pdfToViewportRect,
  viewportPointToPdf,
  viewportToPdfRect,
} from '../shared/coords';
import type {
  DocumentNotices,
  EditorTool,
  FontTierInfo,
  FormFieldItem,
  InspectedImageObj,
  InspectedTextLine,
  PageSummary,
  PdfRect,
  RgbaColor,
  ShapeKind,
  ShapePayload,
  ViewportRect,
} from '../shared/types';
import { FormOverlay } from './FormOverlay';
import { InlineTextEditor, type InlineTextStyleState } from './InlineTextEditor';
import { ObjectHandles } from './ObjectHandles';
import { ShapeCanvas } from './ShapeCanvas';

export interface ActiveTextEditSession {
  mode: 'existing' | 'new';
  lineIndex?: number;
  objectIndices?: number[];
  pdfX: number;
  pdfY: number;
  rect: ViewportRect;
  text: string;
  style: InlineTextStyleState;
  fontStatus: FontTierInfo | null;
}

export interface PageViewportProps {
  bitmapWidth: number;
  bitmapHeight: number;
  rgba: Uint8Array;
  pageSummary: PageSummary;
  zoom: number;
  isBusy: boolean;
  activeTool: EditorTool;
  textLines: InspectedTextLine[];
  images: InspectedImageObj[];
  formFields: FormFieldItem[];
  selectedImageIndex: number | null;
  editingSession: ActiveTextEditSession | null;
  shapeStyle: {
    strokeColor: RgbaColor;
    fillColor: RgbaColor | null;
    strokeWidth: number;
  };
  notices: DocumentNotices;
  onStartEditExistingLine: (line: InspectedTextLine) => void;
  onStartAddTextAt: (pdfX: number, pdfY: number, vpX: number, vpY: number) => void;
  onEditingTextChange: (nextText: string) => void;
  onCommitTextSession: (finalText: string) => void;
  onCancelTextSession: () => void;
  onSelectImage: (imageIndex: number | null) => void;
  onTransformImage: (image: InspectedImageObj, newPdfRect: PdfRect) => void;
  onDeleteSelectedImage: () => void;
  onCommitShape: (shape: ShapePayload) => void;
  onUpdateFormField: (name: string, value: string | boolean) => void;
}

const SHAPE_TOOLS = new Set<EditorTool>(['rect', 'ellipse', 'line', 'ink', 'highlight']);

export const PageViewport: React.FC<PageViewportProps> = ({
  bitmapWidth,
  bitmapHeight,
  rgba,
  pageSummary,
  zoom,
  isBusy,
  activeTool,
  textLines,
  images,
  formFields,
  selectedImageIndex,
  editingSession,
  shapeStyle,
  notices,
  onStartEditExistingLine,
  onStartAddTextAt,
  onEditingTextChange,
  onCommitTextSession,
  onCancelTextSession,
  onSelectImage,
  onTransformImage,
  onDeleteSelectedImage,
  onCommitShape,
  onUpdateFormField,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || rgba.byteLength === 0) return;
    canvas.width = bitmapWidth;
    canvas.height = bitmapHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const imgData = new ImageData(new Uint8ClampedArray(rgba), bitmapWidth, bitmapHeight);
    ctx.putImageData(imgData, 0, 0);
  }, [rgba, bitmapWidth, bitmapHeight]);

  const sheetDims = getViewportDimensions(
    pageSummary.widthPt,
    pageSummary.heightPt,
    pageSummary.rotation,
    zoom
  );

  const isShapeTool = SHAPE_TOOLS.has(activeTool);
  const disableFormOverlay = isShapeTool || activeTool === 'add-text';

  const handleSheetClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'add-text' && sheetRef.current && !editingSession) {
      const rect = sheetRef.current.getBoundingClientRect();
      const vpX = Math.max(0, Math.min(rect.width - 20, e.clientX - rect.left));
      const vpY = Math.max(0, Math.min(rect.height - 20, e.clientY - rect.top));
      const pdfPt = viewportPointToPdf(
        vpX,
        vpY + 14 * zoom,
        pageSummary.widthPt,
        pageSummary.heightPt,
        pageSummary.rotation,
        zoom
      );
      onStartAddTextAt(pdfPt.x, pdfPt.y, vpX, vpY);
      return;
    }

    if (activeTool === 'select' && selectedImageIndex !== null) {
      onSelectImage(null);
    }
  };

  const selectedImage =
    selectedImageIndex !== null ? images[selectedImageIndex] ?? null : null;

  return (
    <main
      className="page-viewport-outer"
      data-testid="page-viewport"
      aria-busy={isBusy ? 'true' : 'false'}
    >
      {notices.isScannedPage && (
        <div className="notice-banner" role="status" data-testid="notice-scanned">
          Scanned page detected — existing text isn&apos;t selectable without OCR, but you can add
          text, shapes, images, and signatures.
        </div>
      )}
      {notices.hasXfa && (
        <div className="notice-banner" role="status" data-testid="notice-xfa">
          Dynamic XFA form detected — interactive XFA fields aren&apos;t supported; standard viewing
          and annotations remain available.
        </div>
      )}

      <div className="page-viewport-scroll">
        <div
          ref={sheetRef}
          className="page-sheet"
          style={{
            width: `${sheetDims.width}px`,
            height: `${sheetDims.height}px`,
            cursor: activeTool === 'add-text' ? 'text' : 'default',
          }}
          onClick={handleSheetClick}
        >
          {/* 1. Rendered RGBA PDFium Bitmap */}
          <canvas
            ref={canvasRef}
            className="page-canvas"
            data-testid="page-canvas"
            style={{
              width: `${sheetDims.width}px`,
              height: `${sheetDims.height}px`,
            }}
          />

          {/* 2. AcroForm Overlay (pointer-events: none while drawing tools active) */}
          <FormOverlay
            fields={formFields}
            zoom={zoom}
            pageSummary={pageSummary}
            disabled={disableFormOverlay}
            onChangeField={onUpdateFormField}
          />

          {/* 3. Interactive Text & Image Hit Targets + Handles + InlineTextEditor */}
          <div className="interactive-overlay-layer">
            {activeTool === 'select' &&
              textLines.map((line) => {
                const isCurrentlyEditing =
                  editingSession?.mode === 'existing' &&
                  editingSession.lineIndex === line.lineIndex;
                if (isCurrentlyEditing) return null;

                const vp = pdfToViewportRect(
                  line.bounds,
                  pageSummary.widthPt,
                  pageSummary.heightPt,
                  pageSummary.rotation,
                  zoom
                );
                return (
                  <div
                    key={`text-hit-${line.lineIndex}`}
                    className="text-hit-box"
                    data-testid={`text-hit-${line.lineIndex}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Edit text: ${line.text}`}
                    style={{
                      left: `${vp.x}px`,
                      top: `${vp.y}px`,
                      width: `${Math.max(12, vp.width)}px`,
                      height: `${Math.max(12, vp.height)}px`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartEditExistingLine(line);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onStartEditExistingLine(line);
                      }
                    }}
                  />
                );
              })}

            {activeTool === 'select' &&
              images.map((img) => {
                if (selectedImageIndex === img.imageIndex) return null;
                const vp = pdfToViewportRect(
                  img.bounds,
                  pageSummary.widthPt,
                  pageSummary.heightPt,
                  pageSummary.rotation,
                  zoom
                );
                return (
                  <div
                    key={`image-hit-${img.imageIndex}`}
                    className="image-hit-box"
                    data-testid={`image-hit-${img.imageIndex}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Select image ${img.imageIndex + 1}`}
                    style={{
                      left: `${vp.x}px`,
                      top: `${vp.y}px`,
                      width: `${Math.max(12, vp.width)}px`,
                      height: `${Math.max(12, vp.height)}px`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectImage(img.imageIndex);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectImage(img.imageIndex);
                      }
                    }}
                  />
                );
              })}

            {selectedImage && (
              <ObjectHandles
                rect={pdfToViewportRect(
                  selectedImage.bounds,
                  pageSummary.widthPt,
                  pageSummary.heightPt,
                  pageSummary.rotation,
                  zoom
                )}
                zoom={zoom}
                onTransformCommit={(newVpRect) => {
                  const newPdfRect = viewportToPdfRect(
                    newVpRect,
                    pageSummary.widthPt,
                    pageSummary.heightPt,
                    pageSummary.rotation,
                    zoom
                  );
                  onTransformImage(selectedImage, newPdfRect);
                }}
                onDelete={onDeleteSelectedImage}
              />
            )}

            {editingSession && (
              <InlineTextEditor
                rect={editingSession.rect}
                zoom={zoom}
                text={editingSession.text}
                isNew={editingSession.mode === 'new'}
                style={editingSession.style}
                fontStatus={editingSession.fontStatus}
                onTextChange={onEditingTextChange}
                onCommit={onCommitTextSession}
                onCancel={onCancelTextSession}
              />
            )}
          </div>

          {/* 4. Vector Shape / Ink / Highlight SVG Layer */}
          {isShapeTool && (
            <ShapeCanvas
              tool={activeTool as ShapeKind}
              strokeColor={shapeStyle.strokeColor}
              fillColor={shapeStyle.fillColor}
              strokeWidth={shapeStyle.strokeWidth}
              zoom={zoom}
              pageSummary={pageSummary}
              onCommitShape={onCommitShape}
            />
          )}
        </div>
      </div>
    </main>
  );
};
