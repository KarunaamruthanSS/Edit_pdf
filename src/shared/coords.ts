import type { PageRotation, PdfRect, ViewportRect } from './types';

export function normalizeRotation(deg: number): PageRotation {
  const mod = ((Math.round(deg) % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

export function getViewportDimensions(
  widthPt: number,
  heightPt: number,
  rotation: PageRotation,
  scale: number
): { width: number; height: number } {
  const rot = normalizeRotation(rotation);
  if (rot === 90 || rot === 270) {
    return {
      width: heightPt * scale,
      height: widthPt * scale,
    };
  }
  return {
    width: widthPt * scale,
    height: heightPt * scale,
  };
}

export function pdfPointToViewport(
  pdfX: number,
  pdfY: number,
  widthPt: number,
  heightPt: number,
  rotation: PageRotation,
  scale: number
): { x: number; y: number } {
  const rot = normalizeRotation(rotation);
  switch (rot) {
    case 90:
      return {
        x: pdfY * scale,
        y: pdfX * scale,
      };
    case 180:
      return {
        x: (widthPt - pdfX) * scale,
        y: pdfY * scale,
      };
    case 270:
      return {
        x: (heightPt - pdfY) * scale,
        y: (widthPt - pdfX) * scale,
      };
    case 0:
    default:
      return {
        x: pdfX * scale,
        y: (heightPt - pdfY) * scale,
      };
  }
}

export function viewportPointToPdf(
  vpX: number,
  vpY: number,
  widthPt: number,
  heightPt: number,
  rotation: PageRotation,
  scale: number
): { x: number; y: number } {
  const rot = normalizeRotation(rotation);
  const ux = vpX / scale;
  const uy = vpY / scale;
  switch (rot) {
    case 90:
      return {
        x: uy,
        y: ux,
      };
    case 180:
      return {
        x: widthPt - ux,
        y: uy,
      };
    case 270:
      return {
        x: widthPt - uy,
        y: heightPt - ux,
      };
    case 0:
    default:
      return {
        x: ux,
        y: heightPt - uy,
      };
  }
}

export function pdfToViewportRect(
  rect: PdfRect,
  widthPt: number,
  heightPt: number,
  rotation: PageRotation,
  scale: number
): ViewportRect {
  const c1 = pdfPointToViewport(rect.left, rect.bottom, widthPt, heightPt, rotation, scale);
  const c2 = pdfPointToViewport(rect.right, rect.bottom, widthPt, heightPt, rotation, scale);
  const c3 = pdfPointToViewport(rect.right, rect.top, widthPt, heightPt, rotation, scale);
  const c4 = pdfPointToViewport(rect.left, rect.top, widthPt, heightPt, rotation, scale);

  const minX = Math.min(c1.x, c2.x, c3.x, c4.x);
  const maxX = Math.max(c1.x, c2.x, c3.x, c4.x);
  const minY = Math.min(c1.y, c2.y, c3.y, c4.y);
  const maxY = Math.max(c1.y, c2.y, c3.y, c4.y);

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function viewportToPdfRect(
  rect: ViewportRect,
  widthPt: number,
  heightPt: number,
  rotation: PageRotation,
  scale: number
): PdfRect {
  const c1 = viewportPointToPdf(rect.x, rect.y, widthPt, heightPt, rotation, scale);
  const c2 = viewportPointToPdf(rect.x + rect.width, rect.y, widthPt, heightPt, rotation, scale);
  const c3 = viewportPointToPdf(rect.x + rect.width, rect.y + rect.height, widthPt, heightPt, rotation, scale);
  const c4 = viewportPointToPdf(rect.x, rect.y + rect.height, widthPt, heightPt, rotation, scale);

  return {
    left: Math.min(c1.x, c2.x, c3.x, c4.x),
    bottom: Math.min(c1.y, c2.y, c3.y, c4.y),
    right: Math.max(c1.x, c2.x, c3.x, c4.x),
    top: Math.max(c1.y, c2.y, c3.y, c4.y),
  };
}

export function pointsToPdfSvgPath(
  points: ReadonlyArray<{ x: number; y: number }>,
  pageHeightPt: number
): string {
  if (points.length === 0) return '';
  const fmt = (n: number) => Number(n.toFixed(3));
  const cmds: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const svgX = fmt(pt.x);
    const svgY = fmt(pageHeightPt - pt.y);
    cmds.push(`${i === 0 ? 'M' : 'L'} ${svgX} ${svgY}`);
  }
  return cmds.join(' ');
}
