import { memoryPeer } from '../external-memory-peer.mjs';
import { strict as assert } from 'node:assert';

const args = process.argv.slice(2);
const scenario = process.env.KEECO_TEST_SCENARIO;
if (args.includes('--version')) {
  console.log(
    scenario === 'old-version'
      ? '2.1.247 (Claude Code)'
      : scenario === 'future-version'
        ? '3.0.0 (Claude Code)'
        : '2.1.302 (Claude Code)'
  );
} else if (args.includes('auth')) {
  console.log(
    JSON.stringify({
      loggedIn: scenario !== 'logged-out',
      configDirectory:
        scenario === 'wrong-profile' ? '/another/profile' : process.env.CLAUDE_CONFIG_DIR
    })
  );
  process.exitCode = scenario === 'logged-out' ? 1 : 0;
} else {
  for (const flag of [
    '--restricted',
    '--strict-mcp-config',
    '--no-chrome',
    '--disable-slash-commands'
  ])
    assert(args.includes(flag));
  assert(args.includes('--safe-mode') || args.includes('--bare'));
  const argument = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(argument('--permission-mode'), 'dontAsk');
  assert.equal(argument('--permission-prompts'), 'none');
  assert.equal(argument('--setting-sources'), '');
  const memoryServer = JSON.parse(argument('--mcp-config')).mcpServers.keeco_memory;
  if (!memoryServer) assert.equal(argument('--mcp-config'), '{"mcpServers":{}}');
  else assert.equal(memoryServer.headers.Authorization, 'Bearer ${KEECO_MEMORY_TOKEN}');
  assert.equal(argument('--settings'), '{"disableAllHooks":true,"autoMemoryEnabled":false}');
  let prompt = '';
  for await (const chunk of process.stdin) prompt += chunk;
  assert(prompt);
  const session = args.includes('--resume')
    ? argument('--resume')
    : '11111111-1111-4111-8111-111111111111';
  const emit = (value) => console.log(JSON.stringify(value));
  emit({
    type: 'system',
    subtype: 'init',
    session_id: session,
    cwd: process.cwd(),
    tools: scenario === 'bad-tools' ? ['Bash'] : argument('--allowedTools').split(','),
    permissionMode: scenario === 'bad-policy' ? 'bypassPermissions' : 'dontAsk',
    mcp_servers: memoryServer ? [{ name: 'keeco_memory', status: 'connected' }] : [],
    additional_directories: scenario === 'extra-directory' ? ['/tmp'] : [],
    claude_code_version: scenario === 'future-version' ? '3.0.0' : '2.1.302'
  });
  if (scenario === 'crash') process.exit(1);
  if (scenario === 'malformed') console.log('{not-json');
  else if (scenario === 'huge-output') console.log('x'.repeat(2 * 1024 * 1024 + 1));
  else if (scenario === 'hang') setInterval(() => {}, 1000);
  else {
    if (scenario === 'presentation-ui') {
      const assistant = (id, content) =>
        emit({ type: 'assistant', session_id: session, message: { id, content } });
      const result = (id, content) =>
        emit({
          type: 'user',
          session_id: session,
          message: { content: [{ type: 'tool_result', tool_use_id: id, content }] }
        });
      assistant('progress', [{ type: 'text', text: '正在进行隔离验收。' }]);
      assistant('steps', [
        {
          type: 'tool_use',
          id: 'plan',
          name: 'TodoWrite',
          input: {
            todos: [
              { content: '检查消息归并', status: 'completed' },
              { content: '运行隔离测试', status: 'in_progress' }
            ]
          }
        }
      ]);
      assistant('read', [
        { type: 'tool_use', id: 'cmd', name: 'Read', input: { file_path: 'a.ts' } }
      ]);
      await new Promise((done) => setTimeout(done, 2000));
      result('cmd', '隔离测试通过');
      assistant('glob', [
        { type: 'tool_use', id: 'glob', name: 'Glob', input: { pattern: '*.ts' } }
      ]);
      result('glob', 'a.ts');
      assistant('steps-done', [
        {
          type: 'tool_use',
          id: 'plan',
          name: 'TodoWrite',
          input: {
            todos: [
              { content: '检查消息归并', status: 'completed' },
              { content: '运行隔离测试', status: 'completed' }
            ]
          }
        }
      ]);
      result('plan', '工作步骤完成');
      assistant('answer', [{ type: 'text', text: '隔离验收完成，工作步骤和工具活动已保存。' }]);
    }
    if (scenario === 'presentation') {
      assert(args.includes('--include-partial-messages'));
      const stream = (event) => emit({ type: 'stream_event', session_id: session, event });
      stream({ type: 'message_start', message: { id: 'm' } });
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const text of ['正在', '检查'])
        stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
      emit({
        type: 'assistant',
        session_id: session,
        message: {
          id: 'm',
          content: [
            { type: 'text', text: '正在检查' },
            { type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'a.ts' } }
          ]
        }
      });
      await new Promise((done) => setTimeout(done, 250));
      emit({
        type: 'user',
        session_id: session,
        message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: '文件内容' }] }
      });
      emit({
        type: 'assistant',
        session_id: session,
        message: { id: 'answer', content: [{ type: 'text', text: `result: ${prompt}` }] }
      });
    }
    const memoryResult =
      scenario === 'memory'
        ? await memoryPeer(memoryServer.url, process.env.KEECO_MEMORY_TOKEN, prompt)
        : undefined;
    emit({
      type: 'result',
      subtype: 'success',
      is_error: scenario === 'failure',
      session_id: scenario === 'wrong-session' ? '22222222-2222-4222-8222-222222222222' : session,
      result:
        memoryResult ??
        (scenario === 'presentation-ui'
          ? '隔离验收完成，工作步骤和工具活动已保存。'
          : `result: ${prompt}`),
      uuid: '33333333-3333-4333-8333-333333333333'
    });
  }
}
