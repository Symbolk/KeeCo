import type { SqliteDatabase } from '@keeco/storage';
import type { MemoryScopeAccess } from './core-memory-contract.js';
import { CallGate } from './admission.js';
import { SqliteCoreMemoryOwner } from './core-memory-sqlite-owner.js';

/** Node composition supplies ALS; the domain and schema are shared with portable hosts. */
export class SqliteCoreMemory<Actor> extends SqliteCoreMemoryOwner<Actor> {
  static override open<Actor>(
    db: SqliteDatabase,
    authority: (actor: Actor, write: boolean) => Promise<MemoryScopeAccess[]>
  ) {
    return SqliteCoreMemoryOwner.open(db, authority, new CallGate());
  }
}
