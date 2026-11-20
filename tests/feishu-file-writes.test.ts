import { describe, expect, it } from 'vitest';
import { EgressError, EgressService, type ConnectorExec } from '@keeco/connections';
import { Context } from '@keeco/cordis';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';
import {
  createFeishuFileWriter,
  createFeishuFileMoveReader
} from '../packages/plugins/src/modules/connectors/feishu/file-writes.js';

const selected = {
  fileToken: 'file_1',
  fileType: 'docx' as const,
  sourceFolderToken: 'folder_1',
  targetFolderToken: 'folder_2'
};
const json = (data: unknown) => Response.json({ code: 0, data });
function fixture(response: () => Response | Promise<Response> = () => json({})) {
  const controller = new AbortController();
  const requests: Request[] = [];
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: { runId: 'isolated-run', callId: 'isolated-call', operationVersion: '1.0.0' },
    markEffectStarted: () => {
      throw new Error('only the gateway marks effects');
    },
    fetch: Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        requests.push(new Request(url, init));
        return response();
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    )
  };
  return { controller, requests, exec };
}
const writer = () =>
  createFeishuFileWriter({
    identity: 'user',
    dataClasses: ['personal-write'],
    withAuthorizedMove: async (selection, _signal, move) => {
      await move(selection);
    }
  });

