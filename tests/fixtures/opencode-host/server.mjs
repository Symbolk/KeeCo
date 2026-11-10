import { createInterface } from 'node:readline';
import { strict as assert } from 'node:assert';
const mode = process.env.FIXTURE_MODE ?? '';
const emit = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const result = (id, value) => emit({ id, result: value });
let prompt;
let sessionId = 'external-opencode-session';
const update = (text, session = sessionId) =>
  emit({
    method: 'session/update',
    params: {
      sessionId: session,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
    }
  });
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  if (method === 'initialize') {
    assert.deepEqual(params.clientCapabilities, {});
    result(id, {
      protocolVersion: mode === 'bad-version' ? 99 : 1,
      agentCapabilities: { loadSession: mode !== 'no-load' },
      agentInfo: { name: 'OpenCode', version: '1.19.3' }
    });
  } else if (method === 'session/new') {
    if (mode === 'hang-new') continue;
    assert.equal(params.cwd, process.cwd());
    assert.deepEqual(params.mcpServers, []);
    result(id, { sessionId });
  } else if (method === 'session/load') {
    sessionId = params.sessionId;
    update('old history must not become current output');
    result(id, {});
  } else if (method === 'session/prompt') {
    prompt = id;
    if (mode === 'crash') process.exit(3);
    if (mode === 'malformed') {
      process.stdout.write('invalid-json\n');
      continue;
    }
    if (mode === 'huge') {
      update('x'.repeat(1024 * 1024 + 1));
      continue;
    }
    if (mode === 'hang' || mode === 'cancel') {
      update('started');
      continue;
    }
    if (mode === 'permission') {
      emit({
        id: 'permission',
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'external-tool', title: 'write outside workspace', kind: 'edit' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
        }
      });
      continue;
    }
    if (mode === 'presentation') {
      const activity = (update) =>
        emit({ method: 'session/update', params: { sessionId, update } });
      update('正在');
      update('检查');
      activity({
        sessionUpdate: 'plan',
        entries: [{ content: '检查文件', priority: 'medium', status: 'in_progress' }]
      });
      activity({
        sessionUpdate: 'tool_call',
        toolCallId: 'read',
        title: '读取',
        kind: 'read',
        rawInput: { path: 'a.ts' }
      });
      await new Promise((done) => setTimeout(done, 250));
      activity({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'read',
        status: 'completed',
        rawOutput: '文件内容'
      });
      activity({
        sessionUpdate: 'plan',
        entries: [{ content: '检查文件', priority: 'medium', status: 'completed' }]
      });
    }
    update('unrelated output', 'unowned-session');
    update(`result: ${params.prompt[0].text}`);
    result(id, { stopReason: mode === 'refusal' ? 'refusal' : 'end_turn' });
  } else if (method === 'session/cancel' && mode === 'cancel') {
    result(prompt, { stopReason: 'cancelled' });
  } else if (id === 'permission') {
    assert.equal(message.result.outcome.outcome, 'cancelled');
    update('permission denied');
    result(prompt, { stopReason: 'end_turn' });
  }
}
