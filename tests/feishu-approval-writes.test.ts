import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  EgressService,
  type ConnectorExec
} from '@keeco/connections';
import { createFeishuApprovalWriter } from '../packages/plugins/src/builtin/connectors/feishu/approval-writes.js';
import { feishuProviderDefinition } from '../packages/plugins/src/builtin/connectors/feishu/provider.js';

const resource = { approvalCode: 'definition-original', instanceCode: 'instance-original' };
const task = { ...resource, taskId: 'task-original' };
const commentInput = { ...resource, commentId: 'comment-original', text: 'Revised comment' };
const actor = 'ou_verified_actor';
const taskEvidence = (action: 'approve-task' | 'reject-task' = 'approve-task') => ({
  ...task,
  action,
  actorOpenId: actor,
  reviewerOpenId: actor,
  instanceStatus: 'PENDING' as const,
  taskStatus: 'PENDING' as const,
  requiresHandwrittenSignature: false,
  branchForm: { kind: 'none' as const }
});
const cancelEvidence = () => ({
  ...resource,
  actorOpenId: actor,
  submitterOpenId: actor,
  instanceStatus: 'PENDING' as const,
  cancellationRuleAllowed: true,
  requiresHandwrittenSignature: false
});
const commentEvidence = () => ({
  ...resource,
  commentId: commentInput.commentId,
  actorOpenId: actor,
  disableBot: true,
  comment: {
    id: commentInput.commentId,
    commentator: actor,
    is_delete: 0,
    content: JSON.stringify({ text: 'Original comment', files: [] }),
    at_info_list: [],
    extra: ''
  }
});
const binding = {
  identity: 'app' as const,
  dataClasses: ['enterprise-write'] as const,
  authorizeTask: async (selected: { action: 'approve-task' | 'reject-task' }) =>
    taskEvidence(selected.action),
  authorizeCancel: async () => cancelEvidence(),
  authorizeCommentEdit: async () => commentEvidence()
};
const writer = () => createFeishuApprovalWriter(binding);
const success = (data: unknown = {}) => Response.json({ code: 0, data });
function fixture(respond: (request: Request) => Response | Promise<Response> = () => success()) {
  const requests: Request[] = [];
  const controller = new AbortController();
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: {
      runId: 'isolated-run',
      callId: 'isolated-call',
      operationVersion: '1.0.0',
      idempotencyKey: 'ledger-only'
    },
    markEffectStarted() {
      throw new Error('The real gateway owns the effect boundary');
    },
    fetch: Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push(request);
        return respond(request);
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    )
  };
  return { exec, requests, controller };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('Feishu native approval existing-resource writes', () => {
  it.each(['approve-task', 'reject-task'] as const)(
    'sends %s for the actual reviewer and every verified branch control',
    async (action) => {
      const controls = [
        { id: 'title', type: 'input', value: 'Existing value' },
        { id: 'details', type: 'textarea', value: 'Current description' },
        { id: 'count', type: 'number', value: 12.5 }
      ];
      const f = fixture();
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeTask: async (selected, signal) => {
          expect(selected).toEqual({ ...task, action, comment: 'Reviewed' });
          expect(Object.isFrozen(selected)).toBe(true);
          expect(signal).toBe(f.controller.signal);
          return {
            ...taskEvidence(action),
            branchForm: {
              kind: 'required',
              requiredControlIds: ['title', 'details', 'count'],
              controls
            }
          };
        }
      });
      await expect(
        adapter.invoke(action, { ...task, comment: 'Reviewed' }, f.exec)
      ).resolves.toEqual({ ...task, action, outcome: 'acknowledged' });
      expect(f.requests).toHaveLength(1);
      const request = f.requests[0]!;
      const url = new URL(request.url);
      expect(request.method).toBe('POST');
      expect(url.pathname).toBe(
        `/open-apis/approval/v4/tasks/${action === 'approve-task' ? 'approve' : 'reject'}`
      );
      expect(url.searchParams.get('user_id_type')).toBe('open_id');
      expect(await request.json()).toEqual({
        approval_code: resource.approvalCode,
        instance_code: resource.instanceCode,
        task_id: task.taskId,
        user_id: actor,
        comment: 'Reviewed',
        form: JSON.stringify(controls)
      });
      expect(request.headers.has('authorization')).toBe(false);
      expect(url.searchParams.has('idempotency_key')).toBe(false);
    }
  );

  it.each(['PENDING', 'APPROVED'] as const)(
    'cancels only the verified submitter path from %s without inventing final instance status',
    async (instanceStatus) => {
      const f = fixture();
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeCancel: async () => ({ ...cancelEvidence(), instanceStatus })
      });
      await expect(adapter.invoke('cancel-instance', resource, f.exec)).resolves.toEqual({
        ...resource,
        action: 'cancel-instance',
        outcome: 'acknowledged'
      });
      expect(new URL(f.requests[0]!.url).pathname).toBe('/open-apis/approval/v4/instances/cancel');
      expect(await f.requests[0]!.json()).toEqual({
        approval_code: resource.approvalCode,
        instance_code: resource.instanceCode,
        user_id: actor
      });
    }
  );

  it.each([true, false])(
    'edits only an existing plain comment with host-derived disableBot=%s',
    async (disableBot) => {
      const f = fixture(() => success({ comment_id: commentInput.commentId }));
      const original = { ...commentEvidence(), disableBot };
      const before = structuredClone(original);
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeCommentEdit: async () => original
      });
      await expect(adapter.invoke('edit-comment', commentInput, f.exec)).resolves.toEqual({
        ...resource,
        commentId: commentInput.commentId,
        action: 'edit-comment',
        outcome: 'acknowledged'
      });
      expect(original).toEqual(before);
      const url = new URL(f.requests[0]!.url);
      expect(url.pathname).toBe('/open-apis/approval/v4/instances/instance-original/comments');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        user_id_type: 'open_id',
        user_id: actor
      });
      expect(await f.requests[0]!.json()).toEqual({
        comment_id: commentInput.commentId,
        content: JSON.stringify({ text: commentInput.text }),
        disable_bot: disableBot
      });
    }
  );

  it('requires app identity and enterprise write classification and never substitutes readonly approval scope', () => {
    for (const options of [
      {},
      { ...binding, identity: 'user' },
      { ...binding, dataClasses: [] },
      { ...binding, dataClasses: ['enterprise-read'] },
      { ...binding, dataClasses: ['personal-write'] },
      { ...binding, authorizeTask: undefined },
      { ...binding, authorizeCancel: undefined },
      { ...binding, authorizeCommentEdit: undefined }
    ])
      expect(() => createFeishuApprovalWriter(options as never)).toThrow();
    expect(writer().operations.map((operation) => operation.requiredScopes)).toEqual([
      ['approval:task'],
      ['approval:task'],
      ['approval:instance'],
      ['approval:instance.comment']
    ]);
    for (const operation of writer().operations) {
      expect(operation.effect).toBe('external-unknown');
      expect(operation.dataClasses).toEqual(['enterprise-write', 'external-write']);
    }
  });

  it('refuses caller actor/form/signature authority and any new-comment or arbitrary-instance mutation before authorization', async () => {
    const f = fixture();
    let authorized = 0;
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async (selected) => {
        authorized++;
        return taskEvidence(selected.action);
      },
      authorizeCommentEdit: async () => {
        authorized++;
        return commentEvidence();
      }
    });
    for (const extra of [
      { user_id: actor },
      { actorOpenId: actor },
      { form: '[]' },
      { reviewerOpenId: actor },
      { branchForm: { kind: 'none' } },
      { signature: 'image' },
      { administrator: true }
    ])
      await expect(
        adapter.invoke('approve-task', { ...task, ...extra }, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    for (const value of [
      { ...commentInput, commentId: '' },
      { ...commentInput, text: '' },
      { ...commentInput, parent_comment_id: 'parent' },
      { ...commentInput, disableBot: true },
      { ...commentInput, files: [] }
    ])
      await expect(adapter.invoke('edit-comment', value, f.exec)).rejects.toMatchObject({
        code: 'feishu_invalid_input'
      });
    await expect(adapter.invoke('create-instance', resource, f.exec)).rejects.toMatchObject({
      code: 'feishu_invalid_input'
    });
    await expect(
      adapter.invoke('approve-task', { ...task, approvalCode: '../other' }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(authorized).toBe(0);
    expect(f.requests).toHaveLength(0);
  });

  it('rejects absent, cross-action/resource/reviewer or nonpending task evidence', async () => {
    const f = fixture();
    for (const evidence of [
      null,
      { ...taskEvidence(), action: 'reject-task' },
      { ...taskEvidence(), approvalCode: 'other' },
      { ...taskEvidence(), instanceCode: 'other' },
      { ...taskEvidence(), taskId: 'other' },
      { ...taskEvidence(), reviewerOpenId: 'other' },
      { ...taskEvidence(), taskStatus: 'APPROVED' },
      { ...taskEvidence(), instanceStatus: 'APPROVED' }
    ]) {
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeTask: async () => evidence as never
      });
      await expect(adapter.invoke('approve-task', task, f.exec)).rejects.toMatchObject({
        code: 'feishu_approval_denied'
      });
    }
    expect(f.requests).toHaveLength(0);
  });

  it('does not omit conditional controls or silently accept unsupported/signature-required workflows', async () => {
    const f = fixture();
    const validControl = { id: 'a', type: 'input', value: 'existing' };
    for (const branchForm of [
      undefined,
      { kind: 'none', controls: [] },
      { kind: 'required', requiredControlIds: [], controls: [] },
      { kind: 'required', requiredControlIds: ['a', 'b'], controls: [validControl] },
      { kind: 'required', requiredControlIds: ['a'], controls: [validControl, validControl] },
      {
        kind: 'required',
        requiredControlIds: ['a'],
        controls: [{ ...validControl, type: 'amount', currency: 'CNY' }]
      },
      {
        kind: 'required',
        requiredControlIds: ['a'],
        controls: [{ ...validControl, type: 'number', value: '12.5' }]
      }
    ]) {
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeTask: async () => ({ ...taskEvidence(), branchForm }) as never
      });
      await expect(adapter.invoke('approve-task', task, f.exec)).rejects.toMatchObject({
        code: 'feishu_approval_unsupported'
      });
    }
    const signature = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => ({ ...taskEvidence(), requiresHandwrittenSignature: true })
    });
    await expect(signature.invoke('approve-task', task, f.exec)).rejects.toMatchObject({
      code: 'feishu_approval_unsupported'
    });
    expect(f.requests).toHaveLength(0);
  });

  it('refuses cancel actor substitution, missing rule proof and noncancellable state', async () => {
    const f = fixture();
    for (const evidence of [
      null,
      { ...cancelEvidence(), instanceCode: 'other' },
      { ...cancelEvidence(), submitterOpenId: 'other' },
      { ...cancelEvidence(), cancellationRuleAllowed: false },
      { ...cancelEvidence(), instanceStatus: 'REJECTED' }
    ]) {
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeCancel: async () => evidence as never
      });
      await expect(adapter.invoke('cancel-instance', resource, f.exec)).rejects.toMatchObject({
        code: 'feishu_approval_denied'
      });
    }
    expect(f.requests).toHaveLength(0);
  });

  it('refuses mismatched, deleted or rich existing comments instead of deleting structure or creating another comment', async () => {
    const f = fixture();
    for (const evidence of [
      null,
      { ...commentEvidence(), commentId: 'other' },
      { ...commentEvidence(), actorOpenId: 'other' },
      { ...commentEvidence(), comment: { ...commentEvidence().comment, id: 'other' } },
      { ...commentEvidence(), comment: { ...commentEvidence().comment, is_delete: 1 } },
      {
        ...commentEvidence(),
        comment: {
          ...commentEvidence().comment,
          content: JSON.stringify({ text: 'old', files: [{ url: 'https://example.org' }] })
        }
      },
      {
        ...commentEvidence(),
        comment: { ...commentEvidence().comment, at_info_list: [{ user_id: 'other' }] }
      },
      {
        ...commentEvidence(),
        comment: { ...commentEvidence().comment, extra: '{"metadata":"keep"}' }
      },
      { ...commentEvidence(), disableBot: undefined }
    ]) {
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeCommentEdit: async () => evidence as never
      });
      await expect(adapter.invoke('edit-comment', commentInput, f.exec)).rejects.toMatchObject({
        code: 'feishu_approval_denied'
      });
    }
    expect(f.requests).toHaveLength(0);
  });

  it('snapshots original target and opinion before asynchronous host authorization', async () => {
    const pending = deferred<ReturnType<typeof taskEvidence>>();
    const entered = deferred<void>();
    const value = { ...task, comment: 'Original opinion' };
    const f = fixture();
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => {
        entered.resolve();
        return pending.promise;
      }
    });
    const invocation = adapter.invoke('approve-task', value, f.exec);
    await entered.promise;
    value.taskId = 'other';
    value.comment = 'Changed';
    pending.resolve(taskEvidence());
    await expect(invocation).resolves.toMatchObject(task);
    expect(await f.requests[0]!.json()).toMatchObject({
      task_id: task.taskId,
      comment: 'Original opinion'
    });
  });

  it('keeps the original egress capability when exec is replaced during host authorization', async () => {
    const pending = deferred<ReturnType<typeof taskEvidence>>();
    const entered = deferred<void>();
    const f = fixture();
    const replacement = fixture();
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => {
        entered.resolve();
        return pending.promise;
      }
    });
    const invocation = adapter.invoke('approve-task', task, f.exec);
    await entered.promise;
    const mutable = f.exec as { fetch: ConnectorExec['fetch']; signal: AbortSignal };
    mutable.fetch = replacement.exec.fetch;
    mutable.signal = replacement.controller.signal;
    pending.resolve(taskEvidence());
    await expect(invocation).resolves.toMatchObject({ outcome: 'acknowledged' });
    expect(f.requests).toHaveLength(1);
    expect(replacement.requests).toHaveLength(0);
  });

  it('retains the original cancellation signal while an issued request is waiting', async () => {
    const response = deferred<Response>();
    const entered = deferred<void>();
    const f = fixture(async () => {
      entered.resolve();
      return response.promise;
    });
    const invocation = writer().invoke('approve-task', task, f.exec);
    await entered.promise;
    (f.exec as { signal: AbortSignal }).signal = new AbortController().signal;
    f.controller.abort();
    response.resolve(success());
    await expect(invocation).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.requests).toHaveLength(1);
  });

  it('preserves a current-turn gateway audit failure during the host authorization read', async () => {
    const ctx = new Context();
    const f = fixture();
    let reads = 0;
    const service = new EgressService(ctx, {
      auditRequired: true,
      auditSink(entry) {
        if (entry.outcome === 'response') {
          f.controller.abort();
          throw new Error('PRIVATE_AUTHORITY_AUDIT');
        }
      }
    });
    const read = service.bind({
      tenantId: 'isolated-tenant',
      connectionId: 'isolated-grant',
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            return {
              async send() {
                reads++;
                return success();
              }
            };
          }
        }
      },
      operation: {
        id: 'read-approval-authority',
        title: 'Read authority',
        version: '1.0.0',
        effect: 'none',
        requiredScopes: ['approval:approval:readonly'],
        dataClasses: ['enterprise-read'],
        resourceType: 'feishu.approval-instance',
        inputSchema: {},
        timeoutMs: 30_000
      },
      call: { runId: 'isolated-read-run', callId: 'isolated-read-call' },
      obligations: [{ kind: 'egress-check', dataClasses: ['enterprise-read'] }],
      credential: { read: async () => ({ token: 'isolated-read-token' }) },
      activity: 'authentication'
    });
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async (_selected, signal) => {
        await read('https://open.feishu.cn/open-apis/approval/v4/instances/instance-original', {
          signal
        });
        return taskEvidence();
      }
    });
    try {
      const error = await adapter
        .invoke('approve-task', task, f.exec)
        .catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'egress_audit_failed' });
      expect(String(error)).not.toContain('PRIVATE_AUTHORITY_AUDIT');
      expect(reads).toBe(1);
      expect(f.requests).toHaveLength(0);
    } finally {
      read.close?.();
      await read.settle?.().catch(() => {});
      await ctx.fiber.dispose();
    }
  });

  it.each([
    {
      error: new ConnectorInvokeError('upstream_private', 'PRIVATE_CREDENTIAL'),
      code: 'feishu_approval_unconfirmed'
    },
    {
      error: new ConnectionInvokeError('connection_reauth', 'PRIVATE_CREDENTIAL'),
      code: 'connection_reauth'
    },
    {
      error: new EgressError('egress_origin_refused', 'PRIVATE_CREDENTIAL'),
      code: 'egress_origin_refused'
    }
  ])(
    'sanitizes a real gateway credential failure while preserving public classification $code',
    async ({ error, code }) => {
      const ctx = new Context();
      let sends = 0;
      const adapter = writer();
      const service = new EgressService(ctx);
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        operation: adapter.operations[0]!,
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              return {
                async send() {
                  sends++;
                  return success();
                }
              };
            }
          }
        },
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [
          { kind: 'egress-check', dataClasses: ['enterprise-write', 'external-write'] }
        ],
        credential: {
          read: async () => {
            throw error;
          }
        }
      });
      try {
        const f = fixture();
        const result = await adapter
          .invoke('approve-task', task, { ...f.exec, fetch: gateway })
          .catch((failure: unknown) => failure);
        expect(result).toMatchObject({ code });
        expect(String(result)).not.toContain('PRIVATE_CREDENTIAL');
        expect(sends).toBe(0);
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );

  it.each(['approve-task', 'cancel-instance', 'edit-comment'] as const)(
    'cancels hanging %s authority before late evidence can send',
    async (operation) => {
      const pending = deferred<never>();
      const entered = deferred<void>();
      const wait = async () => {
        entered.resolve();
        return pending.promise;
      };
      const adapter = createFeishuApprovalWriter({
        ...binding,
        authorizeTask: wait,
        authorizeCancel: wait,
        authorizeCommentEdit: wait
      });
      const f = fixture();
      const invocation = adapter
        .invoke(
          operation,
          operation === 'approve-task'
            ? task
            : operation === 'edit-comment'
              ? commentInput
              : resource,
          f.exec
        )
        .catch((error: unknown) => error);
      await entered.promise;
      f.controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          invocation,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve('still waiting'), 250);
          })
        ]);
        expect(result).toMatchObject({ name: 'AbortError' });
      } finally {
        clearTimeout(timer);
        pending.resolve(
          (operation === 'approve-task'
            ? taskEvidence()
            : operation === 'cancel-instance'
              ? cancelEvidence()
              : commentEvidence()) as never
        );
        await invocation;
      }
      expect(f.requests).toHaveLength(0);
    }
  );

  it('redacts authority/remote failures and treats mismatched comment receipts as unknown without replay', async () => {
    const f = fixture();
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => {
        throw new Error('PRIVATE_AUTHORITY');
      }
    });
    const denied = await adapter
      .invoke('approve-task', task, f.exec)
      .catch((error: unknown) => error);
    expect(denied).toMatchObject({ code: 'feishu_approval_denied' });
    expect(String(denied)).not.toContain('PRIVATE_');
    for (const respond of [
      () => Response.json({ code: 999, msg: 'PRIVATE_REMOTE' }),
      () => new Response('PRIVATE_REMOTE', { status: 500 }),
      () => success({ comment_id: 'different-new-comment' }),
      () => new Response('PRIVATE_REMOTE')
    ]) {
      const g = fixture(respond);
      const error = await writer()
        .invoke('edit-comment', commentInput, g.exec)
        .catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'feishu_approval_unconfirmed' });
      expect(String(error)).not.toContain('PRIVATE_');
      expect(g.requests).toHaveLength(1);
    }
  });

  it('does not trust a host ConnectorInvokeError to contain safe public text', async () => {
    const f = fixture();
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => {
        throw new ConnectorInvokeError('upstream_failure', 'PRIVATE_PLATFORM_CONTENT');
      }
    });
    const error = await adapter
      .invoke('approve-task', task, f.exec)
      .catch((error: unknown) => error);
    expect(error).toMatchObject({ code: 'feishu_approval_denied' });
    expect(String(error)).not.toContain('PRIVATE_PLATFORM_CONTENT');
    expect(f.requests).toHaveLength(0);
  });

  it('enforces request and response budgets and cancels oversized streams', async () => {
    const f = fixture();
    const adapter = createFeishuApprovalWriter({
      ...binding,
      authorizeTask: async () => ({
        ...taskEvidence(),
        branchForm: {
          kind: 'required',
          requiredControlIds: Array.from({ length: 20 }, (_, n) => `field${n}`),
          controls: Array.from({ length: 20 }, (_, n) => ({
            id: `field${n}`,
            type: 'input',
            value: 'x'.repeat(16000)
          }))
        }
      })
    });
    await expect(adapter.invoke('approve-task', task, f.exec)).rejects.toMatchObject({
      code: 'feishu_approval_unsupported'
    });
    expect(f.requests).toHaveLength(0);
    let cancelled = false;
    const g = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024));
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    await expect(writer().invoke('approve-task', task, g.exec)).rejects.toMatchObject({
      code: 'feishu_approval_unconfirmed'
    });
    expect(cancelled).toBe(true);
    expect(g.requests).toHaveLength(1);
  });

  it.each(['success', 'revoked', 'audit-abort', 'unauthorized'] as const)(
    'uses the original gateway final authority/effect boundary (%s)',
    async (scenario) => {
      const ctx = new Context();
      const f = fixture(() => {
        throw new Error('must use gateway');
      });
      let prepared = false,
        sends = 0,
        effects = 0,
        refreshes = 0;
      const adapter = writer();
      const service = new EgressService(ctx, {
        auditRequired: true,
        auditSink(entry) {
          if (scenario === 'audit-abort' && entry.outcome === 'response') {
            f.controller.abort();
            throw new Error('PRIVATE_AUDIT');
          }
        },
        refresh: {
          async refresh() {
            refreshes++;
            return { token: 'rotated-fixture-token' };
          }
        }
      });
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        operation: adapter.operations[0]!,
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              prepared = true;
              return {
                async send() {
                  sends++;
                  return scenario === 'unauthorized'
                    ? new Response('PRIVATE_REMOTE', { status: 401 })
                    : success();
                }
              };
            }
          }
        },
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [
          { kind: 'egress-check', dataClasses: ['enterprise-write', 'external-write'] }
        ],
        credential: {
          read: async () => {
            if (prepared && scenario === 'revoked') throw new Error('PRIVATE_REVOKED');
            return { token: 'isolated-fixture-token' };
          }
        },
        markEffectStarted: () => {
          effects++;
        }
      });
      try {
        const result = await adapter
          .invoke('approve-task', task, { ...f.exec, fetch: gateway })
          .catch((error: unknown) => error);
        if (scenario === 'success') expect(result).toMatchObject({ outcome: 'acknowledged' });
        else
          expect(result).toMatchObject({
            code: scenario === 'audit-abort' ? 'egress_audit_failed' : 'feishu_approval_unconfirmed'
          });
        expect(sends).toBe(scenario === 'revoked' ? 0 : 1);
        expect(effects).toBe(sends);
        expect(refreshes).toBe(0);
        expect(JSON.stringify(result)).not.toContain('PRIVATE_');
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );
});
