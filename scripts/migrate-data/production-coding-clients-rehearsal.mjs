import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';

const [directory] = process.argv.slice(2);
if (!directory) throw Error('Private rehearsal directory required');
const { token } = JSON.parse(await readFile(resolve(directory, 'cli-credentials.json'), 'utf8'));
const cwd = resolve(directory, 'client-work');
await mkdir(cwd, { recursive: true, mode: 0o700 });
const results = [];
// Credentials stay in child environments and private diagnostics. Neither
// user configuration nor a user's existing chat/session is changed.
const run = async (name, binary, args, env) => {
  const result = await new Promise((done) => {
    const child = spawn(binary, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const output = [];
    const errors = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, 180000);
    child.once('error', () => {
      clearTimeout(timeout);
      done({ code: null, timedOut: false, output: '', errors: 'client_unavailable' });
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      done({
        code,
        timedOut,
        output: Buffer.concat(output).toString(),
        errors: Buffer.concat(errors).toString()
      });
    });
  });
  // Redact even private logs as a defense against verbose client diagnostics.
  const text = (result.output + '\n' + result.errors).replaceAll(token, '[REDACTED]');
  await writeFile(resolve(directory, `${name}-client.log`), text, { mode: 0o600 });
  results.push({
    client: name,
    exitCode: result.code,
    timedOut: result.timedOut,
    markerReceived: result.output.includes('KEECO_MIGRATION_OK')
  });
};
const prompt =
  'This is a migration connectivity check. Do not call tools. Reply with exactly KEECO_MIGRATION_OK.';
await run(
  'codex',
  '/usr/local/bin/codex',
  [
    'exec',
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--json',
    '-m',
    'sophnet/gpt-5.3-codex',
    '-c',
    'model_provider="rehearsal"',
    '-c',
    'model_providers.rehearsal.name="KeeCo rehearsal"',
    '-c',
    'model_providers.rehearsal.base_url="http://127.0.0.1:14310/api/gateway/v1"',
    '-c',
    'model_providers.rehearsal.env_key="KEECO_REHEARSAL_KEY"',
    '-c',
    'model_providers.rehearsal.wire_api="responses"',
    '-c',
    'model_providers.rehearsal.requires_openai_auth=false',
    prompt
  ],
  { KEECO_REHEARSAL_KEY: token, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
);
await run(
  'claude',
  '/usr/local/bin/claude',
  [
    '--bare',
    '--setting-sources',
    '',
    '--print',
    '--no-session-persistence',
    '--tools',
    '',
    '--model',
    'sophnet/claude-sonnet-4-6',
    '--output-format',
    'json',
    prompt
  ],
  {
    ANTHROPIC_API_KEY: token,
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:14310/api/gateway/anthropic',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost'
  }
);
const report = {
  passed: results.every((r) => r.exitCode === 0 && !r.timedOut && r.markerReceived),
  results
};
await writeFile(
  resolve(directory, 'coding-clients-proof.json'),
  JSON.stringify(report, null, 2) + '\n',
  { mode: 0o600 }
);
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
