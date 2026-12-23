import React, { useEffect, useRef } from 'react';
import type {
  FallbackFontFamily,
  FontTierInfo,
  RgbaColor,
  ViewportRect,
} from '../shared/types';
import { rgbaToHex } from './color-utils';
import { ensureBrowserFontLoaded } from './lazy-fonts';

export interface InlineTextStyleState {
  fontFamily: FallbackFontFamily | 'original';
  effectiveFamily: FallbackFontFamily;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: RgbaColor;
}

export interface InlineTextEditorProps {
  rect: ViewportRect;
  zoom: number;
  text: string;
  isNew: boolean;
  style: InlineTextStyleState;
  fontStatus: FontTierInfo | null;
  onTextChange: (nextText: string) => void;
  onCommit: (finalText: string) => void;
  onCancel: () => void;
}

export const InlineTextEditor: React.FC<InlineTextEditorProps> = ({
  rect,
  zoom,
  text,
  isNew,
  style,
  fontStatus,
  onTextChange,
  onCommit,
  onCancel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const finishedRef = useRef(false);

  useEffect(() => {
    finishedRef.current = false;
    const el = inputRef.current;
    if (el) {
      el.focus();
      if (!isNew) {
        el.select();
      }
    }
  }, [isNew]);

  // Only load browser FontFace lazily when Add Text or Tier-2 fallback is active (0 .ttf fetches on Tier-1!)
  useEffect(() => {
    const shouldLoadFallbackFont =
      isNew ||
      style.fontFamily !== 'original' ||
      (fontStatus !== null && fontStatus.tier === 'tier2');
    if (shouldLoadFallbackFont) {
      const fam =
        style.fontFamily !== 'original'
          ? style.fontFamily
          : fontStatus?.matchedFamily ?? style.effectiveFamily;
      void ensureBrowserFontLoaded(fam, style.bold, style.italic);
    }
  }, [isNew, style.fontFamily, style.effectiveFamily, style.bold, style.italic, fontStatus]);

  const displayFamily =
    style.fontFamily !== 'original'
      ? `"${style.fontFamily}", sans-serif`
      : fontStatus?.tier === 'tier2' && fontStatus.matchedFamily
        ? `"${fontStatus.matchedFamily}", sans-serif`
        : 'sans-serif';

  const scaledFontPx = Math.max(10, style.fontSize * zoom);
  const minWidth = Math.max(rect.width + 24, 140);
  const minHeight = Math.max(rect.height + 6, scaledFontPx * 1.3);

  return (
    <div
      className="inline-text-editor"
      data-testid="inline-text-editor"
      style={{
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        minWidth: `${minWidth}px`,
        height: `${minHeight}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        type="text"
        className="inline-text-input"
        data-testid="inline-text-input"
        aria-label={isNew ? 'New text content' : 'Edit text line'}
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (!finishedRef.current) {
              finishedRef.current = true;
              onCommit(text);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (!finishedRef.current) {
              finishedRef.current = true;
              onCancel();
            }
          }
        }}
        onBlur={(e) => {
          if (finishedRef.current) return;
          const related = e.relatedTarget as HTMLElement | null;
          if (related && related.closest('[data-inspector-bar="true"]')) {
            return;
          }
          finishedRef.current = true;
          onCommit(text);
        }}
        style={{
          fontFamily: displayFamily,
          fontSize: `${scaledFontPx}px`,
          fontWeight: style.bold ? 700 : 400,
          fontStyle: style.italic ? 'italic' : 'normal',
          color: rgbaToHex(style.color),
        }}
      />
    </div>
  );
};
