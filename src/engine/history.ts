import type { UndoRedoMeta } from '../shared/types';

export const DEFAULT_MAX_UNDO_BYTES = 128 * 1024 * 1024; // 128 MB
export const DEFAULT_MAX_UNDO_STEPS = 20;

export class PdfHistoryManager {
  private undoStack: Uint8Array[] = [];
  private redoStack: Uint8Array[] = [];
  private undoBytes = 0;
  private evictedAny = false;
  private readonly maxBytes: number;
  private readonly maxSteps: number;

  constructor(
    maxBytes = DEFAULT_MAX_UNDO_BYTES,
    maxSteps = DEFAULT_MAX_UNDO_STEPS
  ) {
    this.maxBytes = maxBytes;
    this.maxSteps = maxSteps;
  }

  reset(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.undoBytes = 0;
    this.evictedAny = false;
  }

  totalUndoBytes(): number {
    return this.undoBytes;
  }

  pushUndoSnapshot(previousBytes: Uint8Array): void {
    const snap = previousBytes.slice();
    this.redoStack = [];
    this.undoStack.push(snap);
    this.undoBytes += snap.byteLength;

    while (
      this.undoStack.length > this.maxSteps ||
      (this.undoStack.length > 1 && this.undoBytes > this.maxBytes)
    ) {
      const oldest = this.undoStack.shift();
      if (oldest) {
        this.undoBytes -= oldest.byteLength;
        this.evictedAny = true;
      }
    }
  }

  undo(currentBytes: Uint8Array): Uint8Array | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.undoBytes -= prev.byteLength;
    this.redoStack.push(currentBytes.slice());
    return prev;
  }

  redo(currentBytes: Uint8Array): Uint8Array | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    const snap = currentBytes.slice();
    this.undoStack.push(snap);
    this.undoBytes += snap.byteLength;
    while (
      this.undoStack.length > this.maxSteps ||
      (this.undoStack.length > 1 && this.undoBytes > this.maxBytes)
    ) {
      const oldest = this.undoStack.shift();
      if (oldest) {
        this.undoBytes -= oldest.byteLength;
        this.evictedAny = true;
      }
    }
    return next;
  }

  getMeta(): UndoRedoMeta {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      isDirty: this.undoStack.length > 0 || this.evictedAny,
    };
  }
}
