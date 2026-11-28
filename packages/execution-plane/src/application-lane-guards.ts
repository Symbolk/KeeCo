import { meetingApplicationLaneGuards } from '@keeco/plugins/meeting/portable';
import type { RunRecord } from '@keeco/agent-runtime';
import type { SqliteDriverPort } from '@keeco/storage/driver';

/** Resource owners supply their additional guards; ordinary calls use the same dispatch fence. */
const providers = [meetingApplicationLaneGuards];

export async function applicationLaneGuards(
  db: Pick<SqliteDriverPort, 'query'>,
  run: RunRecord,
  capability: string
) {
  for (const provider of providers) {
    const guards = await provider(db, run, capability);
    if (guards) return guards;
  }
  return null;
}
