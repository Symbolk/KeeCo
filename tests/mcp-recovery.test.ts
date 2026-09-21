import { describe, expect, it } from 'vitest';
import { InMemoryMcpIntentStore } from '@keeco/protocol-mcp';
import { connection, invocation, runtime, httpFixture } from './fixtures/mcp-host/helpers.js';
const call = {
  invocation,
  connectionId: 'connection',
  toolName: 'echo/a:b.c',
  arguments: { value: 'hello' }
};
describe('MCP persistent intent recovery', () => {
  it('eight independent runtime callers share one atomic wire claim and replay terminal result', async () => {
    const peer = await httpFixture();
    const store = new InMemoryMcpIntentStore();
    const clients = Array.from({ length: 8 }, () => runtime(connection(peer.url), { store }));
    try {
      const results = await Promise.all(clients.map((client) => client.call(call)));
      expect(peer.calls).toHaveLength(1);
      expect(results.filter((value) => !value.replay)).toHaveLength(1);
      expect((await clients[1]!.call(call)).record.state).toBe('succeeded');
      expect(peer.calls).toHaveLength(1);
      await expect(clients[0]!.call({ ...call, arguments: { value: 'changed' } })).rejects.toThrow(
        'intent_conflict'
      );
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await peer.close();
    }
  });
  it('same local IDs in distinct tenant/workspace/subject/kind do not collide', async () => {
    const peer = await httpFixture();
    const client = runtime(connection(peer.url));
    try {
      const principals = [
        invocation.principal,
        { ...invocation.principal, tenantId: 'other' },
        { ...invocation.principal, workspaceId: 'other' },
        { ...invocation.principal, subjectId: 'other' },
        { ...invocation.principal, subjectKind: 'service' as const }
      ];
      const results = await Promise.all(
        principals.map((principal) =>
          client.call({ ...call, invocation: { ...invocation, principal } })
        )
      );
      expect(results.every((result) => result.record.state === 'succeeded')).toBe(true);
      expect(new Set(results.map((result) => result.record.id)).size).toBe(5);
      expect(peer.calls).toHaveLength(5);
    } finally {
      await client.close();
      await peer.close();
    }
  });
  it('revocation prevents successful replay and late generation prevents new wire', async () => {
    const peer = await httpFixture();
    let authorized = true;
    const descriptor = connection(peer.url);
    const client = runtime(descriptor, {
      authority: {
        authorize: async ({ invocation: context }) =>
          authorized && context.generation === 1 ? descriptor : null
      }
    });
    try {
      await client.call(call);
      authorized = false;
      await expect(client.call(call)).rejects.toThrow('not_authorized');
      authorized = true;
      await expect(
        client.call({ ...call, invocation: { ...invocation, generation: 2 } })
      ).rejects.toThrow('not_authorized');
      expect(peer.calls).toHaveLength(1);
    } finally {
      await client.close();
      await peer.close();
    }
  });
  it('timeout after wire is unknown, cancellation is only requested and never retransmitted', async () => {
    const peer = await httpFixture();
    const client = runtime(connection(peer.url), { limits: { timeoutMs: 150 } });
    try {
      const input = { ...call, toolName: 'hang', arguments: {} };
      const result = await client.call(input);
      expect(result.record.state).toBe('unknown');
      expect(result.record.cancelRequested).toBe(true);
      const recovered = await client.call(input);
      expect(recovered.replay).toBe(true);
      expect(recovered.record.state).toBe('unknown');
      expect(peer.calls).toHaveLength(1);
    } finally {
      await client.close();
      await peer.close();
    }
  });
  it('same intent connection revision changes conflict before a second side effect', async () => {
    const peer = await httpFixture();
    let revision = 'r1';
    const client = runtime(connection(peer.url), {
      authority: { authorize: async () => ({ ...connection(peer.url), revision }) }
    });
    try {
      await client.call(call);
      revision = 'r2';
      await expect(client.call(call)).rejects.toThrow('intent_conflict');
      expect(peer.calls).toHaveLength(1);
    } finally {
      await client.close();
      await peer.close();
    }
  });
});
