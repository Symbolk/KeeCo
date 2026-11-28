import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  assertStdioProfile: vi.fn(),
  mergeDenyRead: vi.fn(() => []),
  writeStdioSeatbelt: vi.fn(() => ({
    profilePath: '/tmp/mock.sb',
    argvPrefix: ['/usr/bin/sandbox-exec']
  })),
  spawnOwned: vi.fn(),
  terminateProcessGroup: vi.fn(async () => ({
    released: true,
    parentExited: true,
    remainingPids: [],
    pipesClosed: true,
    reason: null
  }))
}));

vi.mock('../packages/agent-runtime/src/execution/sandbox-policy.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../packages/agent-runtime/src/execution/sandbox-policy.js')
    >();
  return {
    ...actual,
    assertStdioProfile: mocks.assertStdioProfile,
    mergeDenyRead: mocks.mergeDenyRead,
    writeStdioSeatbelt: mocks.writeStdioSeatbelt
  };
});

vi.mock('../packages/agent-runtime/src/execution/process-lifecycle.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../packages/agent-runtime/src/execution/process-lifecycle.js')
    >();
  return {
    ...actual,
    spawnOwned: mocks.spawnOwned,
    terminateProcessGroup: mocks.terminateProcessGroup
  };
});

import { WorkspaceAccess } from '../packages/agent-runtime/src/execution/workspace-access.js';
import {
  IsolationPolicyError,
  WorkspaceTerminalService
} from '../packages/agent-runtime/src/execution/workspace-terminals.js';

function grant(root: string) {
  return {
    sessionId: 'session-1',
    turnId: 'turn-1',
    principal: { tenantId: 'tenant-a', workspaceId: 'ws-1', subject: 'test' },
    workspaceRoot: root,
    allow: ['read', 'write', 'terminal'] as const,
    maxReadBytes: 4_096,
    maxWriteBytes: 4_096,
    maxOutputBytes: 8_192
  };
}

function makeFakeChild(pid: number | undefined): ChildProcess {
  const child = new EventEmitter() as EventEmitter & {
    pid: number | undefined;
    stdout: PassThrough | null;
    stderr: PassThrough | null;
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
  };
  child.pid = pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  return child as unknown as ChildProcess;
}

describe('WorkspaceTerminalService launch failure cleanup', () => {
  let root = '';
  let scratchParent = '';
  let previousTmpdir: string | undefined;
  let previousTemp: string | undefined;
  let previousTmp: string | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    previousTmpdir = process.env.TMPDIR;
    previousTemp = process.env.TEMP;
    previousTmp = process.env.TMP;
    root = mkdtempSync(join(tmpdir(), 'keeco-term-launch-ws-'));
    scratchParent = mkdtempSync(join(tmpdir(), 'keeco-term-launch-tmp-'));
    process.env.TMPDIR = scratchParent;
    process.env.TEMP = scratchParent;
    process.env.TMP = scratchParent;
    mocks.writeStdioSeatbelt.mockImplementation(() => ({
      profilePath: join(scratchParent, 'mock.sb'),
      argvPrefix: ['/usr/bin/sandbox-exec']
    }));
  });

  afterEach(() => {
    if (previousTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTmpdir;
    if (previousTemp === undefined) delete process.env.TEMP;
    else process.env.TEMP = previousTemp;
    if (previousTmp === undefined) delete process.env.TMP;
    else process.env.TMP = previousTmp;
    rmSync(root, { recursive: true, force: true });
    rmSync(scratchParent, { recursive: true, force: true });
  });

  it('removes scratch dir when writeStdioSeatbelt throws', async () => {
    mocks.writeStdioSeatbelt.mockImplementationOnce(() => {
      throw new Error('seatbelt_write_failed');
    });
    const terminals = new WorkspaceTerminalService(new WorkspaceAccess(grant(root)));
    await expect(
      terminals.create({ sessionId: 'session-1', turnId: 'turn-1', argv: [process.execPath] })
    ).rejects.toThrow('seatbelt_write_failed');
    expect(readdirSync(scratchParent)).toEqual([]);
  });

  it('removes scratch dir when spawnOwned throws synchronously', async () => {
    mocks.spawnOwned.mockImplementationOnce(() => {
      throw new Error('spawn_sync_failed');
    });
    const terminals = new WorkspaceTerminalService(new WorkspaceAccess(grant(root)));
    await expect(
      terminals.create({ sessionId: 'session-1', turnId: 'turn-1', argv: [process.execPath] })
    ).rejects.toThrow('spawn_sync_failed');
    expect(readdirSync(scratchParent)).toEqual([]);
  });

  it('removes scratch dir and swallows deferred child error when pid is undefined', async () => {
    const child = makeFakeChild(undefined);
    mocks.spawnOwned.mockReturnValueOnce(child);
    const terminals = new WorkspaceTerminalService(new WorkspaceAccess(grant(root)));
    await expect(
      terminals.create({ sessionId: 'session-1', turnId: 'turn-1', argv: [process.execPath] })
    ).rejects.toMatchObject({ code: 'spawn_failed' } satisfies Partial<IsolationPolicyError>);
    expect(() => child.emit('error', new Error('ENOENT'))).not.toThrow();
    expect(readdirSync(scratchParent)).toEqual([]);
  });

  it('settles wait() with redacted diagnostic and cleans scratch on post-spawn child error', async () => {
    const child = makeFakeChild(424242);
    mocks.spawnOwned.mockReturnValueOnce(child);
    const terminals = new WorkspaceTerminalService(new WorkspaceAccess(grant(root)));
    const handle = await terminals.create({
      sessionId: 'session-1',
      turnId: 'turn-1',
      argv: [process.execPath]
    });
    expect(readdirSync(scratchParent).filter((n) => n.startsWith('keeco-term-'))).toHaveLength(1);

    const waiting = terminals.wait(handle);
    child.emit('error', new Error('spawn failed token=super-secret-value'));
    const result = await waiting;
    expect(result.stderr).toContain('token=***');
    expect(result.stderr).not.toContain('super-secret-value');
    expect(result.exitCode).toBeNull();
    expect(result.signal).toBeNull();

    const cleanup = await terminals.release(handle);
    expect(cleanup.released).toBe(true);
    expect(readdirSync(scratchParent)).toEqual([]);
  });

  it('ignores kill syscall errors on wait() until child actually exits', async () => {
    const child = makeFakeChild(434343);
    mocks.spawnOwned.mockReturnValueOnce(child);
    const terminals = new WorkspaceTerminalService(new WorkspaceAccess(grant(root)));
    const handle = await terminals.create({
      sessionId: 'session-1',
      turnId: 'turn-1',
      argv: [process.execPath]
    });

    let settled = false;
    const waiting = terminals.wait(handle).then((result) => {
      settled = true;
      return result;
    });

    const killErr = Object.assign(new Error('kill ESRCH'), { syscall: 'kill' });
    child.emit('error', killErr);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(settled).toBe(false);

    child.emit('exit', 0, null);
    const result = await waiting;
    expect(result).toMatchObject({ exitCode: 0, signal: null, stderr: '' });
    await terminals.release(handle);
  });
});
