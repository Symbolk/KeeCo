import { describe, expect, it, vi } from 'vitest';
import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import type { CoreMemoryDocumentView } from '@keeco/memory';
import {
  readAgentMemory,
  type AgentMemoryContexts,
  type AgentMemorySource
} from '@keeco/execution-plane';

const principal: ExecutionPrincipal = {
  tenantId: 'tenant',
  workspaceId: 'workspace',
  subject: { kind: 'user', id: 'user' },
  source: 'http-session',
  delegatedBy: null
};
const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
const view = (layer: 'tenant' | 'user', available: boolean): CoreMemoryDocumentView => ({
  layer,
  canEditText: false,
  canViewPrivate: true,
  canEditPrivate: false,
  privateAvailableToAgents: available,
  document: {
    entityId: layer,
    entityType: layer,
    label: layer,
    createdBy: 'user',
    memory: { text: `${layer} public`, private: `${layer} private`, revision: 2 }
  }
});
function memory() {
  const source: AgentMemorySource = {
    selfMemory: vi.fn(async () => ({
      tenant: view('tenant', false),
      user: view('user', true),
      teams: []
    })),
    recallCoreMemory: vi.fn(async (_actor, id) => `collaboration memory for ${id}`)
  };
  return source;
}

describe('native memory context authority', () => {
  it('uses agent access to private memory, independently of the human view permission', async () => {
    const result = await readAgentMemory(memory(), { principal, scope });
    expect(result).toContain('user private');
    expect(result).toContain('tenant public');
    expect(result).not.toContain('tenant private');
  });

  it('uses the canonical Session memory authority for a Session run', async () => {
    const source = memory();
    await readAgentMemory(source, { principal, scope, sessionId: 'session-1' });
    expect(source.recallCoreMemory).toHaveBeenCalledWith(
      { tenantId: 'tenant', userId: 'user' },
      'session-1'
    );
    expect(source.selfMemory).not.toHaveBeenCalled();
  });

  it('resolves an outer run into its collaboration before calling the membership authority', async () => {
    const source = memory();
    const contexts: AgentMemoryContexts = {
      getOuterRun: vi.fn<AgentMemoryContexts['getOuterRun']>(async () => ({
        ...scope,
        collaborationId: 'space',
        principal: { subjectKind: 'user', subjectId: 'user', source: 'http-session' }
      }))
    };
    const result = await readAgentMemory(
      source,
      { principal, scope, reference: { kind: 'collaboration', id: 'outer-run', digest: 'sealed' } },
      contexts
    );
    expect(result).toBe('collaboration memory for space');
    expect(contexts.getOuterRun).toHaveBeenCalledWith('outer-run');
    expect(source.recallCoreMemory).toHaveBeenCalledWith(
      { tenantId: 'tenant', userId: 'user' },
      'space'
    );
    expect(source.selfMemory).not.toHaveBeenCalled();
  });

  it('refuses a foreign outer run without reading its memory', async () => {
    const source = memory();
    const contexts: AgentMemoryContexts = {
      async getOuterRun() {
        return { ...scope, tenantId: 'foreign', collaborationId: 'space', principal: null };
      }
    };
    await expect(
      readAgentMemory(
        source,
        {
          principal,
          scope,
          reference: { kind: 'collaboration', id: 'foreign-run', digest: 'sealed' }
        },
        contexts
      )
    ).rejects.toThrow('owner mismatch');
    expect(source.recallCoreMemory).not.toHaveBeenCalled();
    expect(source.selfMemory).not.toHaveBeenCalled();
  });

  it('refuses revoked membership instead of falling back to a broader self-memory snapshot', async () => {
    const source = memory();
    source.recallCoreMemory = vi.fn(async () => {
      throw new Error('membership revoked');
    });
    const contexts: AgentMemoryContexts = {
      async getOuterRun() {
        return {
          ...scope,
          collaborationId: 'space',
          principal: { subjectKind: 'user', subjectId: 'user', source: 'http-session' }
        };
      }
    };
    await expect(
      readAgentMemory(
        source,
        { principal, scope, reference: { kind: 'collaboration', id: 'outer', digest: 'sealed' } },
        contexts
      )
    ).rejects.toThrow('membership revoked');
    expect(source.selfMemory).not.toHaveBeenCalled();
  });
});
