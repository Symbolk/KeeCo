import type { Whiteboard } from '../model';

/** Replay compensations so undo/redo share the server's version and conflict checks. */
export function drawingHistory(operations: Whiteboard['operations']) {
  const undo: string[] = [];
  const redo: string[] = [];
  const reversals = new Map(
    operations.filter((op) => op.revertedBy).map((op) => [op.revertedBy!, op.id])
  );
  for (const op of operations) {
    if (!op.before.length && !op.after.length) continue;
    const original = reversals.get(op.id);
    if (!original) {
      undo.push(op.id);
      redo.length = 0;
    } else if (redo.includes(original)) {
      redo.splice(redo.indexOf(original), 1);
      undo.push(op.id);
    } else {
      const index = undo.indexOf(original);
      if (index >= 0) undo.splice(index, 1);
      redo.push(op.id);
    }
  }
  return { undo: undo.at(-1), redo: redo.at(-1) };
}
