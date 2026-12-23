import { describe, expect, it } from 'vitest';
import { PdfHistoryManager } from '../../src/engine/history';

describe('history — 128 MB / 20-step FIFO-evicted undo/redo stack (AC-10)', () => {
  it('supports up to 20 undo/redo steps for <= 5 MB documents', () => {
    const history = new PdfHistoryManager();
    let current = new Uint8Array([0]);

    for (let step = 1; step <= 25; step++) {
      history.pushUndoSnapshot(current);
      current = new Uint8Array([step]);
    }

    expect(history.getMeta().undoCount).toBe(20);
    expect(history.getMeta().canUndo).toBe(true);
    expect(history.getMeta().canRedo).toBe(false);
    expect(history.getMeta().isDirty).toBe(true);

    // Undo once -> restores step 24, pushes step 25 onto redo
    const prev = history.undo(current);
    expect(prev).toEqual(new Uint8Array([24]));
    expect(history.getMeta().canRedo).toBe(true);

    // Redo -> restores step 25
    const next = history.redo(prev!);
    expect(next).toEqual(new Uint8Array([25]));
  });

  it('FIFO-evicts oldest snapshots to stay within 128 MB while retaining >= 1 step for 50 MB PDFs', () => {
    const history = new PdfHistoryManager(128 * 1024 * 1024, 20);
    const fiftyMbA = new Uint8Array(50 * 1024 * 1024);
    fiftyMbA[0] = 1;
    const fiftyMbB = new Uint8Array(50 * 1024 * 1024);
    fiftyMbB[0] = 2;
    const fiftyMbC = new Uint8Array(50 * 1024 * 1024);
    fiftyMbC[0] = 3;

    history.pushUndoSnapshot(fiftyMbA);
    history.pushUndoSnapshot(fiftyMbB);
    // 100 MB <= 128 MB -> 2 steps kept
    expect(history.getMeta().undoCount).toBe(2);

    history.pushUndoSnapshot(fiftyMbC);
    // 150 MB > 128 MB -> oldest (fiftyMbA) evicted, 2 steps (100 MB) remain (>= 1 step!)
    expect(history.getMeta().undoCount).toBe(2);
    expect(history.totalUndoBytes()).toBeLessThanOrEqual(128 * 1024 * 1024);

    const restored = history.undo(new Uint8Array([99]));
    expect(restored?.[0]).toBe(3);
  });
});
