/* global AbortSignal */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { definitions } from '../engine/tools.mjs';

for (const component of ['engine', 'browser'])
  test(
    `MCP ${component}: discovery, missing grant and fixed host call`,
    { timeout: 15000 },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'weave-mcp-'));
      const socket = join(directory, 'host.sock');
      const token = 'a'.repeat(64);
      const host = createServer((connection) => {
        let text = '';
        connection.on('data', (bytes) => {
          text += bytes;
        });
        connection.on('end', () => {
          assert.deepEqual(JSON.parse(text), { token });
          connection.end(
            JSON.stringify({ value: { content: [{ type: 'text', text: 'host result' }] } })
          );
        });
      });
      await new Promise((resolve) => host.listen(socket, resolve));
      const child = spawn(
        process.execPath,
        [new URL('../engine/server.mjs', import.meta.url).pathname, component],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );
      const output = createInterface({ input: child.stdout });
      const pending = new Map();
      let next = 1,
        stderr = '';
      child.stderr.on('data', (bytes) => {
        stderr += bytes;
      });
      output.on('line', (line) => {
        const value = JSON.parse(line);
        pending.get(value.id)?.(value);
        pending.delete(value.id);
      });
      const rpc = (method, params) => {
        const id = next++;
        const promise = new Promise((resolve) => pending.set(id, resolve));
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        return Promise.race([
          promise,
          new Promise((_, reject) =>
            AbortSignal.timeout(10000).addEventListener('abort', () =>
              reject(Error('MCP timeout ' + stderr))
            )
          )
        ]);
      };
      try {
        const init = await rpc('initialize', {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'fixture', version: '1' }
        });
        assert.ok(init.result, JSON.stringify(init));
        child.stdin.write(
          JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
        );
        const listed = await rpc('tools/list', {});
        assert.deepEqual(
          listed.result.tools.map((t) => t.name),
          definitions.filter((d) => d[1] === component).map((d) => d[0])
        );
        const name = listed.result.tools[0].name;
        const denied = await rpc('tools/call', { name, arguments: {} });
        assert.ok(denied.error || denied.result?.isError);
        const result = await rpc('tools/call', {
          name,
          arguments: { untrusted: 'ignored' },
          _meta: { 'keeco/app-engine': { socket, token } }
        });
        assert.equal(result.result.content[0].text, 'host result');
      } finally {
        child.kill();
        output.close();
        await new Promise((resolve) => host.close(resolve));
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
