/** Run the shipped Office writing briefs against an explicitly configured real
 * provider. Every child owns disposable storage, cookies and attachments.
 * Evidence is private; a structural pass still requires rendered content review.
 * Usage: node scripts/acceptance/office-catalog-real-model.mjs <evidence-dir> [case-id...]
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, open } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { acceptancePath } from './acceptance-location.mjs';
acceptancePath();
if (!process.env.ACCEPTANCE_MODEL_ID)
  throw new Error('Select an actual configured ACCEPTANCE_MODEL_ID');
const [destination, ...requested] = process.argv.slice(2);
if (!destination) throw new Error('An explicit private evidence directory is required');
const root = resolve(destination);
await mkdir(root, { recursive: true });
const runner = 'scripts/acceptance/office-skill-real-model.ts';
const capture = await new Promise((done, reject) => {
  const child = spawn(process.execPath, ['--import', 'tsx', runner, '--list'], {
    stdio: ['ignore', 'pipe', 'inherit']
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.on('error', reject);
  child.on('exit', (code) =>
    code === 0 ? done(output) : reject(new Error('Office case discovery failed'))
  );
});
const catalog = JSON.parse(capture);
if (requested.some((id) => !catalog.some((row) => row.id === id)))
  throw new Error('Unknown Office acceptance case');
const queue = catalog.filter((row) => !requested.length || requested.includes(row.id));
await writeFile(join(root, 'catalog.json'), JSON.stringify(queue, null, 2));
const results = [];
const parallelism = Number(process.env.OFFICE_ACCEPTANCE_WORKERS ?? 2);
if (!Number.isInteger(parallelism) || parallelism < 1 || parallelism > 4)
  throw new Error('Office acceptance workers must be 1–4');
async function worker() {
  while (queue.length) {
    const item = queue.shift();
    const directory = join(root, item.id);
    await mkdir(directory, { recursive: true });
    const log = await open(join(directory, 'process.log'), 'w');
    console.log('START', item.id, new Date().toISOString());
    const code = await new Promise((done, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', runner, directory, item.id], {
        stdio: ['ignore', log.fd, log.fd]
      });
      child.on('error', reject);
      child.on('exit', done);
    });
    await log.close();
    let report;
    try {
      report = JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'));
    } catch {
      report = { passed: false, failure: `runner_exit_${code}` };
    }
    results.push({
      ...item,
      structuralPass: report.passed === true,
      realModel: report.realModel === true,
      failure: report.failure,
      structureFailures: report.structureFailures,
      modelCalls: report.modelCalls,
      documentTaskApprovals: report.documentTaskApprovals,
      selectedSkills: report.selectedSkills,
      evidence: directory,
      visualReview: 'pending'
    });
    await writeFile(join(root, 'results.json'), JSON.stringify(results, null, 2));
    console.log('END', item.id, code, new Date().toISOString());
  }
}
await Promise.all(Array.from({ length: parallelism }, () => worker()));
if (results.some((row) => !row.structuralPass)) process.exitCode = 1;
