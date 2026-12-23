import { describe, expect, it } from 'vitest';
import {
  getViewportDimensions,
  pdfPointToViewport,
  pdfToViewportRect,
  pointsToPdfSvgPath,
  viewportPointToPdf,
  viewportToPdfRect,
} from '../../src/shared/coords';
import type { PageRotation, PdfRect } from '../../src/shared/types';

describe('coords — PDF user space <-> CSS viewport transforms', () => {
  const widthPt = 600;
  const heightPt = 800;
  const scale = 1.5;

  it('computes rotated viewport dimensions accurately', () => {
    expect(getViewportDimensions(widthPt, heightPt, 0, scale)).toEqual({ width: 900, height: 1200 });
    expect(getViewportDimensions(widthPt, heightPt, 90, scale)).toEqual({ width: 1200, height: 900 });
    expect(getViewportDimensions(widthPt, heightPt, 180, scale)).toEqual({ width: 900, height: 1200 });
    expect(getViewportDimensions(widthPt, heightPt, 270, scale)).toEqual({ width: 1200, height: 900 });
  });

  it.each<PageRotation>([0, 90, 180, 270])(
    'round-trips points and rects losslessly at rotation %i deg',
    (rotation) => {
      const rect: PdfRect = { left: 72, bottom: 120, right: 280, top: 160 };
      const vp = pdfToViewportRect(rect, widthPt, heightPt, rotation, scale);
      expect(vp.width).toBeGreaterThan(0);
      expect(vp.height).toBeGreaterThan(0);

      const roundTripped = viewportToPdfRect(vp, widthPt, heightPt, rotation, scale);
      expect(roundTripped.left).toBeCloseTo(rect.left, 5);
      expect(roundTripped.bottom).toBeCloseTo(rect.bottom, 5);
      expect(roundTripped.right).toBeCloseTo(rect.right, 5);
      expect(roundTripped.top).toBeCloseTo(rect.top, 5);

      const ptVp = pdfPointToViewport(123.4, 567.8, widthPt, heightPt, rotation, scale);
      const ptPdf = viewportPointToPdf(ptVp.x, ptVp.y, widthPt, heightPt, rotation, scale);
      expect(ptPdf.x).toBeCloseTo(123.4, 5);
      expect(ptPdf.y).toBeCloseTo(567.8, 5);
    }
  );

  it('maps unrotated corners accurately (0 deg and 90 deg)', () => {
    // At 0 deg, top-left of PDF (0, heightPt) is viewport (0, 0)
    expect(pdfPointToViewport(0, heightPt, widthPt, heightPt, 0, 1)).toEqual({ x: 0, y: 0 });
    // At 90 deg clockwise, bottom-left of PDF (0, 0) rotates to top-left of viewport (0, 0)
    expect(pdfPointToViewport(0, 0, widthPt, heightPt, 90, 1)).toEqual({ x: 0, y: 0 });
    // At 180 deg, bottom-right of PDF (widthPt, 0) rotates to top-left of viewport (0, 0)
    expect(pdfPointToViewport(widthPt, 0, widthPt, heightPt, 180, 1)).toEqual({ x: 0, y: 0 });
    // At 270 deg, top-right of PDF (widthPt, heightPt) rotates to top-left of viewport (0, 0)
    expect(pdfPointToViewport(widthPt, heightPt, widthPt, heightPt, 270, 1)).toEqual({ x: 0, y: 0 });
  });

  it('converts PDF Y-up points into Y-down SVG path commands', () => {
    const svg = pointsToPdfSvgPath(
      [
        { x: 50, y: 700 },
        { x: 100, y: 650 },
        { x: 150, y: 650 },
      ],
      800
    );
    expect(svg).toBe('M 50 100 L 100 150 L 150 150');
    expect(pointsToPdfSvgPath([], 800)).toBe('');
  });
});
