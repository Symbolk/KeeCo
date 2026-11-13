import type { SqliteDatabase } from '@keeco/storage';

/** Read a fixed append-only event interval without exceeding worker IPC limits.
 * A single oversized event still fails; this never drops or truncates evidence. */
export async function readSqliteRuntimeEvents(
  db: Pick<SqliteDatabase, 'query'>,
  sessionId: string,
  from: number,
  to: number
): Promise<{ event: string }[]> {
  const result: { event: string }[] = [];
  async function interval(start: number, end: number): Promise<void> {
    try {
      const rows = await db.query(
        'SELECT event FROM runtime_session_events WHERE session_id=? AND seq>=? AND seq<? ORDER BY seq',
        [sessionId, start, end]
      );
      result.push(...(rows.rows as unknown as { event: string }[]));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'sqlite_result_limit' || end - start <= 1)
        throw error;
      const middle = start + Math.floor((end - start) / 2);
      await interval(start, middle);
      await interval(middle, end);
    }
  }
  for (let start = from; start < to; start += 128) await interval(start, Math.min(start + 128, to));
  return result;
}
