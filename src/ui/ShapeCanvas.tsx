import React, { useRef, useState } from 'react';
import { viewportPointToPdf, viewportToPdfRect } from '../shared/coords';
import type {
  PageSummary,
  RgbaColor,
  ShapeKind,
  ShapePayload,
} from '../shared/types';
import { rgbaToHex } from './color-utils';

export interface ShapeCanvasProps {
  tool: ShapeKind;
  strokeColor: RgbaColor;
  fillColor: RgbaColor | null;
  strokeWidth: number;
  zoom: number;
  pageSummary: PageSummary;
  onCommitShape: (shape: ShapePayload) => void;
}

export const ShapeCanvas: React.FC<ShapeCanvasProps> = ({
  tool,
  strokeColor,
  fillColor,
  strokeWidth,
  zoom,
  pageSummary,
  onCommitShape,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [points, setPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [isDrawing, setIsDrawing] = useState(false);

  const getLocalPoint = (e: React.PointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    const pt = getLocalPoint(e);
    setIsDrawing(true);
    setPoints([pt, pt]);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing) return;
    const pt = getLocalPoint(e);
    setPoints((prev) => {
      if (tool === 'ink') {
        return [...prev, pt];
      }
      return [prev[0], pt];
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing) return;
    e.preventDefault();
    setIsDrawing(false);
    const endPt = getLocalPoint(e);
    const finalPts = tool === 'ink' ? [...points, endPt] : [points[0] ?? endPt, endPt];
    setPoints([]);

    if (finalPts.length < 2) return;
    const p0 = finalPts[0];
    const p1 = finalPts[finalPts.length - 1];
    const dragDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (tool !== 'ink' && dragDist < 3) return;

    const { widthPt, heightPt, rotation, pageIndex } = pageSummary;

    if (tool === 'ink') {
      const pdfPoints = finalPts.map((p) =>
        viewportPointToPdf(p.x, p.y, widthPt, heightPt, rotation, zoom)
      );
      onCommitShape({
        kind: 'ink',
        pageIndex,
        points: pdfPoints,
        strokeColor,
        strokeWidth,
      });
      return;
    }

    if (tool === 'line') {
      const start = viewportPointToPdf(p0.x, p0.y, widthPt, heightPt, rotation, zoom);
      const end = viewportPointToPdf(p1.x, p1.y, widthPt, heightPt, rotation, zoom);
      onCommitShape({
        kind: 'line',
        pageIndex,
        start,
        end,
        strokeColor,
        strokeWidth,
      });
      return;
    }

    const minX = Math.min(p0.x, p1.x);
    const minY = Math.min(p0.y, p1.y);
    const boxW = Math.max(4, Math.abs(p1.x - p0.x));
    const boxH =
      tool === 'highlight'
        ? Math.max(strokeWidth * zoom, Math.abs(p1.y - p0.y))
        : Math.max(4, Math.abs(p1.y - p0.y));

    const pdfRect = viewportToPdfRect(
      { x: minX, y: minY, width: boxW, height: boxH },
      widthPt,
      heightPt,
      rotation,
      zoom
    );

    if (tool === 'highlight') {
      onCommitShape({
        kind: 'highlight',
        pageIndex,
        rect: pdfRect,
        strokeColor,
        fillColor: strokeColor,
        strokeWidth,
        opacity: 0.35,
      });
    } else {
      onCommitShape({
        kind: tool,
        pageIndex,
        rect: pdfRect,
        strokeColor,
        fillColor,
        strokeWidth,
      });
    }
  };

  const strokeHex = rgbaToHex(strokeColor);
  const fillHex = fillColor ? rgbaToHex(fillColor) : 'none';
  const scaledStroke = Math.max(1, strokeWidth * zoom);

  return (
    <svg
      ref={svgRef}
      className="shape-canvas"
      data-testid="shape-canvas"
      style={{
        mixBlendMode: tool === 'highlight' ? 'multiply' : 'normal',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {isDrawing && points.length >= 2 && (() => {
        const p0 = points[0];
        const p1 = points[points.length - 1];
        if (tool === 'ink') {
          const d = points
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
            .join(' ');
          return (
            <path
              d={d}
              fill="none"
              stroke={strokeHex}
              strokeWidth={scaledStroke}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        if (tool === 'line') {
          return (
            <line
              x1={p0.x}
              y1={p0.y}
              x2={p1.x}
              y2={p1.y}
              stroke={strokeHex}
              strokeWidth={scaledStroke}
              strokeLinecap="round"
            />
          );
        }
        const x = Math.min(p0.x, p1.x);
        const y = Math.min(p0.y, p1.y);
        const w = Math.max(2, Math.abs(p1.x - p0.x));
        const h =
          tool === 'highlight'
            ? Math.max(scaledStroke, Math.abs(p1.y - p0.y))
            : Math.max(2, Math.abs(p1.y - p0.y));

        if (tool === 'highlight') {
          return (
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill={strokeHex}
              fillOpacity={0.35}
            />
          );
        }
        if (tool === 'ellipse') {
          return (
            <ellipse
              cx={x + w / 2}
              cy={y + h / 2}
              rx={w / 2}
              ry={h / 2}
              fill={fillHex}
              stroke={strokeHex}
              strokeWidth={scaledStroke}
            />
          );
        }
        return (
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={fillHex}
            stroke={strokeHex}
            strokeWidth={scaledStroke}
          />
        );
      })()}
    </svg>
  );
};
