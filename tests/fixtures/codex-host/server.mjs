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
lines.on('line', (line) => {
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
