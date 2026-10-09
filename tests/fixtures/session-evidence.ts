import { vi } from 'vitest';
import { InMemorySessionStore, createMemorySessionCore } from '@keeco/session';
import {
  sessionToolEvidence,
  type RunRecord,
  type RunHistorySource,
  type ExecutionPrincipal,
  type SessionToolEvidence
} from '@keeco/agent-runtime';
import { SessionEvidenceReader } from '@keeco/execution-plane';

export async function evidenceFixture(argumentText = 'new body') {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const scope = { tenantId: 'tenant' };
  await store.createSession({
    sessionId: 'session',
    tenantId: 'tenant',
    workspaceId: 'workspace',
    ownerType: 'human',
    ownerId: 'owner',
    title: 'test',
    now: new Date(0)
  });
  const principal: ExecutionPrincipal = {
    ...scope,
    workspaceId: 'workspace',
    subject: { kind: 'user', id: 'owner' },
    source: 'http-session',
    delegatedBy: null
  };
  const trace = {
    runId: 'previous',
    callId: 'receipt',
    tool: 'session.office',
    outcome: 'succeeded',
    result: {
      documentId: 'document',
      version: 2,
      digest: 'a'.repeat(64),
      format: 'docx',
      sourceName: '文档.docx',
      metadata: {
        text: '正文😀'.repeat(2000),
        inspect: { blocks: ['old body'] },
        changedBlocks: ['p1'],
        warning: 'verify layout'
      }
    },
    invocation: {
      id: 'provider-call',
      name: 'session.office',
      arguments: JSON.stringify({
        operation: 'transact',
        arguments: {
          documentId: 'document',
          baseVersion: 1,
          baseDigest: 'b'.repeat(64),
          commands: [{ type: 'setTextBody', blockId: 'p1', text: argumentText }]
        }
      })
    }
  };
  const section = {
    role: 'notice' as const,
    inputId: null,
    text: JSON.stringify({ traceReference: 'call:previous:receipt', trace, truncated: false })
  };
  const run = {
    id: 'current',
    tenantId: 'tenant',
    workspaceId: 'workspace',
    binding: { principal, tools: [{ capability: 'session.office' }] },
    input: {
      principal,
      sessionContext: {
        sessionId: 'session',
        sourceInputSeq: 0,
        policyRevision: 0,
        digest: 'snapshot',
        sections: [section]
      }
    }
  } as unknown as RunRecord;
  const evidence = sessionToolEvidence([section])[0]!;
  const fold = {
    itemId: evidence.reference,
    kind: 'call' as const,
    parentItemId: null,
    audience: 'members' as const,
    throughSeq: 0,
    payload: {
      kind: 'tool',
      runId: trace.runId,
      callId: trace.callId,
      tool: trace.tool,
      sourceInputSeq: 1
    },
    now: new Date(0)
  };
  await store.foldItemEvent(scope, 'session', fold);
  const getCall = vi.fn(async () => structuredClone(trace) as unknown | null);
  const authorizeSource = vi.fn<
    (run: RunHistorySource, evidence: SessionToolEvidence) => Promise<boolean | 'unsupported'>
  >(async () => true);
  const messages = {
    createContextReader: vi.fn(() => ({ getCall, getMessage: async () => null }))
  };
  const reader = new SessionEvidenceReader({
    store,
    messages,
    authorizeSources: async (run, entries) =>
      Promise.all(entries.map((entry) => authorizeSource(run, entry)))
  });
  return {
    core,
    store,
    scope,
    run,
    trace,
    section,
    evidence,
    fold,
    getCall,
    authorizeSource,
    messages,
    reader
  };
}
