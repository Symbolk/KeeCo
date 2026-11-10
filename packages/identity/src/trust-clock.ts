import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';

/**
 * The identity trust clock (H14). `identity_trust_clock.floor` is the highest
 * timestamp any trust write has ever committed; every deadline decision in the
 * identity domain compares against `max(now, floor)`. A device that rolls its
 * wall clock back mid-offline therefore cannot un-expire a credential, revive
 * an invitation, resurrect a connection lease, or stretch a cached
 * authorization past its hard deadline — deadlines never extend.
 *
 * Writes ratchet the floor upward only (the `ON CONFLICT DO UPDATE` keeps the
 * max); pure reads never touch it. The boundary is documented in the v2 schema
 * comment: account-session TTLs stay wall-clock (short-lived, re-authable);
 * everything in the device-trust/authorization-cache plane is floored.
 */

export interface EffectiveTrustTime {
  now: string;
  floor: string;
  /** max(now, floor) — the only time deadline comparisons may use. */
  effective: string;
}

export async function effectiveTrustNow(
  db: SqliteOwnerDatabase,
  now: () => Date
): Promise<EffectiveTrustTime> {
  const wall = now().toISOString();
  const row = (await db.query('SELECT floor FROM identity_trust_clock WHERE singleton=1')).rows[0];
  const floor = row ? String(row['floor']) : '';
  return { now: wall, floor, effective: floor > wall ? floor : wall };
}

/** Statement that ratchets the floor to at least `effective` (writes only). */
export function trustFloorBump(effective: string): SqliteOwnerStatement {
  return {
    sql: 'INSERT INTO identity_trust_clock(singleton,floor) VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET floor=max(floor,excluded.floor)',
    params: [effective]
  };
}
