import { randomBytes } from 'node:crypto';
import type {
  CreateCommand,
  ListQuery,
  ListResult,
  TagStore,
  TagsAuditEntry,
  TagsAuditWriter,
  TagsTransactor,
  TagsTx,
  UpdateCommand
} from './ports.js';
import { TagsError, newTagId, tagLabelKey, type Tag } from './types.js';

/**
 * In-memory global tag persistence for tests and the no-database profile.
 * Mirrors the PostgreSQL semantics: label_key (lower(trim(label))) uniqueness,
 * create as merge-upsert, partial updates with label re-keying, hard delete
 * that leaves model history strings untouched. Writes passed a transaction
 * handle are staged and applied only at commit — a failing audit record
 * rolls the mutation back, same boundary as PostgreSQL.
 */

const clone = (tag: Tag): Tag => ({ ...tag });

const tagNotFound = (): TagsError =>
  new TagsError('not_found', 'tag_not_found', 'Tag does not exist.');
const tagConflict = (): TagsError =>
  new TagsError('conflict', 'tag_conflict', 'Tag already exists.');

/** Staged transaction mirroring BEGIN/COMMIT/ROLLBACK for the tag maps. */
export class MemoryTagsTx implements TagsTx {
  readonly tagsTx = 'tags-tx';
  private readonly ops: (() => void)[] = [];
  private settled = false;

  stage(op: () => void): void {
    if (this.settled) throw new Error('memory tags transaction already settled');
    this.ops.push(op);
  }

  commit(): void {
    if (this.settled) throw new Error('memory tags transaction already settled');
    this.settled = true;
    for (const op of this.ops) op();
  }

  discard(): void {
    if (this.settled) throw new Error('memory tags transaction already settled');
    this.settled = true;
    this.ops.length = 0;
  }
}

function requireMemoryTx(tx: TagsTx): MemoryTagsTx {
  if (!(tx instanceof MemoryTagsTx)) {
    throw new Error('foreign transaction handle passed to the in-memory tag store');
  }
  return tx;
}

function mergeStored(existing: Tag, command: CreateCommand, now: Date): Tag {
  // Legacy createSQL upsert guards: empty/default fields keep existing detail.
  return {
    ...existing,
    label: command.label,
    labelKey: tagLabelKey(command.label),
    iconKey: command.iconKey === '' ? existing.iconKey : command.iconKey,
    avatarUrl: command.avatarUrl === '' ? existing.avatarUrl : command.avatarUrl,
    badge: command.badge === '' ? existing.badge : command.badge,
    colorTheme: command.colorTheme === 'system' ? existing.colorTheme : command.colorTheme,
    colorHex: command.colorHex === '' ? existing.colorHex : command.colorHex,
    type: command.type === 'general' ? existing.type : command.type,
    description: command.description === '' ? existing.description : command.description,
    status: command.status as Tag['status'],
    sortOrder: command.sortOrder === 0 ? existing.sortOrder : command.sortOrder,
    updatedAt: now
  };
}

export class InMemoryTagStore implements TagStore {
  private readonly tags = new Map<string, Tag>();
  private readonly byLabelKey = new Map<string, string>();
  private readonly now: () => Date;
  private readonly randomBytes: (length: number) => Uint8Array;

  constructor(
    seed: readonly Tag[] = [],
    now: () => Date = () => new Date(),
    randomBytesFn: (length: number) => Uint8Array = randomBytes
  ) {
    this.now = now;
    this.randomBytes = randomBytesFn;
    for (const tag of seed) {
      this.tags.set(tag.id, clone(tag));
      this.byLabelKey.set(tag.labelKey, tag.id);
    }
  }

  async list(query: ListQuery): Promise<ListResult> {
    const needle = query.search.toLowerCase();
    const filtered = [...this.tags.values()].filter((tag) => {
      if (query.type !== '' && tag.type !== query.type) return false;
      if (query.status !== '' && tag.status !== query.status) return false;
      if (needle === '') return true;
      return (
        tag.label.toLowerCase().includes(needle) ||
        tag.badge.toLowerCase().includes(needle) ||
        tag.type.toLowerCase().includes(needle) ||
        tag.description.toLowerCase().includes(needle)
      );
    });
    filtered.sort((a, b) => compareTags(a, b, query));
    const total = filtered.length;
    const items = filtered.slice(query.offset, query.offset + query.pageSize).map(clone);
    return { items, total };
  }

  async listByLabelKeys(keys: readonly string[]): Promise<Tag[]> {
    const wanted = new Set(keys);
    return [...this.tags.values()]
      .filter((tag) => tag.status === 'active' && wanted.has(tag.labelKey))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map(clone);
  }

