// Protocol-only verification with the real installed runtime. No remote model,
// user credentials, or daily KeeCo database are used. Start the isolated host first.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const evidence = '.local/external-agent-setup-live';
const { origin, dataRoot } = JSON.parse(await readFile(`${evidence}/host.json`, 'utf8'));
const fileScenario = process.argv.find((arg) => arg.startsWith('--file-scenario='))?.split('=')[1];
if (fileScenario)
  assert.ok(['approve', 'reject-write', 'reject-edit', 'cancel-write'].includes(fileScenario));
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const openCode = process.argv.includes('--opencode');
const provider = process.argv.includes('--zcode')
  ? 'zcode'
  : process.argv.includes('--workbuddy')
    ? 'workbuddy'
    : openCode
      ? 'opencode'
      : 'codex';
const chat = provider !== 'codex';
const marker = `KEECO_${provider.toUpperCase()}_OK`;
const report = {
  simulatedProvider: true,
  runtime: openCode ? 'official OpenCode test binary' : `installed ${provider}`,
  requests: [],
  passed: false
};
if (process.argv.includes('--project')) {
  const { projectRoot } = JSON.parse(await readFile(`${evidence}/host.json`, 'utf8'));
  assert.ok(projectRoot.includes('/keeco-agent-login-live-'));
  await rm(join(projectRoot, 'approval-example.ts'), { force: true });
}
let sequence = 0;
let modelStep = 0;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  report.requests.push({ method: req.method, path: req.url?.split('?')[0] });
  if (chat && req.method === 'POST' && req.url === '/v1/chat/completions') {
    let delta = { role: 'assistant', content: marker };
    let finish = 'stop';
    if (fileScenario) {
      const body = JSON.parse(Buffer.concat(chunks));
      report.toolResults ??= [];
      report.toolResults.push(
        ...body.messages.filter((m) => m.role === 'tool').map((m) => m.content)
      );
      const step = ++modelStep;
      const operation =
        step === 1
          ? 'Write'
          : fileScenario === 'reject-write'
            ? null
            : step === 2
              ? 'Read'
              : step === 3
                ? 'Edit'
                : null;
      if (operation) {
        const tool = body.tools.find((tool) => tool.function.name === operation)?.function;
        assert.ok(tool, `${operation} must be exposed`);
        const base = join(dataRoot, 'external-agents', provider, 'workspaces');
        const directories = await readdir(base, { recursive: true, withFileTypes: true }).catch(
          () => []
        );
        // Only the newly created isolated session receives this fixture task.
        const sessions = directories.filter(
          (entry) => entry.isDirectory() && entry.parentPath !== base
        );
        let target = process.argv.includes('--project')
          ? JSON.parse(await readFile(`${evidence}/host.json`, 'utf8')).projectRoot
          : undefined;
        for (const session of sessions) {
          const candidate = join(session.parentPath, session.name);
          if (body.messages.some((message) => JSON.stringify(message).includes(candidate)))
            target = candidate;
        }
        assert.ok(target, 'runtime must declare its isolated session directory');
        const args = { file_path: join(target, 'approval-example.ts') };
        if (operation === 'Write') args.content = 'export const answer = 1;\n';
        if (operation === 'Edit')
          Object.assign(args, { old_string: 'answer = 1', new_string: 'answer = 2' });
        delta = {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `file-fixture-${step}`,
              type: 'function',
              function: { name: operation, arguments: JSON.stringify(args) }
            }
          ]
        };
        finish = 'tool_calls';
      }
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: finish }
    ])
      res.write(
        `data: ${JSON.stringify({ id: `chat_fixture_${++sequence}`, object: 'chat.completion.chunk', model: 'fixture-model', choices: [choice] })}\n\n`
      );
    res.end('data: [DONE]\n\n');
    return;
  }
  if (req.method !== 'POST' || req.url !== '/v1/responses') {
    res.writeHead(404).end();
    return;
  }
  const id = `resp_fixture_${++sequence}`;
  const itemId = `msg_fixture_${sequence}`;
  const text = 'KEECO_CODEX_OK';
  const message = {
    id: itemId,
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }]
  };
  const response = {
    id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model: 'gpt-5.4',
    output: [message],
    usage: {
      input_tokens: 8,
      output_tokens: 8,
      total_tokens: 16,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 0 }
    }
  };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  let eventSequence = 0;
  const event = (type, data) =>
    res.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: eventSequence++, ...data })}\n\n`
    );
  event('response.created', { response: { ...response, status: 'in_progress', output: [] } });
  event('response.output_item.added', {
    output_index: 0,
    item: { ...message, status: 'in_progress', content: [] }
  });
  event('response.content_part.added', {
    item_id: itemId,
    output_index: 0,
    content_index: 0,
    part: { type: 'output_text', text: '', annotations: [] }
  });
  event('response.output_text.delta', {
    item_id: itemId,
    output_index: 0,
    content_index: 0,
    delta: text
  });
  event('response.output_text.done', { item_id: itemId, output_index: 0, content_index: 0, text });
  event('response.content_part.done', {
    item_id: itemId,
    output_index: 0,
    content_index: 0,
    part: message.content[0]
  });
  event('response.output_item.done', { output_index: 0, item: message });
  event('response.completed', { response });
  res.end();
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
try {
  const boot = await fetch(`${origin}/api/v1/auth/local-default`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-keeco-local-bootstrap': '1' },
    body: '{}'
  });
  assert.equal(boot.status, 200);
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const configured = await fetch(`${origin}/api/v1/external-agents/${provider}/setup/connection`, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      authMode: 'api-key',
      model: chat ? 'fixture-model' : 'gpt-5.4',
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      apiKey: 'isolated-nonsecret-wire-fixture'
    })
  });
  assert.equal(configured.status, 200, `${provider} connection configuration`);
  const child = spawn(
    process.execPath,
    [
      'scripts/acceptance/external-agent-tasks-live.mjs',
      `--${provider}-only`,
      '--wire-fixture',
      ...(fileScenario ? [`--file-scenario=${fileScenario}`] : []),
      ...(process.argv.includes('--project') ? ['--project'] : [])
    ],
    { stdio: 'inherit' }
  );
  const timeout = setTimeout(() => child.kill('SIGTERM'), 300_000);
  try {
    const code = await new Promise((done, reject) => {
      child.once('error', reject);
      child.once('exit', done);
    });
    assert.equal(code, 0, 'shared session external delegation');
    assert.ok(
      report.requests.some(
        (item) => item.path === (chat ? '/v1/chat/completions' : '/v1/responses')
      )
    );
    report.passed = true;
  } finally {
    clearTimeout(timeout);
  }
} catch (error) {
  report.failure = String(error);
  process.exitCode = 1;
} finally {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await writeFile(
    `${evidence}/${provider}-installed-wire${fileScenario ? `-${fileScenario}` : ''}.json`,
    JSON.stringify(report, null, 2)
  );
  console.log(JSON.stringify(report));
}
