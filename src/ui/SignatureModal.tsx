import React, { useEffect, useRef, useState } from 'react';
import { PdfEngineError, UX_ERROR_MESSAGES } from '../engine/errors';
import { MAX_IMAGE_BYTES, validateImage } from '../engine/image-guard';
import type { FallbackFontFamily } from '../shared/types';
import { ensureBrowserFontLoaded } from './lazy-fonts';

type SigTab = 'draw' | 'type' | 'upload';

export interface SignatureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyPng: (pngBytes: Uint8Array, widthPt: number, heightPt: number) => void;
  onError?: (msg: string) => void;
}

const SIG_FAMILIES: FallbackFontFamily[] = ['Tinos', 'Caladea', 'Arimo', 'Carlito', 'Cousine'];

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode signature PNG'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      'image/png'
    );
  });
}

export const SignatureModal: React.FC<SignatureModalProps> = ({
  isOpen,
  onClose,
  onApplyPng,
  onError,
}) => {
  const [tab, setTab] = useState<SigTab>('draw');
  const [inkColor, setInkColor] = useState<'#0F172A' | '#1D4ED8'>('#0F172A');
  const [hasStrokes, setHasStrokes] = useState(false);
  const [typedText, setTypedText] = useState('');
  const [typedFont, setTypedFont] = useState<FallbackFontFamily>('Tinos');
  const [uploadedPng, setUploadedPng] = useState<{
    bytes: Uint8Array;
    widthPt: number;
    heightPt: number;
  } | null>(null);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setTab('draw');
    setHasStrokes(false);
    setTypedText('');
    setUploadedPng(null);

    requestAnimationFrame(() => {
      const firstBtn = modalRef.current?.querySelector<HTMLElement>('button');
      firstBtn?.focus();
    });

    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || tab !== 'type') return;
    void ensureBrowserFontLoaded(typedFont, false, true);
  }, [isOpen, tab, typedFont]);

  if (!isOpen) return null;

  const getCanvasPoint2x = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint2x(e);
    drawingRef.current = true;
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 5; // 2x DPI crisp stroke
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.5, pt.y + 0.5);
    ctx.stroke();
    setHasStrokes(true);
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = drawCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint2x(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handleDrawUp = () => {
    drawingRef.current = false;
  };

  const handleClear = () => {
    if (tab === 'draw') {
      const canvas = drawCanvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      setHasStrokes(false);
    } else if (tab === 'type') {
      setTypedText('');
    } else {
      setUploadedPng(null);
    }
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      onError?.('Unsupported image format. Please select a PNG or JPEG file.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onError?.(UX_ERROR_MESSAGES.IMAGE_TOO_LARGE);
      return;
    }
    try {
      validateImage(new Uint8Array(await file.arrayBuffer()));
      const bitmap = await createImageBitmap(file);
      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(2, bitmap.width);
      offscreen.height = Math.max(2, bitmap.height);
      const ctx = offscreen.getContext('2d')!;
      ctx.clearRect(0, 0, offscreen.width, offscreen.height);
      ctx.drawImage(bitmap, 0, 0);
      const pngBytes = await canvasToPngBytes(offscreen);
      const aspect = offscreen.width / Math.max(1, offscreen.height);
      const widthPt = 180;
      const heightPt = Math.max(36, Math.min(140, widthPt / aspect));
      setUploadedPng({ bytes: pngBytes, widthPt, heightPt });
    } catch (err) {
      onError?.(err instanceof PdfEngineError ? err.message : UX_ERROR_MESSAGES.UNSUPPORTED_IMAGE);
    }
  };

  const canApply =
    (tab === 'draw' && hasStrokes) ||
    (tab === 'type' && typedText.trim().length > 0) ||
    (tab === 'upload' && uploadedPng !== null);

  const handleApply = async () => {
    if (!canApply) return;
    if (tab === 'draw' && drawCanvasRef.current) {
      // 800x320 internal 2x/300-DPI canvas placed at 192x76.8 pt (~300 DPI)
      const pngBytes = await canvasToPngBytes(drawCanvasRef.current);
      onApplyPng(pngBytes, 192, 77);
      onClose();
      return;
    }

    if (tab === 'type') {
      await ensureBrowserFontLoaded(typedFont, false, true);
      const offscreen = document.createElement('canvas');
      offscreen.width = 800;
      offscreen.height = 240;
      const ctx = offscreen.getContext('2d')!;
      ctx.clearRect(0, 0, offscreen.width, offscreen.height);
      ctx.fillStyle = inkColor;
      ctx.font = `italic 92px "${typedFont}", serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText(typedText.trim(), 28, 125, 744);
      const pngBytes = await canvasToPngBytes(offscreen);
      onApplyPng(pngBytes, 192, 58);
      onClose();
      return;
    }

    if (tab === 'upload' && uploadedPng) {
      onApplyPng(uploadedPng.bytes, uploadedPng.widthPt, uploadedPng.heightPt);
      onClose();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Tab' && modalRef.current) {
      const focusables = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={modalRef}
        className="signature-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sig-modal-title"
        data-testid="signature-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="modal-header">
          <h2 id="sig-modal-title" className="modal-title">
            Add Signature
          </h2>
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'draw'}
            aria-pressed={tab === 'draw'}
            className="btn btn-toggle"
            data-testid="sig-tab-draw"
            onClick={() => setTab('draw')}
          >
            Draw
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'type'}
            aria-pressed={tab === 'type'}
            className="btn btn-toggle"
            data-testid="sig-tab-type"
            onClick={() => setTab('type')}
          >
            Type
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'upload'}
            aria-pressed={tab === 'upload'}
            className="btn btn-toggle"
            data-testid="sig-tab-upload"
            onClick={() => setTab('upload')}
          >
            Upload
          </button>
        </div>

        {tab === 'draw' && (
          <>
            <div className="sig-canvas-wrap">
              <canvas
                ref={drawCanvasRef}
                width={800}
                height={320}
                className="sig-draw-canvas"
                data-testid="sig-draw-canvas"
                aria-label="Draw signature pad"
                onPointerDown={handleDrawDown}
                onPointerMove={handleDrawMove}
                onPointerUp={handleDrawUp}
              />
            </div>
            <div className="sig-swatches">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Ink:</span>
                <button
                  type="button"
                  aria-label="Dark slate ink"
                  className={`swatch-btn ${inkColor === '#0F172A' ? 'active' : ''}`}
                  style={{ background: '#0F172A' }}
                  onClick={() => setInkColor('#0F172A')}
                />
                <button
                  type="button"
                  aria-label="Blue ink"
                  className={`swatch-btn ${inkColor === '#1D4ED8' ? 'active' : ''}`}
                  style={{ background: '#1D4ED8' }}
                  onClick={() => setInkColor('#1D4ED8')}
                />
              </div>
            </div>
          </>
        )}

        {tab === 'type' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="text"
              placeholder="Type your signature"
              aria-label="Type signature text"
              data-testid="sig-type-input"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              style={{
                height: 44,
                padding: '0 12px',
                fontSize: 22,
                fontStyle: 'italic',
                fontFamily: `"${typedFont}", serif`,
                border: '1px solid var(--border-strong)',
                borderRadius: 6,
              }}
            />
            <label className="inspector-field">
              <span>Style:</span>
              <select
                aria-label="Signature font family"
                value={typedFont}
                onChange={(e) => setTypedFont(e.target.value as FallbackFontFamily)}
              >
                {SIG_FAMILIES.map((f) => (
                  <option key={f} value={f}>
                    {f} Italic
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {tab === 'upload' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="file"
              accept="image/png,image/jpeg"
              aria-label="Upload signature image"
              data-testid="sig-upload-input"
              onChange={handleUploadChange}
            />
            {uploadedPng && (
              <span style={{ fontSize: 12, color: 'var(--tier1-fg)' }}>
                Signature image ready ({Math.round(uploadedPng.widthPt)} ×{' '}
                {Math.round(uploadedPng.heightPt)} pt)
              </span>
            )}
          </div>
        )}

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            data-testid="sig-clear-btn"
            onClick={handleClear}
          >
            Clear
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              data-testid="sig-cancel-btn"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="signature-apply"
              disabled={!canApply}
              onClick={handleApply}
            >
              Place Signature
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
