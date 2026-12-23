import React, { useEffect, useState } from 'react';
import type { ViewportRect } from '../shared/types';

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export interface ObjectHandlesProps {
  rect: ViewportRect;
  zoom: number;
  onTransformCommit: (newViewportRect: ViewportRect) => void;
  onDelete: () => void;
}

export const ObjectHandles: React.FC<ObjectHandlesProps> = ({
  rect,
  onTransformCommit,
}) => {
  const [liveRect, setLiveRect] = useState<ViewportRect>(rect);
  const [dragState, setDragState] = useState<{
    mode: DragMode;
    startClientX: number;
    startClientY: number;
    originRect: ViewportRect;
  } | null>(null);

  useEffect(() => {
    setLiveRect(rect);
  }, [rect.x, rect.y, rect.width, rect.height]);

  useEffect(() => {
    if (!dragState) return;

    let latestRect = dragState.originRect;

    const handlePointerMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startClientX;
      const dy = e.clientY - dragState.startClientY;
      const o = dragState.originRect;
      const minSize = 12;

      let next: ViewportRect;
      switch (dragState.mode) {
        case 'move':
          next = { x: o.x + dx, y: o.y + dy, width: o.width, height: o.height };
          break;
        case 'se':
          next = {
            x: o.x,
            y: o.y,
            width: Math.max(minSize, o.width + dx),
            height: Math.max(minSize, o.height + dy),
          };
          break;
        case 'sw': {
          const newW = Math.max(minSize, o.width - dx);
          next = {
            x: o.x + (o.width - newW),
            y: o.y,
            width: newW,
            height: Math.max(minSize, o.height + dy),
          };
          break;
        }
        case 'ne': {
          const newH = Math.max(minSize, o.height - dy);
          next = {
            x: o.x,
            y: o.y + (o.height - newH),
            width: Math.max(minSize, o.width + dx),
            height: newH,
          };
          break;
        }
        case 'nw': {
          const newW = Math.max(minSize, o.width - dx);
          const newH = Math.max(minSize, o.height - dy);
          next = {
            x: o.x + (o.width - newW),
            y: o.y + (o.height - newH),
            width: newW,
            height: newH,
          };
          break;
        }
      }
      latestRect = next;
      setLiveRect(next);
    };

    const handlePointerUp = () => {
      setDragState(null);
      const changed =
        Math.abs(latestRect.x - dragState.originRect.x) > 0.5 ||
        Math.abs(latestRect.y - dragState.originRect.y) > 0.5 ||
        Math.abs(latestRect.width - dragState.originRect.width) > 0.5 ||
        Math.abs(latestRect.height - dragState.originRect.height) > 0.5;
      if (changed) {
        onTransformCommit(latestRect);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState, onTransformCommit]);

  const startDrag = (mode: DragMode, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragState({
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originRect: liveRect,
    });
  };

  return (
    <div
      className="object-handles"
      data-testid="object-handles"
      style={{
        left: `${liveRect.x}px`,
        top: `${liveRect.y}px`,
        width: `${liveRect.width}px`,
        height: `${liveRect.height}px`,
      }}
      onPointerDown={(e) => startDrag('move', e)}
      onClick={(e) => e.stopPropagation()}
    >
      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
        <div
          key={corner}
          className={`resize-handle ${corner}`}
          data-testid={`handle-${corner}`}
          role="button"
          tabIndex={0}
          aria-label={`Resize ${corner} corner`}
          onPointerDown={(e) => startDrag(corner, e)}
        />
      ))}
    </div>
  );
};
