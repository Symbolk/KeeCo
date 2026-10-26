// Explicitly authorized, read-only check against a fresh official CLI login.
// Never reads the desktop client's private cache or prints/stores raw CLI responses.
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { isAbsolute, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const { values } = parseArgs({
  options: {
    cli: { type: 'string' },
    profile: { type: 'string' },
    output: { type: 'string' }
  }
});
if (![values.cli, values.profile, values.output].every((value) => value && isAbsolute(value)))
  throw new Error('Provide absolute --cli, --profile and --output paths.');
const run = promisify(execFile);
const env = {
  ...process.env,
  TZ: 'Asia/Shanghai',
  TMEET_CLI_CONFIG_DIR: join(values.profile, 'auth'),
  TMEET_CLI_DATA_DIR: join(values.profile, 'data')
};
async function invoke(args) {
  try {
    return (await run(values.cli, args, { env, timeout: 60000, maxBuffer: 8 * 1024 * 1024 }))
      .stdout;
  } catch (error) {
    // execFile errors contain stdout/stderr; never forward them to evidence or logs.
    throw new Error(`CLI ${args.slice(0, 2).join(' ')} failed (${error.code ?? 'timeout'}).`, {
      cause: error
    });
  }
}
const report = {
  checkedAt: new Date().toISOString(),
  authenticated: false,
  existingMeetingsReadable: false,
  complete: false,
  scope: 'Pending/in-progress meetings; last seven days of ended meetings only if none pending.',
  meetings: [],
  limitations: [
    'Official list may internally enrich recording/minute data; this check discards those fields.',
    'No meeting creation, update, cancellation, recording download or business database writes.',
    'An empty result does not prove access to existing meetings.'
  ]
};
try {
  report.cliVersion = (await invoke(['--version'])).trim();
  if (report.cliVersion !== 'tmeet version v1.0.19') throw new Error('Unverified CLI version.');
  const status = await invoke(['auth', 'status']);
  report.authenticated = /^Logged in\s*$/m.test(status) && !/RefreshToken:\s*expired/.test(status);
  if (!report.authenticated) throw new Error('Complete official CLI authorization first.');
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 86400000);
  async function list(command, window = []) {
    let token = '';
    const seen = new Set();
    for (let page = 0; page < 10; page++) {
      const args = ['meeting', command, '--format', 'json', '--page-size', '20', ...window];
      if (token) args.push('--page-token', token);
      const response = JSON.parse(await invoke(args));
      const data = response.data;
      if (!data || !Array.isArray(data.meeting_info_list))
        throw new Error('Unrecognized meeting list response.');
      for (const item of data.meeting_info_list) {
        report.meetings.push({
          kind: command === 'list' ? 'pending' : 'ended',
          externalId: typeof item.meeting_id === 'string' ? item.meeting_id : null,
          title: typeof item.subject === 'string' ? item.subject.slice(0, 500) : null,
          startsAt: item.start_time ?? null,
          endsAt: item.end_time ?? null,
          status: typeof item.status === 'string' ? item.status : null,
          hasJoinUrl: typeof item.join_url === 'string' && item.join_url.startsWith('https://')
        });
      }
      token = typeof data.next_page_token === 'string' ? data.next_page_token : '';
      if (!token && data.has_more !== true) return;
      if (!token || seen.has(token)) throw new Error('Incomplete or repeated pagination.');
      seen.add(token);
    }
    throw new Error('Meeting list exceeded ten-page validation limit.');
  }
  await list('list');
  if (!report.meetings.length)
    await list('list-ended', ['--start', start.toISOString(), '--end', end.toISOString()]);
  report.complete = true;
  report.existingMeetingsReadable = report.meetings.length > 0;
} catch (error) {
  report.error = error instanceof Error ? error.message : 'Validation failed.';
  process.exitCode = 1;
} finally {
  await mkdir(values.output, { recursive: true, mode: 0o700 });
  await writeFile(join(values.output, 'report.json'), JSON.stringify(report, null, 2), {
    mode: 0o600
  });
  console.log(JSON.stringify(report));
}
