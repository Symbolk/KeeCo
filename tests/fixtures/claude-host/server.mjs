import { strict as assert } from 'node:assert';

const args = process.argv.slice(2);
const scenario = process.env.KEECO_TEST_SCENARIO;
if (args.includes('--version')) {
  console.log(scenario === 'old-version' ? '2.1.247 (Claude Code)' : scenario === 'future-version' ? '3.0.0 (Claude Code)' : '2.1.302 (Claude Code)');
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
    '--safe-mode',
    '--restricted',
    '--strict-mcp-config',
    '--no-chrome',
    '--disable-slash-commands'
  ])
    assert(args.includes(flag));
  const argument = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(argument('--permission-mode'), 'dontAsk');
  assert.equal(argument('--permission-prompts'), 'none');
  assert.equal(argument('--setting-sources'), '');
  assert.equal(argument('--mcp-config'), '{"mcpServers":{}}');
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
    tools: scenario === 'bad-tools' ? ['Bash'] : argument('--tools').split(','),
    permissionMode: scenario === 'bad-policy' ? 'bypassPermissions' : 'dontAsk',
    mcp_servers: [],
    additional_directories: scenario === 'extra-directory' ? ['/tmp'] : [],
    claude_code_version: scenario === 'future-version' ? '3.0.0' : '2.1.302'
  });
  if (scenario === 'crash') process.exit(1);
  if (scenario === 'malformed') console.log('{not-json');
  else if (scenario === 'huge-output') console.log('x'.repeat(2 * 1024 * 1024 + 1));
  else if (scenario === 'hang') setInterval(() => {}, 1000);
  else {
    emit({
      type: 'result',
      subtype: 'success',
      is_error: scenario === 'failure',
      session_id: scenario === 'wrong-session' ? '22222222-2222-4222-8222-222222222222' : session,
      result: `result: ${prompt}`,
      uuid: '33333333-3333-4333-8333-333333333333'
    });
  }
}
