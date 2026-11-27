import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';

export class WorkspaceAccessError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'WorkspaceAccessError';
    this.code = code;
  }
}

export interface WorkspacePrincipal {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly subject: string;
}

export type WorkspaceOperation = 'read' | 'write' | 'terminal';

export interface WorkspaceGrant {
  readonly sessionId: string;
  readonly turnId: string;
  readonly principal: WorkspacePrincipal;
  readonly workspaceRoot: string;
  readonly extraReadRoots?: readonly string[];
  readonly extraWriteRoots?: readonly string[];
  readonly allow: readonly WorkspaceOperation[];
  readonly maxReadBytes: number;
  readonly maxWriteBytes: number;
  readonly maxOutputBytes?: number;
}

export interface ContainedPath {
  readonly path: string;
  readonly root: string;
}

/**
 * Per-turn authorization snapshot. Does not own a permission database:
 * callers inject the current grant and revoke() it when the turn ends.
 */
export class WorkspaceAccess {
  readonly grant: WorkspaceGrant;
  readonly workspaceRoot: string;
  readonly extraReadRoots: readonly string[];
  readonly extraWriteRoots: readonly string[];
  private revoked = false;

  constructor(grant: WorkspaceGrant) {
    this.grant = snapshotGrant(grant);
    this.workspaceRoot = realpathSync(this.grant.workspaceRoot);
    this.extraReadRoots = Object.freeze(
      (this.grant.extraReadRoots ?? []).map((path) => realpathSync(path))
    );
    this.extraWriteRoots = Object.freeze(
      (this.grant.extraWriteRoots ?? []).map((path) => realpathSync(path))
    );
  }

  revoke(): void {
    this.revoked = true;
  }

  get isRevoked(): boolean {
    return this.revoked;
  }

  assert(op: WorkspaceOperation, sessionId: string, turnId: string): void {
    if (this.revoked) {
      throw new WorkspaceAccessError(
        'revoked',
        'workspace grant was revoked; operation has no effect'
      );
    }
    if (sessionId !== this.grant.sessionId || turnId !== this.grant.turnId) {
      throw new WorkspaceAccessError(
        'grant_mismatch',
        'workspace grant is bound to one session/turn; allow-once does not continue'
      );
    }
    if (!this.grant.allow.includes(op)) {
      throw new WorkspaceAccessError(
        'denied',
        `workspace operation ${op} is not in the current grant`
      );
    }
  }

  contain(requested: string, op: WorkspaceOperation): ContainedPath {
    const roots = this.rootsFor(op);
    const candidates = this.absoluteCandidates(requested);
    const errors: string[] = [];
    for (const candidate of candidates) {
      try {
        const walked = walkUnfollowed(candidate, op === 'write');
        const root = roots.find((item) => isInside(item, walked));
        if (!root) {
          errors.push(`${walked} is outside authorized roots`);
          continue;
        }
        return { path: walked, root };
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'containment failed');
      }
    }
    throw new WorkspaceAccessError(
      'path_denied',
      errors[0] ?? `path ${requested} is not inside the grant`
    );
  }

  private rootsFor(op: WorkspaceOperation): readonly string[] {
    if (op === 'write' || op === 'terminal')
      return unique([this.workspaceRoot, ...this.extraWriteRoots]);
    return unique([this.workspaceRoot, ...this.extraReadRoots, ...this.extraWriteRoots]);
  }

  private absoluteCandidates(requested: string): string[] {
    if (requested.includes('\0')) {
      throw new WorkspaceAccessError('path_denied', 'path must not contain NUL');
    }
    if (requested.includes('://')) {
      throw new WorkspaceAccessError(
        'path_denied',
        'remote URI is a user reference only; workspace I/O does not fetch it'
      );
    }
    if (isAbsolute(requested)) return [requested];
    return [
      join(this.workspaceRoot, requested),
      ...this.extraReadRoots.map((root) => join(root, requested)),
      ...this.extraWriteRoots.map((root) => join(root, requested))
    ];
  }
}

function unique(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

const GRANT_OPERATIONS: ReadonlySet<WorkspaceOperation> = new Set(['read', 'write', 'terminal']);

function requireNonNegativeInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new WorkspaceAccessError('invalid_args', `${name} must be a non-negative integer`);
  }
  return value;
}

function snapshotGrant(grant: WorkspaceGrant): WorkspaceGrant {
  const allow = Object.freeze(
    grant.allow.filter((op): op is WorkspaceOperation => GRANT_OPERATIONS.has(op))
  );
  if (allow.length !== grant.allow.length) {
    throw new WorkspaceAccessError('invalid_args', 'grant.allow contains unknown operations');
  }
  return Object.freeze({
    sessionId: String(grant.sessionId),
    turnId: String(grant.turnId),
    principal: Object.freeze({
      tenantId: String(grant.principal.tenantId),
      workspaceId: String(grant.principal.workspaceId),
      subject: String(grant.principal.subject)
    }),
    workspaceRoot: String(grant.workspaceRoot),
    extraReadRoots: Object.freeze([...(grant.extraReadRoots ?? [])]),
    extraWriteRoots: Object.freeze([...(grant.extraWriteRoots ?? [])]),
    allow,
    maxReadBytes: requireNonNegativeInteger(grant.maxReadBytes, 'maxReadBytes'),
    maxWriteBytes: requireNonNegativeInteger(grant.maxWriteBytes, 'maxWriteBytes'),
    ...(grant.maxOutputBytes === undefined
      ? {}
      : { maxOutputBytes: requireNonNegativeInteger(grant.maxOutputBytes, 'maxOutputBytes') })
  });
}

export function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

/**
 * Walk each path component with lstat (no follow). A symlink at any level is
 * a denial so a later replace cannot race a realpath-then-open sequence.
 */
export function walkUnfollowed(absolute: string, lastMayMissing: boolean): string {
  if (!absolute.startsWith(sep)) {
    throw new WorkspaceAccessError('path_denied', 'workspace paths must be absolute on POSIX');
  }
  const parts = absolute.split(sep).filter((part) => part.length > 0 && part !== '.');
  if (parts.includes('..')) {
    throw new WorkspaceAccessError(
      'path_denied',
      'parent segments are not resolved after containment'
    );
  }
  const normalized = parts.length === 0 ? sep : `${sep}${parts.join(sep)}`;
  let current: string = sep;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    current = current === sep ? `${sep}${part}` : join(current, part);
    const last = index === parts.length - 1;
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (lastMayMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return normalized;
      throw new WorkspaceAccessError('path_denied', `path does not exist: ${current}`);
    }
    if (stat.isSymbolicLink()) {
      throw new WorkspaceAccessError('symlink_denied', `symbolic link rejected at ${current}`);
    }
    if (!last && !stat.isDirectory()) {
      throw new WorkspaceAccessError('path_denied', `not a directory: ${current}`);
    }
  }
  return current;
}
