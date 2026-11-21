type HistoryTurn = {
  role: 'user' | 'agent';
  content: string;
  failed?: boolean;
  transient?: boolean;
};

/**
 * Removes both sides of a failed turn. Persisted failed agent messages are
 * UI/audit records; neither they nor their paired user prompt belong in the
 * next model request.
 */
export function requestHistoryTurns<T extends HistoryTurn>(turns: T[]): T[] {
  const history: T[] = [];
  for (const turn of turns) {
    if (turn.transient) continue;
    if (turn.failed) {
      if (turn.role === 'agent' && history.at(-1)?.role === 'user') history.pop();
      continue;
    }
    history.push(turn);
  }
  return history;
}