  async create(command: CreateCommand, tx?: TagsTx): Promise<Tag> {
    const key = tagLabelKey(command.label);
    const existingId = this.byLabelKey.get(key);
    if (existingId !== undefined) {
      const existing = this.tags.get(existingId)!;
      const merged = mergeStored(existing, command, this.now());
      const apply = () => {
        this.tags.set(existingId, merged);
      };
      if (tx === undefined) {
        apply();
      } else {
        requireMemoryTx(tx).stage(apply);
      }
      return clone(merged);
    }
    const now = this.now();
    const tag: Tag = {
      id: newTagId(this.randomBytes),
      label: command.label,
      labelKey: key,
      iconKey: command.iconKey,
      avatarUrl: command.avatarUrl,
      badge: command.badge,
      colorTheme: command.colorTheme,
      colorHex: command.colorHex,
      type: command.type,
      description: command.description,
      status: command.status as Tag['status'],
      sortOrder: command.sortOrder,
      usageCount: 0,
      createdAt: now,
      updatedAt: now
    };
    const apply = () => {
      this.tags.set(tag.id, tag);
      this.byLabelKey.set(key, tag.id);
    };
    if (tx === undefined) {
      apply();
    } else {
      requireMemoryTx(tx).stage(apply);
    }
    return clone(tag);
  }

  async update(id: string, command: UpdateCommand, tx?: TagsTx): Promise<Tag> {
    const existing = this.tags.get(id);
    if (!existing) throw tagNotFound();
    if (command.label !== undefined) {
      const key = tagLabelKey(command.label);
      const ownerId = this.byLabelKey.get(key);
      if (ownerId !== undefined && ownerId !== id) throw tagConflict();
    }
    const updated: Tag = {
      ...existing,
      ...(command.label !== undefined
        ? { label: command.label, labelKey: tagLabelKey(command.label) }
        : {}),
      ...(command.iconKey !== undefined ? { iconKey: command.iconKey } : {}),
      ...(command.avatarUrl !== undefined ? { avatarUrl: command.avatarUrl } : {}),
      ...(command.badge !== undefined ? { badge: command.badge } : {}),
      ...(command.colorTheme !== undefined ? { colorTheme: command.colorTheme } : {}),
      ...(command.colorHex !== undefined ? { colorHex: command.colorHex } : {}),
      ...(command.type !== undefined ? { type: command.type } : {}),
      ...(command.description !== undefined ? { description: command.description } : {}),
      ...(command.status !== undefined ? { status: command.status as Tag['status'] } : {}),
      ...(command.sortOrder !== undefined ? { sortOrder: command.sortOrder } : {}),
      updatedAt: this.now()
    };
    const apply = () => {
      this.tags.set(id, updated);
      if (command.label !== undefined) {
        this.byLabelKey.delete(existing.labelKey);
        this.byLabelKey.set(updated.labelKey, id);
      }
    };
    if (tx === undefined) {
      apply();
    } else {
      requireMemoryTx(tx).stage(apply);
    }
    return clone(updated);
  }

  async delete(id: string, tx?: TagsTx): Promise<void> {
    const existing = this.tags.get(id);
    if (!existing) throw tagNotFound();
    const apply = () => {
      this.tags.delete(id);
      this.byLabelKey.delete(existing.labelKey);
    };
    if (tx === undefined) {
      apply();
    } else {
      requireMemoryTx(tx).stage(apply);
    }
  }
}

/** Label-first ordering exactly like the legacy order fragments: primary key
 * ascending or descending, label always ascending as the tiebreak. */
function compareTags(a: Tag, b: Tag, query: ListQuery): number {
  const direction = query.order === 'desc' ? -1 : 1;
  let primary: number;
  switch (query.sort) {
    case 'label':
      primary = a.label.localeCompare(b.label);
      break;
    case 'type':
      primary = a.type.localeCompare(b.type);
      break;
    case 'status':
      primary = a.status.localeCompare(b.status);
      break;
    case 'usage_count':
      primary = a.usageCount - b.usageCount;
      break;
    case 'updated_at':
      primary = a.updatedAt.getTime() - b.updatedAt.getTime();
      break;
    default:
      primary = a.sortOrder - b.sortOrder;
  }
  if (primary !== 0) return primary * direction;
  return a.label.localeCompare(b.label);
}

/**
 * In-memory transaction: serialized work, staged writes applied at commit and
 * discarded on rejection — the same commit/rollback boundary as PostgreSQL.
 */
export class MemoryTagsTransactor implements TagsTransactor {
  private tail: Promise<unknown> = Promise.resolve();

  within<T>(work: (tx: TagsTx) => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      const scope = new MemoryTagsTx();
      try {
        const result = await work(scope);
        scope.commit();
        return result;
      } catch (error) {
        scope.discard();
        throw error;
      }
    });
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }
}

/** In-memory audit sink; staged on a transaction, applied at commit. */
export class InMemoryTagsAuditLog implements TagsAuditWriter {
  readonly entries: TagsAuditEntry[] = [];

  async record(entry: TagsAuditEntry, tx?: TagsTx): Promise<void> {
    const copy: TagsAuditEntry = { ...entry, payload: { ...entry.payload } };
    if (tx === undefined) {
      this.entries.push(copy);
      return;
    }
    requireMemoryTx(tx).stage(() => {
      this.entries.push(copy);
    });
  }
}
