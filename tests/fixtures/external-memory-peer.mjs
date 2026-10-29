// Explicit protocol fixture: exercises real MCP/approval/storage, never a real model.
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export async function memoryPeer(url, token, prompt) {
  const client = new Client({ name: 'isolated-memory-peer', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } }
    })
  );
  try {
    const tools = (await client.listTools()).tools.map((x) => x.name);
    assert(tools.includes('read_memory') && tools.includes('write_memory'));
    assert.equal(
      (
        await client.callTool({
          name: 'read_memory',
          arguments: { scope: 'personal', accountId: 'forged' }
        })
      ).isError,
      true
    );
    assert.equal(
      (
        await client.callTool({
          name: 'write_memory',
          arguments: {
            scope: 'personal',
            text: 'unread',
            expectedRevision: 0,
            requestKey: 'unread-write'
          }
        })
      ).isError,
      true
    );
    const read = await client.callTool({ name: 'read_memory', arguments: { scope: 'personal' } });
    if (prompt.includes('DENY')) {
      assert.equal(read.isError, true);
      return '读取已被拒绝，未取得记忆正文。';
    }
    assert.notEqual(read.isError, true, JSON.stringify(read));
    const document = JSON.parse(read.content[0].text);
    assert.equal(document.trust, 'reference');
    if (!prompt.includes('WRITE')) return `共享记忆：${document.text}`;
    const args = {
      scope: 'personal',
      text: document.text + '\n跨智能体协作约定：先运行检查，再汇报结果。',
      expectedRevision: document.revision,
      requestKey: 'shared-agreement'
    };
    const saved = await client.callTool({ name: 'write_memory', arguments: args });
    if (prompt.includes('CONFLICT')) {
      assert.equal(saved.isError, true);
      return '记忆版本冲突，未覆盖其他更新。';
    }
    assert.notEqual(saved.isError, true, JSON.stringify(saved));
    const receipt = JSON.parse(saved.content[0].text);
    assert.equal(receipt.saved, true);
    assert.equal(receipt.revision, document.revision + 1);
    const duplicate = await client.callTool({ name: 'write_memory', arguments: args });
    assert.notEqual(duplicate.isError, true);
    assert.equal(JSON.parse(duplicate.content[0].text).revision, receipt.revision);
    assert.equal(JSON.parse(duplicate.content[0].text).replayed, true);
    return `共享记忆已保存，版本 ${receipt.revision}。`;
  } finally {
    await client.close();
  }
}
