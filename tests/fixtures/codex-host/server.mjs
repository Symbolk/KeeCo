import { memoryPeer } from '../external-memory-peer.mjs';
import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin });
let initialized = false;
let ready = false;
let scenario = '';
let turnId = 'external-turn-1';
let turnCounter = 0;
const threadId = 'external-thread-1';
const write = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const reply = (id, result) => write({ id, result });
function complete(status = 'completed') {
  write({
    method: 'item/completed',
    params: {
      threadId,
      turnId,
      item: { id: 'message-1', type: 'agentMessage', text: 'isolated result' }
    }
  });
  write({
    method: 'turn/completed',
    params: { threadId, turn: { id: turnId, status, items: [] } }
  });
}
const overrides = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((x) => x.startsWith('mcp_servers.keeco_workspace.'))
    .map((x) => {
      const at = x.indexOf('=');
      return [x.slice(0, at), JSON.parse(x.slice(at + 1))];
    })
);
lines.on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') {
    initialized = true;
    reply(m.id, { userAgent: 'codex-fixture/1' });
  } else if (m.method === 'initialized') {
    ready = initialized;
  } else if (!ready) {
    write({ id: m.id, error: { code: -32600, message: 'handshake required' } });
  } else if (m.method === 'account/read') {
    reply(m.id, { account: { type: 'chatgpt' } });
  } else if (m.method === 'config/read') {
    reply(m.id, { config: {} });
  } else if (m.method === 'mcpServerStatus/list') {
    reply(m.id, {
      data: [
        {
          name: 'keeco_workspace',
          runtimeStatus: 'ready',
          tools: Object.fromEntries(
            (overrides['mcp_servers.keeco_workspace.enabled_tools'] ?? []).map((name) => [
              name,
              { name }
            ])
          )
        }
      ]
    });
  } else if (m.method === 'model/list') {
    reply(m.id, {
      data: [
        { id: 'presentation', model: 'presentation', displayName: '隔离协议验收', isDefault: true }
      ]
    });
  } else if (m.method === 'thread/start' || m.method === 'thread/resume') {
    scenario = m.params.model ?? '';
    reply(m.id, {
      thread: { id: threadId },
      cwd: m.params.cwd,
      approvalPolicy: m.params.approvalPolicy,
      sandbox: {
        type:
          scenario === 'unsafe'
            ? 'dangerFullAccess'
            : m.params.sandbox === 'workspace-write'
              ? 'workspaceWrite'
              : 'readOnly',
        networkAccess: false
      }
    });
  } else if (m.method === 'turn/start') {
    turnId = `external-turn-${++turnCounter}`;
    if (process.env.KEECO_TEST_SCENARIO === 'memory') {
      reply(m.id, { turn: { id: turnId, status: 'inProgress' } });
      try {
        const text = await memoryPeer(
          overrides['mcp_servers.keeco_workspace.url'],
          process.env.KEECO_WORKSPACE_TOKEN,
          JSON.stringify(m.params.input)
        );
        write({
          method: 'item/completed',
          params: {
            threadId,
            turnId,
            item: { id: 'memory-result', type: 'agentMessage', phase: 'final_answer', text }
          }
        });
        write({
          method: 'turn/completed',
          params: { threadId, turn: { id: turnId, status: 'completed', items: [] } }
        });
      } catch (error) {
        process.stderr.write(String(error));
        process.exit(1);
      }
      return;
    }
    if (scenario.startsWith('presentation')) {
      turnId = `presentation-${Date.now()}`;
      const turn = turnId;
      const send = (method, params) =>
        write({ method, params: { threadId, turnId: turn, ...params } });
      send('item/completed', {
        item: {
          id: 'echo-input',
          type: 'userMessage',
          content: [{ type: 'text', text: 'user input echo' }]
        }
      });
      send('item/started', {
        item: { id: 'commentary', type: 'agentMessage', phase: 'commentary', text: '' }
      });
      reply(m.id, { turn: { id: turn, status: 'inProgress' } });
      send('item/agentMessage/delta', { itemId: 'commentary', delta: '正在检查' });
      setTimeout(() => {
        send('item/agentMessage/delta', { itemId: 'commentary', delta: '项目约束。' });
        send('item/completed', {
          item: {
            id: 'commentary',
            type: 'agentMessage',
            phase: 'commentary',
            text: '正在检查项目约束。'
          }
        });
        send('turn/plan/updated', {
          explanation: '本轮工作步骤',
          plan: [
            { step: '检查项目约束', status: 'completed' },
            { step: '运行隔离测试', status: 'inProgress' }
          ]
        });
        send('item/started', {
          item: {
            id: 'cmd',
            type: 'commandExecution',
            command: 'npm test -- isolated',
            status: 'inProgress'
          }
        });
        send('item/commandExecution/outputDelta', { itemId: 'cmd', delta: '正在运行隔离测试\n' });
        if (scenario === 'presentation-crash') setTimeout(() => process.exit(1), 300);
      }, 400);
      if (scenario !== 'presentation') return;
      setTimeout(() => {
        send('item/completed', {
          item: {
            id: 'cmd',
            type: 'commandExecution',
            command: 'npm test -- isolated',
            exitCode: 0,
            aggregatedOutput: '隔离测试通过'
          }
        });
        send('item/completed', {
          item: {
            id: 'file',
            type: 'fileChange',
            status: 'completed',
            changes: [{ path: 'example.ts', diff: '+ const ok = true;' }]
          }
        });
        send('item/completed', {
          item: {
            id: 'mcp',
            type: 'mcpToolCall',
            server: 'fixture',
            tool: 'inspect',
            arguments: { path: 'example.ts' },
            result: { content: [{ type: 'text', text: '检查完成' }] }
          }
        });
        send('turn/plan/updated', {
          explanation: '本轮工作步骤',
          plan: [
            { step: '检查项目约束', status: 'completed' },
            { step: '运行隔离测试', status: 'completed' }
          ]
        });
        send('item/started', {
          item: { id: 'final', type: 'agentMessage', phase: 'final_answer', text: '' }
        });
        send('item/agentMessage/delta', { itemId: 'final', delta: '隔离验收' });
      }, 5000);
      setTimeout(() => {
        const item = {
          id: 'final',
          type: 'agentMessage',
          phase: 'final_answer',
          text: '隔离验收完成，工作步骤和工具活动已保存。'
        };
        send('item/completed', { item });
        send('item/completed', { item });
        send('item/agentMessage/delta', { itemId: 'final', delta: '不应重复' });
        send('turn/completed', { turn: { id: turn, status: 'completed', items: [] } });
      }, 6500);
      return;
    }
    // A notification can arrive before the request ACK.
    if (scenario === 'early') complete();
    reply(m.id, { turn: { id: turnId, status: 'inProgress' } });
    if (scenario === 'crash') process.exit(1);
    else if (scenario === 'hang' || scenario === 'cancel-unconfirmed') return;
    else if (scenario === 'approval') {
      write({
        id: 'approval-1',
        method: 'item/commandExecution/requestApproval',
        params: { threadId, turnId, command: 'privileged' }
      });
    } else if (scenario === 'malformed') process.stdout.write('not json\n');
    else if (scenario !== 'early') complete();
  } else if (m.id === 'approval-1') {
    complete(m.result?.decision === 'decline' ? 'completed' : 'failed');
  } else if (m.method === 'turn/interrupt') {
    reply(m.id, {});
    if (scenario !== 'cancel-unconfirmed') complete('interrupted');
  } else if (m.method === 'thread/read') {
    reply(m.id, {
      thread: {
        id: m.params.threadId,
        turns: [
          {
            id: 'external-turn-1',
            status: 'completed',
            items: [{ id: 'message-1', type: 'agentMessage', text: 'reconciled result' }]
          }
        ]
      }
    });
  } else {
    write({ id: m.id, error: { code: -32601, message: 'not supported' } });
  }
});
