import { describe, it, expect } from 'vitest';
import {
  connection,
  invocation,
  runtime,
  httpFixture,
  childHost
} from '../fixtures/mcp-host/helpers.js';

describe('official MCP 2.0.0 peer interoperability', () => {
  for (const profile of ['2026-07-28', '2025-11-25', '2025-06-18'] as const) {
    it(`HTTP ${profile} pin and arbitrary JSON structured output`, async () => {
      const peer = await httpFixture();
      const client = runtime({ ...connection(peer.url), profile });
      try {
        const result = await client.call({
          invocation,
          connectionId: 'connection',
          toolName: 'echo/a:b.c',
          arguments: { value: 'hello' }
        });
        expect(result.record.state).toBe('succeeded');
        expect(result.record.result).toMatchObject({
          structuredContent: profile === '2026-07-28' ? 42 : { value: 42 }
        });
        expect(peer.calls).toHaveLength(1);
        expect(peer.wire[0]!.body.method).toBe(
          profile === '2026-07-28' ? 'server/discover' : 'initialize'
        );
        const call = peer.wire.find((entry) => entry.body.method === 'tools/call')!;
        expect(call.headers['mcp-protocol-version']).toBe(profile);
        expect(Number(call.headers['content-length'])).toBeGreaterThan(0);
        expect(result.record.wireRequestIds).toEqual([call.body.id]);
        if (profile === '2026-07-28')
          expect(call.body).toMatchObject({
            params: { _meta: { 'io.modelcontextprotocol/protocolVersion': profile } }
          });
      } finally {
        await client.close();
        await peer.close();
      }
    });
    it(`stdio ${profile} uses one approved child, closes actual pipes and exit`, async () => {
      const owned = childHost();
      const client = runtime(
        {
          ...connection('http://unused'),
          profile,
          transport: {
            kind: 'stdio',
            executableId: 'fixture',
            isolationProfile: 'trusted-first-party-test'
          }
        },
        { host: owned.host }
      );
      try {
        const result = await client.call({
          invocation,
          connectionId: 'connection',
          toolName: 'echo/a:b.c',
          arguments: { value: 'child' }
        });
        expect(result.record.state).toBe('succeeded');
        expect(owned.spawned).toBe(1);
        expect(owned.exited).toBe(1);
        expect(owned.wire[0]!.method).toBe(
          profile === '2026-07-28' ? 'server/discover' : 'initialize'
        );
      } finally {
        await client.close();
      }
    });
  }
});

it('modern pin never silently falls back against a legacy-only stdio peer', async () => {
  const owned = childHost('legacy-only');
  const client = runtime(
    {
      ...connection('http://unused'),
      transport: { kind: 'stdio', executableId: 'fixture', isolationProfile: 'first-party' }
    },
    { host: owned.host }
  );
  try {
    await expect(client.listTools(invocation, 'connection')).rejects.toThrow('connect_failed');
    expect(owned.spawned).toBe(1);
    expect(owned.exited).toBe(1);
    expect(owned.wire.map((entry) => entry.method)).not.toContain('initialize');
  } finally {
    await client.close();
  }
});

it('official modern endpoint rejects tampered header/body claims and malformed envelope', async () => {
  const peer = await httpFixture();
  const client = runtime(connection(peer.url));
  try {
    await client.listTools(invocation, 'connection');
    const original = peer.wire.find((entry) => entry.body.method === 'tools/list')!;
    const headers = Object.fromEntries(
      Object.entries(original.headers).flatMap(([key, value]) =>
        key === 'transfer-encoding' ||
        key === 'connection' ||
        key === 'content-length' ||
        key === 'host' ||
        value === undefined
          ? []
          : [[key, Array.isArray(value) ? value.join(',') : value]]
      )
    );
    for (const tamper of ['header', 'envelope']) {
      const body = structuredClone(original.body);
      if (tamper === 'envelope')
        Object.assign(body, {
          params: { cursor: '', _meta: { 'io.modelcontextprotocol/protocolVersion': 42 } }
        });
      const response = await fetch(peer.url, {
        method: 'POST',
        headers: {
          ...headers,
          ...(tamper === 'header' ? { 'mcp-protocol-version': '2025-11-25' } : {})
        },
        body: JSON.stringify(body)
      });
      const text = await response.text();
      expect(text).toContain('error');
      expect(text).not.toContain('echo/a:b.c');
    }
  } finally {
    await client.close();
    await peer.close();
  }
});
