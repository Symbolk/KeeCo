import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { probePlatformIsolation } from '@keeco/agent-runtime';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  AppWeaveWorkspace,
  redactMaterial
} from '../packages/plugins/src/modules/appweave-mcp/host/workspace.js';

const seatbelt = probePlatformIsolation().osIsolation;
const dockerHost =
  process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
const canExecute =
  seatbelt ||
  spawnSync('docker', ['--host', dockerHost, 'image', 'inspect', 'keeco-project-runtime:local'], {
    stdio: 'ignore',
    timeout: 3000
  }).status === 0;
const isolated = it.runIf(canExecute);

it.runIf(!canExecute)(
  'reports the missing offline runtime when no sandbox is installed',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-weave-unavailable-'));
    try {
      const task = 'logs/05-skills/tx/llm/skill-gen';
      await mkdir(join(root, task), { recursive: true });
      await writeFile(join(root, task, 'validate.mjs'), "console.log('validator started');");
      expect(await new AppWeaveWorkspace(root).execute(task, 'validate_task')).toMatchObject({
        exitCode: -1,
        stdout: '',
        executionError: expect.stringContaining('Docker')
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('preserves credential-free authorization scheme literals when reading generated source', () => {
  const source = 'headers: { "authorization": "Bearer " + token }';
  expect(redactMaterial(source)).toBe(source);
  expect(redactMaterial('headers: { "authorization": "Bearer actual-secret" }')).not.toContain(
    'actual-secret'
  );
  expect(redactMaterial('{"auth_token":"actual-secret"}')).not.toContain('actual-secret');
  expect(redactMaterial('{"password":"Bearer "}')).toBe('{"password":"[REDACTED]"}');
});

it('reads paged material, writes only outputs, and refuses traversal and linked files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-weave-files-'));
  try {
    const workspace = new AppWeaveWorkspace(root);
    const task = 'logs/05-skills/tx/llm/skill-gen';
    await mkdir(join(root, task, 'templates'), { recursive: true });
    await writeFile(
      join(root, task, 'TASK.md'),
      'x'.repeat(23990) + '{"authorization":"Bearer secret-value"}'
    );
    const first = await workspace.read(task + '/TASK.md');
    const second = await workspace.read(task + '/TASK.md', first.nextOffset!);
    expect(first.text + second.text).not.toContain('secret-value');
    const found = await workspace.search(task + '/TASK.md', 'authorization');
    expect(found.matches).toHaveLength(1);
    expect(found.matches[0]?.offset).toBe(23992);
    expect(JSON.stringify(found)).not.toContain('secret-value');
    expect((await workspace.search(task + '/TASK.md', 'secret-value')).matches).toEqual([]);
    await workspace.write(task + '/output/demo/src/index.ts', 'export const operations = {};');
    await expect(workspace.write(task + '/TASK.md', 'replace contract')).rejects.toThrow(
      'output_path_required'
    );
    await expect(workspace.read('../outside.txt')).rejects.toThrow('outside_workspace');
    await expect(workspace.read('.env')).rejects.toThrow('material_path_required');
    await symlink(tmpdir(), join(root, task, 'output', 'outside'), 'junction');
    await expect(workspace.write(task + '/output/outside/injected.ts', 'bad')).rejects.toThrow(
      'symlink'
    );
    await writeFile(join(root, task, 'templates', 'sample.ts'), 'export {};');
    await expect(workspace.copy(task, task + '/output/copy')).rejects.toThrow(
      'destination_inside_source'
    );
    await expect(readFile(join(root, task, 'output/copy/TASK.md'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    if (await realpath(join(root, task, 'output/DEMO')).catch(() => null)) {
      await expect(
        workspace.copy(task + '/output/demo', task + '/output/DEMO/copy')
      ).rejects.toThrow('destination_inside_source');
    }
    await workspace.copy(task + '/templates', task + '/output/demo/runtime');
    expect(await readFile(join(root, task, 'output/demo/runtime/sample.ts'), 'utf8')).toBe(
      'export {};'
    );
    await workspace.write(
      task + '/output/demo/concepts.json',
      '{"evidence_refs":["trace:line1"],"notes":"preserve"}'
    );
    expect(
      await workspace.replace(task + '/output/demo/concepts.json', '"trace:line1"', '"E001"')
    ).toMatchObject({ replacements: 1 });
    expect(await readFile(join(root, task, 'output/demo/concepts.json'), 'utf8')).toBe(
      '{"evidence_refs":["E001"],"notes":"preserve"}'
    );
    await workspace.replace(task + '/output/demo/concepts.json', 'preserve', '$&');
    expect(await readFile(join(root, task, 'output/demo/concepts.json'), 'utf8')).toContain(
      '"notes":"$&"'
    );
    await expect(workspace.replace(task + '/TASK.md', 'x', 'y')).rejects.toThrow(
      'output_path_required'
    );
    await expect(
      workspace.replace(task + '/output/demo/concepts.json', 'missing', 'x')
    ).rejects.toThrow('replacement_not_found');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

isolated('runs generated validators with URL-safe paths and preserves failures', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-weave-run-'));
  try {
    const task = 'logs/05-skills/tx/llm/skill-gen';
    await mkdir(join(root, task), { recursive: true });
    await writeFile(
      join(root, task, 'validate.mjs'),
      `#!/usr/bin/env node\nimport { dirname } from 'node:path'; import { readFileSync } from 'node:fs'; const root = dirname(new URL(import.meta.url).pathname); console.log(readFileSync(root + '/TASK.md', 'utf8')); process.exitCode=3;`
    );
    await writeFile(join(root, task, 'TASK.md'), 'validator-evidence');
    const workspace = new AppWeaveWorkspace(root);
    const output = await workspace.execute(task, 'validate_task');
    expect(output.exitCode).toBe(3);
    expect(output.stdout).toContain('validator-evidence');
    const skill = task + '/output/demo';
    await mkdir(join(root, skill, 'scripts'), { recursive: true });
    await writeFile(
      join(root, skill, 'scripts/run.ts'),
      `import { readFileSync } from 'node:fs'; const [cmd, ...args] = process.argv.slice(2); if (cmd === 'validate') console.log(JSON.stringify({ errors: 0 })); else if (cmd === 'run') console.log(readFileSync(args[args.indexOf('--input') + 1], 'utf8')); else throw new Error('expected CLI subcommand');`
    );
    expect(await workspace.execute(skill, 'validate_skill')).toMatchObject({
      exitCode: 0,
      stdout: '{"errors":0}\n'
    });
    const online = await workspace.execute(skill, 'run_skill', 'query', { limit: 1 }, 12345);
    expect(online).toMatchObject(
      seatbelt
        ? { exitCode: 0, stdout: '{"limit":1}\n' }
        : { exitCode: -1, executionError: expect.stringContaining('仅支持离线执行') }
    );
    const outputs = await Promise.all(
      [1, 2].map((limit) => workspace.execute(skill, 'run_skill', 'query', { limit }))
    );
    expect(outputs.map((result) => result.stdout)).toEqual(['{"limit":1}\n', '{"limit":2}\n']);
    // Print only the private input path from a benign failing fixture to check host-side cleanup.
    if (seatbelt) {
      await writeFile(
        join(root, skill, 'scripts/run.ts'),
        'console.log(process.argv.at(-1)); process.exitCode = 1;'
      );
      const failed = await workspace.execute(skill, 'run_skill', 'query', {});
      expect(failed.exitCode).toBe(1);
      expect(failed.stdout).toContain('keeco-weave-input-');
      await expect(readFile(failed.stdout.trim())).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(workspace.execute('logs', 'validate_task')).rejects.toThrow(
      'executable_task_required'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

isolated('shares saved skill state between turns of one conversation only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-weave-state-'));
  try {
    const skill = 'logs/05-skills/tx/llm/skill-gen/output/demo';
    await mkdir(join(root, skill, 'scripts'), { recursive: true });
    await writeFile(
      join(root, skill, 'scripts/run.ts'),
      `
      import { readFile, writeFile } from 'node:fs/promises';
      import { join } from 'node:path';
      const state = process.argv[process.argv.indexOf('--state-dir') + 1];
      const countFile = join(state, 'count');
      const count = Number(await readFile(countFile, 'utf8').catch(() => '0')) + 1;
      await writeFile(countFile, String(count));
      console.log(count);
    `
    );
    const workspace = new AppWeaveWorkspace(root);
    const count = (scope: string) =>
      workspace.execute(skill, 'run_skill', 'count', {}, undefined, undefined, scope);
    const results = await Promise.all([
      count('a'.repeat(64)),
      count('a'.repeat(64)),
      count('b'.repeat(64))
    ]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 0, 0]);
    expect(
      results
        .slice(0, 2)
        .map((result) => result.stdout.trim())
        .sort()
    ).toEqual(['1', '2']);
    expect(results[2]!.stdout.trim()).toBe('1');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

isolated(
  'rejects concepts the upstream file validator accepts but its collector would discard',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-weave-refs-'));
    try {
      const task = 'logs/03-context-model/tx/llm/entity-extract';
      const page = join(root, task, '000_meetings');
      await mkdir(join(page, 'inputs'), { recursive: true });
      await mkdir(join(page, 'output'));
      await writeFile(join(root, task, 'validate.mjs'), 'console.log("file schema passed");');
      await writeFile(
        join(page, 'inputs/endpoints.jsonl'),
        JSON.stringify({ ref: 'E001', evidence_id: 'trace:api_candidate:line277' }) + '\n'
      );
      const concepts = (evidence_refs: string[]) =>
        JSON.stringify({ concepts: [{ canonical_name: '会议', evidence_refs }] });
      const workspace = new AppWeaveWorkspace(root);
      for (const refs of [['trace:api_candidate:line277'], ['E999'], []]) {
        await writeFile(join(page, 'output/concepts.json'), concepts(refs));
        expect(await workspace.execute(task, 'validate_task')).toMatchObject({
          exitCode: 1,
          stderr: expect.stringContaining('page-local E###')
        });
      }
      for (const refs of [['E001'], ['page.axtree.md:button:查询']]) {
        await writeFile(join(page, 'output/concepts.json'), concepts(refs));
        expect(await workspace.execute(task, 'validate_task')).toMatchObject({ exitCode: 0 });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

isolated(
  'preserves a long business result and its status and counts beyond the preview limit',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-weave-result-'));
    try {
      const skill = 'logs/05-skills/tx/llm/skill-gen/output/demo';
      await mkdir(join(root, skill, 'scripts'), { recursive: true });
      await writeFile(
        join(root, skill, 'scripts/run.ts'),
        `process.stdout.write(JSON.stringify({status:'partial', complete:false, data:{items:[{body:'x'.repeat(300000),auth_token:'must-not-escape'}],total:18}}));process.exitCode=3;`
      );
      const workspace = new AppWeaveWorkspace(root);
      const result = await workspace.execute(skill, 'run_skill', 'query', {});
      expect(result).toMatchObject({
        exitCode: 3,
        stdoutTruncated: true,
        outcome: {
          status: 'partial',
          complete: false,
          dataSummary: { items: { length: 1 }, total: 18 }
        }
      });
      expect('stdoutPath' in result && result.stdoutPath).toMatch(
        /^logs\/05-skills\/tx\/llm\/skill-gen\/executions\/.+\.json$/
      );
      const file = 'stdoutPath' in result ? result.stdoutPath! : '';
      const stored = await readFile(await workspace.path(file), 'utf8');
      expect(JSON.parse(stored).data.total).toBe(18);
      expect(stored).not.toContain('must-not-escape');
      expect(stored).toContain('[REDACTED]');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
