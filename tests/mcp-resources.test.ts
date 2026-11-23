import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import { connection, httpFixture, invocation, runtime } from './fixtures/mcp-host/helpers.js';

let peer: Awaited<ReturnType<typeof httpFixture>>;
beforeEach(async () => {
  peer = await httpFixture('resources');
});
afterEach(async () => {
  await peer.close();
});

describe('MCP resources', () => {
  it('walks every page of the resource catalog', async () => {
    const client = runtime(connection(peer.url));
    try {
      const resources = await client.listResources(invocation, 'connection');
      expect(resources.map((resource) => resource.uri)).toEqual([
        'fixture://doc/one',
        'fixture://doc/two',
        'fixture://doc/three'
      ]);
      expect(resources[0]).toEqual({
        uri: 'fixture://doc/one',
        name: 'One',
        description: 'first',
        mimeType: 'text/plain'
      });
    } finally {
      await client.close();
    }
  });

  it('lists uri templates', async () => {
    const client = runtime(connection(peer.url));
    try {
      expect(await client.listResourceTemplates(invocation, 'connection')).toEqual([
        {
          uriTemplate: 'fixture://doc/{id}',
          name: 'Doc',
          description: 'by id',
          mimeType: 'text/plain'
        }
      ]);
    } finally {
      await client.close();
    }
  });

  it('reads one resource by uri', async () => {
    const client = runtime(connection(peer.url));
    try {
      expect(await client.readResource(invocation, 'connection', 'fixture://doc/one')).toEqual([
        { uri: 'fixture://doc/one', mimeType: 'text/plain', text: 'resource one' }
      ]);
    } finally {
      await client.close();
    }
  });

  it('refuses an empty or control-character uri before touching the wire', async () => {
    const client = runtime(connection(peer.url));
    try {
      await expect(client.readResource(invocation, 'connection', '')).rejects.toThrow(
        McpBoundaryError
      );
      await expect(
        client.readResource(invocation, 'connection', `fixture://doc/\u0000one`)
      ).rejects.toMatchObject({ code: 'invalid_resource_uri' });
      expect(peer.calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it('caps the catalog at the configured resource limit', async () => {
    const client = runtime(connection(peer.url), { limits: { maxResources: 2 } });
    try {
      await expect(client.listResources(invocation, 'connection')).rejects.toMatchObject({
        code: 'resource_limit'
      });
    } finally {
      await client.close();
    }
  });
});
