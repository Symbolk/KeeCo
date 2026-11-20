import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type ConnectorExec } from '@keeco/connections';
import { createFeishuDocumentWriter } from '../packages/plugins/src/modules/connectors/feishu/document-writes.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';

const selection = { documentId: 'doc-original', blockId: 'block-original' };
const input = { ...selection, text: 'New paragraph\nSecond line' };
const ledgerKey = 'existing-ledger-operation-1';
const block = (text: string) => ({
  block_id: selection.blockId,
  block_type: 2,
  parent_id: 'parent-block',
  text: { elements: [{ text_run: { content: text } }], style: {} }
});
const evidence = () => ({
  ...selection,
  documentRevisionId: 12,
  block: block('Existing paragraph')
});
const binding = {
  identity: 'user' as const,
  dataClasses: ['personal-write'] as const,
  authorizeTextBlock: async () => evidence()
};
const writer = () => createFeishuDocumentWriter(binding);
const success = (text = input.text, overrides = {}) =>
  Response.json({
    code: 0,
    data: { block: block(text), document_revision_id: 13, client_token: ledgerKey, ...overrides }
  });
function fixture(respond: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const controller = new AbortController();
  const authority = {
    runId: 'isolated-run',
    callId: 'isolated-call',
    operationVersion: '1.0.0',
    idempotencyKey: ledgerKey
  };
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority,
    markEffectStarted() {
      throw new Error('Only the gateway can mark at final send');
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
  return { exec, requests, controller, authority };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('Feishu existing plain text block write-back', () => {
  it('patches exactly one original plain text block using host revision and the existing ledger token', async () => {
    const f = fixture(() => success());
    const calls: unknown[] = [];
    const adapter = createFeishuDocumentWriter({
      ...binding,
      authorizeTextBlock: async (selected, signal) => {
        calls.push(selected);
        expect(Object.isFrozen(selected)).toBe(true);
        expect(signal).toBe(f.controller.signal);
        return evidence();
      }
    });
    await expect(adapter.invoke('replace-text-block', input, f.exec)).resolves.toEqual({
      ...input,
      outcome: 'updated',
      documentRevisionId: 13
    });
    expect(calls).toEqual([selection]);
    expect(f.requests).toHaveLength(1);
    const request = f.requests[0]!;
    const url = new URL(request.url);
    expect(request.method).toBe('PATCH');
    expect(url.pathname).toBe('/open-apis/docx/v1/documents/doc-original/blocks/block-original');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      document_revision_id: '12',
      client_token: ledgerKey,
      user_id_type: 'open_id'
    });
    expect(await request.json()).toEqual({
      update_text_elements: { elements: [{ text_run: { content: input.text } }] }
    });
    expect(request.headers.has('authorization')).toBe(false);
  });

  it('allows explicit empty text without deleting the existing block or creating a replacement', async () => {
    const f = fixture(() => success(''));
    await expect(
      writer().invoke('replace-text-block', { ...selection, text: '' }, f.exec)
    ).resolves.toMatchObject({ ...selection, text: '', outcome: 'updated' });
    expect(f.requests[0]!.method).toBe('PATCH');
  });

  it.each(['evidence', 'receipt', 'both'] as const)(
    'accepts documented false-only text style flags in complete %s blocks',
    async (phase) => {
      const defaults = {
        bold: false,
        italic: false,
        strikethrough: false,
        underline: false,
        inline_code: false
      };
      const styledBlock = (text: string) => ({
        ...block(text),
        text: {
          elements: [{ text_run: { content: text, text_element_style: defaults } }],
          style: {}
        }
      });
      const original =
        phase === 'receipt'
          ? evidence()
          : { ...evidence(), block: styledBlock('Existing paragraph') };
      const snapshot = structuredClone(original);
      const f = fixture(() =>
        phase === 'evidence' ? success() : success(input.text, { block: styledBlock(input.text) })
      );
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => original
      });
      await expect(adapter.invoke('replace-text-block', input, f.exec)).resolves.toMatchObject({
        ...input,
        outcome: 'updated'
      });
      expect(original).toEqual(snapshot);
      expect(f.requests).toHaveLength(1);
      expect(await f.requests[0]!.json()).toEqual({
        update_text_elements: { elements: [{ text_run: { content: input.text } }] }
      });
    }
  );

  it('refuses true, color, link and unknown local styles in both host evidence and success receipts', async () => {
    for (const style of [
      { bold: true },
      { italic: true },
      { strikethrough: true },
      { underline: true },
      { inline_code: true },
      { text_color: 1 },
      { background_color: 1 },
      { link: { url: 'https://example.org' } },
      { unknown: false }
    ]) {
      const richBlock = {
        ...block(input.text),
        text: { elements: [{ text_run: { content: input.text, text_element_style: style } }] }
      };
      const before = fixture(() => success());
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => ({ ...evidence(), block: richBlock })
      });
      await expect(adapter.invoke('replace-text-block', input, before.exec)).rejects.toMatchObject({
        code: 'feishu_document_write_denied'
      });
      expect(before.requests).toHaveLength(0);
      const after = fixture(() => success(input.text, { block: richBlock }));
      await expect(writer().invoke('replace-text-block', input, after.exec)).rejects.toMatchObject({
        code: 'feishu_write_unconfirmed'
      });
      expect(after.requests).toHaveLength(1);
    }
  });

  it.each(['evidence', 'receipt', 'both'] as const)(
    'accepts explicit default paragraph alignment/folding in complete %s blocks',
    async (phase) => {
      const defaultBlock = (text: string) => ({
        ...block(text),
        text: {
          elements: [
            {
              text_run: {
                content: text,
                text_element_style: {
                  bold: false,
                  italic: false,
                  strikethrough: false,
                  underline: false,
                  inline_code: false
                }
              }
            }
          ],
          style: { align: 1, folded: false }
        }
      });
      const original =
        phase === 'receipt'
          ? evidence()
          : { ...evidence(), block: defaultBlock('Existing paragraph') };
      const snapshot = structuredClone(original);
      const f = fixture(() =>
        phase === 'evidence' ? success() : success(input.text, { block: defaultBlock(input.text) })
      );
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => original
      });
      await expect(adapter.invoke('replace-text-block', input, f.exec)).resolves.toMatchObject({
        ...input,
        outcome: 'updated'
      });
      expect(original).toEqual(snapshot);
      expect(await f.requests[0]!.json()).toEqual({
        update_text_elements: { elements: [{ text_run: { content: input.text } }] }
      });
    }
  );

  it('rejects nondefault and unknown paragraph formatting in evidence and receipts', async () => {
    for (const style of [
      { align: 2 },
      { folded: true },
      { background_color: 'LightGrayBackground' },
      { unknown: false },
      { indentation_level: 'OneLevelIndent' }
    ]) {
      const formatted = { ...block(input.text), text: { ...block(input.text).text, style } };
      const before = fixture(() => success());
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => ({ ...evidence(), block: formatted })
      });
      await expect(adapter.invoke('replace-text-block', input, before.exec)).rejects.toMatchObject({
        code: 'feishu_document_write_denied'
      });
      expect(before.requests).toHaveLength(0);
      const after = fixture(() => success(input.text, { block: formatted }));
      await expect(writer().invoke('replace-text-block', input, after.exec)).rejects.toMatchObject({
        code: 'feishu_write_unconfirmed'
      });
      expect(after.requests).toHaveLength(1);
    }
  });

  it('rejects caller-provided proof, extra changes, invalid resources and excess UTF16 text before authorization', async () => {
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    let calls = 0;
    const adapter = createFeishuDocumentWriter({
      ...binding,
      authorizeTextBlock: async () => {
        calls++;
        return evidence();
      }
    });
    for (const value of [
      { ...input, documentId: '../other' },
      { ...input, blockId: '' },
      { ...input, text: null },
      { ...input, text: '😀'.repeat(50_001) },
      { ...input, documentRevisionId: 12 },
      { ...input, client_token: ledgerKey },
      { ...input, block: block('old') },
      { ...input, title: 'rename document' },
      { ...input, children: [] }
    ])
      await expect(adapter.invoke('replace-text-block', value, f.exec)).rejects.toMatchObject({
        code: 'feishu_invalid_input'
      });
    await expect(adapter.invoke('create-text-block', input, f.exec)).rejects.toMatchObject({
      code: 'feishu_invalid_input'
    });
    expect(calls).toBe(0);
    expect(f.requests).toHaveLength(0);
  });

  it('refuses cross-resource evidence, nontext blocks and every rich-text or comment-bearing shape', async () => {
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    const e = evidence();
    const textRun = { content: 'PRIVATE_EXISTING_BODY' };
    const invalid = [
      null,
      { ...e, documentId: 'other' },
      { ...e, blockId: 'other' },
      { ...e, documentRevisionId: -1 },
      { ...e, block: { ...block('old'), block_id: 'other' } },
      { ...e, block: { ...block('old'), block_type: 3 } },
      { ...e, block: { ...block('old'), comment_ids: ['comment'] } },
      {
        ...e,
        block: { ...block('old'), text: { elements: [{ mention_user: { user_id: 'person' } }] } }
      },
      {
        ...e,
        block: {
          ...block('old'),
          text: { elements: [{ text_run: { ...textRun, comment_ids: ['comment'] } }] }
        }
      },
      {
        ...e,
        block: {
          ...block('old'),
          text: { elements: [{ text_run: { ...textRun, text_element_style: { bold: true } } }] }
        }
      },
      {
        ...e,
        block: {
          ...block('old'),
          text: {
            elements: [
              {
                text_run: {
                  ...textRun,
                  text_element_style: { link: { url: 'https://example.org' } }
                }
              }
            ]
          }
        }
      },
      {
        ...e,
        block: { ...block('old'), text: { elements: [{ text_run: textRun }], style: { align: 2 } } }
      }
    ];
    for (const value of invalid) {
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => value
      });
      const error = await adapter
        .invoke('replace-text-block', input, f.exec)
        .catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'feishu_document_write_denied' });
      expect(String(error)).not.toContain('PRIVATE_EXISTING_BODY');
    }
    expect(f.requests).toHaveLength(0);
  });

  it('requires explicit write identity/source binding, host evidence, and a durable execution token', async () => {
    for (const options of [
      {},
      { ...binding, identity: 'bot' },
      { ...binding, dataClasses: [] },
      { ...binding, dataClasses: ['personal-read'] },
      { ...binding, authorizeTextBlock: undefined }
    ])
      expect(() => createFeishuDocumentWriter(options as never)).toThrow();
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    const { idempotencyKey: omittedKey, ...authority } = f.exec.authority;
    expect(omittedKey).toBeTruthy();
    await expect(
      writer().invoke('replace-text-block', input, {
        ...f.exec,
        authority
      })
    ).rejects.toMatchObject({ code: 'feishu_write_authority_required' });
    expect(f.requests).toHaveLength(0);
    const operation = writer().operations[0]!;
    expect(operation.effect).toBe('external-unknown');
    expect(operation.requiredScopes).toEqual(['docx:document:write_only']);
    expect(operation.dataClasses).toEqual(['personal-write', 'external-write']);
  });

  it('snapshots input and execution token before waiting for host evidence', async () => {
    const pending = deferred<ReturnType<typeof evidence>>();
    const entered = deferred<void>();
    const changed = { ...input };
    const f = fixture(() => success());
    const adapter = createFeishuDocumentWriter({
      ...binding,
      authorizeTextBlock: async () => {
        entered.resolve();
        return pending.promise;
      }
    });
    const invocation = adapter.invoke('replace-text-block', changed, f.exec);
    await entered.promise;
    changed.documentId = 'other-document';
    changed.blockId = 'other-block';
    changed.text = 'DIFFERENT_BODY';
    f.authority.idempotencyKey = 'other-ledger-key';
    pending.resolve(evidence());
    await expect(invocation).resolves.toMatchObject(input);
    expect(new URL(f.requests[0]!.url).searchParams.get('client_token')).toBe(ledgerKey);
    expect(await f.requests[0]!.json()).toEqual({
      update_text_elements: { elements: [{ text_run: { content: input.text } }] }
    });
  });

  it.each(['resolve', 'reject'] as const)(
    'cancels pending host evidence promptly and never resumes a late %s',
    async (late) => {
      const pending = deferred<ReturnType<typeof evidence>>();
      const entered = deferred<void>();
      const f = fixture(() => {
        throw new Error('unexpected send');
      });
      const adapter = createFeishuDocumentWriter({
        ...binding,
        authorizeTextBlock: async () => {
          entered.resolve();
          return pending.promise;
        }
      });
      const invocation = adapter
        .invoke('replace-text-block', input, f.exec)
        .catch((error: unknown) => error);
      await entered.promise;
      f.controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          invocation,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve('still waiting for host'), 250);
          })
        ]);
        expect(result).toMatchObject({ name: 'AbortError' });
      } finally {
        clearTimeout(timer);
        if (late === 'resolve') pending.resolve(evidence());
        else pending.reject(new Error('PRIVATE_LATE_ERROR'));
        await invocation;
      }
      expect(f.requests).toHaveLength(0);
    }
  );

  it('redacts host errors and refuses revoked evidence without sending', async () => {
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    const adapter = createFeishuDocumentWriter({
      ...binding,
      authorizeTextBlock: async () => {
        throw new Error('PRIVATE_EXISTING_BODY');
      }
    });
    const error = await adapter
      .invoke('replace-text-block', input, f.exec)
      .catch((error: unknown) => error);
    expect(error).toMatchObject({ code: 'feishu_document_write_denied' });
    expect(String(error)).not.toContain('PRIVATE_EXISTING_BODY');
    expect(f.requests).toHaveLength(0);
  });

  it('never confirms mismatched block, text, token or malformed/remote errors, and never retries', async () => {
    for (const respond of [
      () => success('different text'),
      () => success(input.text, { block: { ...block(input.text), block_id: 'other' } }),
      () => success(input.text, { block: { ...block(input.text), block_type: 3 } }),
      () => success(input.text, { client_token: 'other-ledger-key' }),
      () => success(input.text, { document_revision_id: -1 }),
      () => Response.json({ code: 999, msg: 'PRIVATE_REMOTE_BODY' }),
      () => new Response('PRIVATE_REMOTE_BODY', { status: 403 }),
      () => new Response('not JSON'),
      () => {
        throw new Error('PRIVATE_REMOTE_BODY');
      }
    ]) {
      const f = fixture(respond);
      const error = await writer()
        .invoke('replace-text-block', input, f.exec)
        .catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(String(error)).not.toContain('PRIVATE_REMOTE_BODY');
      expect(f.requests).toHaveLength(1);
    }
  });

  it('bounds total response bytes and cancels rather than returning partial success', async () => {
    let cancelled = false;
    const f = fixture(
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
    await expect(writer().invoke('replace-text-block', input, f.exec)).rejects.toMatchObject({
      code: 'feishu_write_unconfirmed'
    });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });

  it('cancels a stalled response body and does not acknowledge the write', async () => {
    const reading = deferred<void>();
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull() {
              reading.resolve();
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    const invocation = writer().invoke('replace-text-block', input, f.exec);
    await reading.promise;
    f.controller.abort();
    await expect(invocation).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });

  it.each(['success', 'revoked', 'audit-abort', 'unauthorized'] as const)(
    'uses the real gateway final authority/effect/error boundary (%s)',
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
      const operation = adapter.operations[0]!;
      const service = new EgressService(ctx, {
        auditRequired: true,
        auditSink(entry) {
          if (scenario === 'audit-abort' && entry.outcome === 'response') {
            f.controller.abort();
            throw new Error('PRIVATE_AUDIT_BODY');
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
        operation,
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              prepared = true;
              return {
                async send() {
                  sends++;
                  return scenario === 'unauthorized'
                    ? new Response('PRIVATE_REMOTE_BODY', { status: 401 })
                    : success();
                }
              };
            }
          }
        },
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
        credential: {
          read: async () => {
            if (prepared && scenario === 'revoked') throw new Error('PRIVATE_AUTHORITY_BODY');
            return { token: 'isolated-fixture-token' };
          }
        },
        markEffectStarted: () => {
          effects++;
        }
      });
      try {
        const result = await adapter
          .invoke('replace-text-block', input, { ...f.exec, fetch: gateway })
          .catch((error: unknown) => error);
        if (scenario === 'success') expect(result).toMatchObject({ ...input, outcome: 'updated' });
        else
          expect(result).toMatchObject({
            code: scenario === 'audit-abort' ? 'egress_audit_failed' : 'feishu_write_unconfirmed'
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