describe('Feishu existing file move', () => {
  it.each(['write', 'read'] as const)(
    'cancels a pending host authorization without waiting for late %s evidence',
    async (mode) => {
      const f = fixture();
      let release!: () => void;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      let finished = false;
      const adapter =
        mode === 'write'
          ? createFeishuFileWriter({
              identity: 'user',
              dataClasses: ['personal-write'],
              withAuthorizedMove: async (selection, _signal, move) => {
                await wait;
                await move(selection);
              }
            })
          : createFeishuFileMoveReader({
              identity: 'user',
              dataClasses: ['personal-read'],
              authorizeTask: async (taskId) => {
                await wait;
                return { ...selected, fileType: 'folder', taskId };
              }
            });
      const invocation = adapter
        .invoke(
          mode === 'write' ? 'move-file' : 'read-move-task',
          mode === 'write' ? selected : { taskId: 'task_1' },
          f.exec
        )
        .then(
          (value) => {
            finished = true;
            return value;
          },
          (error: unknown) => {
            finished = true;
            return error;
          }
        );
      f.controller.abort();
      try {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(finished).toBe(true);
        expect(await invocation).toMatchObject({ name: 'AbortError' });
      } finally {
        release();
        await invocation;
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }
      expect(f.requests).toHaveLength(0);
    }
  );
  it('keeps an in-flight move unconfirmed if its host erroneously starts a second move', async () => {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull() {
              started();
            }
          })
        )
    );
    const adapter = createFeishuFileWriter({
      identity: 'user',
      dataClasses: ['personal-write'],
      withAuthorizedMove: async (selection, _signal, move) => {
        const first = move(selection);
        void first.catch(() => {});
        await ready;
        await move(selection);
      }
    });
    await expect(adapter.invoke('move-file', selected, f.exec)).rejects.toMatchObject({
      code: 'feishu_file_move_unconfirmed'
    });
    expect(f.requests).toHaveLength(1);
  });
  it('bounds response bytes and never repeats a request after an invalid response', async () => {
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024 + 1));
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    await expect(writer().invoke('move-file', selected, f.exec)).rejects.toMatchObject({
      code: 'feishu_file_move_unconfirmed'
    });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });
  it.each(['revoked', 'unauthorized', 'audit-failure'] as const)(
    'uses the original gateway final dispatch boundary (%s)',
    async (mode) => {
      const ctx = new Context();
      const f = fixture();
      let prepared = false,
        sends = 0,
        effects = 0,
        refreshes = 0;
      const adapter = writer();
      const service = new EgressService(ctx, {
        refresh: {
          async refresh() {
            refreshes++;
            return { token: 'renewed-fixture' };
          }
        },
        auditRequired: true,
        auditSink: (entry) => {
          if (mode === 'audit-failure' && entry.outcome === 'response') {
            f.controller.abort();
            throw new Error('private audit failure');
          }
        }
      });
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              prepared = true;
              return {
                async send() {
                  sends++;
                  return mode === 'unauthorized' ? new Response('', { status: 401 }) : json({});
                }
              };
            }
          }
        },
        operation: adapter.operations[0]!,
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
        credential: {
          async read() {
            if (prepared && mode === 'revoked') throw new Error('revoked');
            return { token: 'fixture' };
          }
        },
        markEffectStarted: () => {
          effects++;
        }
      });
      try {
        const pending = adapter.invoke('move-file', selected, { ...f.exec, fetch: gateway });
        if (mode === 'audit-failure') {
          await expect(pending).rejects.toMatchObject({ code: 'egress_audit_failed' });
          await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
        } else {
          await expect(pending).rejects.toThrow();
          await gateway.settle!();
        }
        expect(sends).toBe(mode === 'revoked' ? 0 : 1);
        expect(effects).toBe(mode === 'revoked' ? 0 : 1);
        expect(refreshes).toBe(0);
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );
  it('writes only the selected existing file and explicit target folder', async () => {
    const f = fixture();
    const adapter = writer();
    expect(adapter.operations[0]).toMatchObject({
      effect: 'external-unknown',
      requiredScopes: ['space:document:move'],
      dataClasses: ['personal-write', 'external-write']
    });
    await expect(adapter.invoke('move-file', selected, f.exec)).resolves.toEqual({
      ...selected,
      outcome: 'moved'
    });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.url).toBe('https://open.feishu.cn/open-apis/drive/v1/files/file_1/move');
    expect(await f.requests[0]!.json()).toEqual({ type: 'docx', folder_token: 'folder_2' });
  });
  it('does not mistake a folder task receipt for completed movement', async () => {
    const f = fixture(() => json({ task_id: '7360595374803812356', private: 'omit' }));
    await expect(
      writer().invoke('move-file', { ...selected, fileType: 'folder' }, f.exec)
    ).resolves.toEqual({
      ...selected,
      fileType: 'folder',
      outcome: 'pending',
      taskId: '7360595374803812356'
    });
  });
  it('refuses a missing folder task receipt instead of claiming completion', async () => {
    const f = fixture();
    await expect(
      writer().invoke('move-file', { ...selected, fileType: 'folder' }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_file_move_unconfirmed' });
    expect(f.requests).toHaveLength(1);
  });
  it.each([
    { targetFolderToken: '' },
    { fileType: 'shortcut' },
    { targetFolderToken: 'folder_1' },
    { sourceFolderToken: undefined },
    { taskId: 'caller-task' }
  ])('refuses ambiguous or extra move parameters %j before sending', async (change) => {
    const f = fixture();
    await expect(
      writer().invoke('move-file', { ...selected, ...change }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.requests).toHaveLength(0);
  });
  it('rejects mismatched source evidence and does not expose host error details', async () => {
    const f = fixture();
    const adapter = createFeishuFileWriter({
      identity: 'app',
      dataClasses: ['enterprise-write'],
      withAuthorizedMove: async (selection, _signal, move) => {
        await move({ ...selection, sourceFolderToken: 'other' });
      }
    });
    await expect(adapter.invoke('move-file', selected, f.exec)).rejects.toMatchObject({
      code: 'feishu_file_move_denied'
    });
    expect(f.requests).toHaveLength(0);
  });
  it('captures input before awaiting authority and keeps its lease through the response', async () => {
    const f = fixture();
    const input = { ...selected };
    let release!: () => void;
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const trace: string[] = [];
    const adapter = createFeishuFileWriter({
      identity: 'user',
      dataClasses: ['personal-write'],
      withAuthorizedMove: async (selection, _signal, move) => {
        trace.push('lease');
        await wait;
        await move(selection);
        trace.push('release');
      }
    });
    const pending = adapter.invoke('move-file', input, f.exec);
    input.targetFolderToken = 'changed';
    release();
    await expect(pending).resolves.toMatchObject({ targetFolderToken: 'folder_2' });
    expect(trace).toEqual(['lease', 'release']);
    expect(await f.requests[0]!.json()).toEqual({ type: 'docx', folder_token: 'folder_2' });
  });
  it('does not permit a host to swallow a failed send or invoke the move twice', async () => {
    const f = fixture(() => {
      throw new Error('private transport details');
    });
    const adapter = createFeishuFileWriter({
      identity: 'user',
      dataClasses: ['personal-write'],
      withAuthorizedMove: async (selection, _signal, move) => {
        await move(selection).catch(() => {});
      }
    });
    const error = await adapter.invoke('move-file', selected, f.exec).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'feishu_file_move_unconfirmed' });
    expect(String(error)).not.toContain('private transport');
    expect(f.requests).toHaveLength(1);
    const g = fixture();
    const twice = createFeishuFileWriter({
      identity: 'user',
      dataClasses: ['personal-write'],
      withAuthorizedMove: async (selection, _signal, move) => {
        await move(selection);
        await move(selection);
      }
    });
    await expect(twice.invoke('move-file', selected, g.exec)).rejects.toMatchObject({
      code: 'feishu_file_move_unconfirmed'
    });
    expect(g.requests).toHaveLength(1);
  });
  it('keeps a required audit failure when cancellation happens at the same time', async () => {
    const f = fixture(() => {
      f.controller.abort();
      throw new EgressError('egress_audit_failed', 'Required audit failed');
    });
    await expect(writer().invoke('move-file', selected, f.exec)).rejects.toMatchObject({
      code: 'egress_audit_failed'
    });
  });
  it('checks cancellation after host authorization and cancels a pending response body', async () => {
    let reading!: () => void;
    const started = new Promise<void>((resolve) => {
      reading = resolve;
    });
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull() {
              reading();
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    const pending = writer().invoke('move-file', selected, f.exec);
    await started;
    f.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
  });
  it.each(['process', 'success', 'fail'])(
    'reads only a task linked by trusted receipt and returns %s',
    async (status) => {
      const f = fixture(() => json({ status, private: 'omit' }));
      const reader = createFeishuFileMoveReader({
        identity: 'user',
        dataClasses: ['personal-read'],
        authorizeTask: async (taskId) => ({ ...selected, fileType: 'folder', taskId })
      });
      expect(reader.operations[0]).toMatchObject({
        effect: 'none',
        requiredScopes: ['drive:drive.metadata:readonly']
      });
      await expect(reader.invoke('read-move-task', { taskId: 'task_1' }, f.exec)).resolves.toEqual({
        ...selected,
        fileType: 'folder',
        taskId: 'task_1',
        outcome: status === 'process' ? 'pending' : status === 'success' ? 'moved' : 'failed'
      });
      expect(f.requests[0]!.url).toBe(
        'https://open.feishu.cn/open-apis/drive/v1/files/task_check?task_id=task_1'
      );
    }
  );
  it('does not use a caller task id without a matching original move receipt', async () => {
    const f = fixture();
    const reader = createFeishuFileMoveReader({
      identity: 'app',
      dataClasses: ['enterprise-read'],
      authorizeTask: async () => ({ ...selected, fileType: 'folder', taskId: 'other_task' })
    });
    await expect(
      reader.invoke('read-move-task', { taskId: 'task_1' }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_file_move_denied' });
    expect(f.requests).toHaveLength(0);
  });
});
