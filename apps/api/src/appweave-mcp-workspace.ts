import { createHash, randomUUID } from 'node:crypto';
import { runIsolatedNodeCommand } from '@keeco/agent-runtime';
import { tmpdir } from 'node:os';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
  copyFile,
  mkdtemp,
  rm,
  rename
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const textExtensions = /\.(jsonl?|ya?ml|md|txt|html|csv|ts|mjs|js)$/i;
const within = (base: string, path: string) => {
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};

/** Only material paths in the approved AppWeave workspace; no ambient host file access. */
export class AppWeaveWorkspace {
  constructor(readonly root: string) {}

  // The skill CLI reads config.json from persistent state for the duration of a run.
  private readonly stateQueues = new Map<string, Promise<void>>();

  async path(name: string, write = false): Promise<string> {
    const root = await realpath(this.root);
    const target =
      isAbsolute(name) && within(this.root, name)
        ? resolve(root, relative(this.root, name))
        : resolve(root, name);
    if (!within(root, target)) throw new Error('appweave_path_outside_workspace');
    const rel = relative(root, target).replaceAll('\\', '/');
    if (!/^(outputs|logs|exports)(\/|$)/.test(rel) || rel.split('/').some((p) => p.startsWith('.')))
      throw new Error('appweave_material_path_required');
    if (
      write &&
      !/^logs\/(03-context-model|04-semantic-model|05-skills|06-tasks)\/[^/]+\/llm\/.+\/output\/.+/.test(
        rel
      )
    )
      throw new Error('appweave_output_path_required');
    let current = root;
    for (const part of relative(root, target).split(sep)) {
      current = join(current, part);
      const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (info?.isSymbolicLink()) throw new Error('appweave_symlink_forbidden');
      if (info && !within(root, await realpath(current)))
        throw new Error('appweave_path_outside_workspace');
    }
    return target;
  }

  async list(path: string, offset = 0) {
    const directory = await this.path(path);
    const entries = await readdir(directory, { withFileTypes: true });
    const items = entries
      .filter((e) => !e.name.startsWith('.') && !e.isSymbolicLink())
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      items: items
        .slice(offset, offset + 100)
        .map((e) => ({ name: e.name, directory: e.isDirectory() })),
      total: items.length,
      nextOffset: offset + 100 < items.length ? offset + 100 : null
    };
  }

  async read(path: string, offset = 0) {
    const file = await this.path(path);
    if (!textExtensions.test(file)) throw new Error('appweave_text_file_required');
    const { size } = await lstat(file);
    if (size > 32 * 1024 * 1024) throw new Error('appweave_material_too_large');
    // Redact before paging so credentials straddling a page boundary cannot escape filtering.
    const text = redactMaterial(await readFile(file, 'utf8'));
    return {
      path,
      text: text.slice(offset, offset + 24000),
      offset,
      nextOffset: offset + 24000 < text.length ? offset + 24000 : null,
      size
    };
  }

  async search(path: string, query: string, offset = 0) {
    const file = await this.path(path);
    if (!textExtensions.test(file) || (await lstat(file)).size > 32 * 1024 * 1024)
      throw new Error('appweave_search_file_invalid');
    if (!query.trim() || query.length > 200) throw new Error('appweave_search_query_required');
    const text = redactMaterial(await readFile(file, 'utf8'));
    const matches: { offset: number; text: string }[] = [];
    let cursor = offset;
    while (matches.length < 10) {
      const found = text.indexOf(query, cursor);
      if (found < 0) return { matches, nextOffset: null };
      matches.push({
        offset: found,
        text: text.slice(Math.max(0, found - 500), found + query.length + 500)
      });
      cursor = found + query.length;
    }
    return { matches, nextOffset: text.indexOf(query, cursor) < 0 ? null : cursor };
  }

  async write(path: string, text: string) {
    const file = await this.path(path, true);
    if (!textExtensions.test(file) || Buffer.byteLength(text) > 256 * 1024)
      throw new Error('appweave_text_size_or_type');
    await mkdir(dirname(file), { recursive: true });
    await this.path(path, true);
    await writeFile(file, text, 'utf8');
    return {
      path,
      bytes: Buffer.byteLength(text),
      sha256: createHash('sha256').update(text).digest('hex')
    };
  }

  async copy(source: string, dest: string) {
    const from = await this.path(source);
    const to = await this.path(dest, true);
    if (within(from, to)) throw new Error('appweave_copy_destination_inside_source');
    // The destination can spell an existing source directory with different case on APFS.
    const sourceInfo = await lstat(from, { bigint: true });
    const root = await realpath(this.root);
    for (let parent = to; parent !== root; parent = dirname(parent)) {
      const info = await lstat(parent, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (sourceInfo.ino !== 0n && info?.dev === sourceInfo.dev && info.ino === sourceInfo.ino)
        throw new Error('appweave_copy_destination_inside_source');
    }
    const visit = async (a: string, b: string): Promise<void> => {
      await this.path(a);
      await this.path(b, true);
      const info = await lstat(a);
      if (info.isDirectory()) {
        await mkdir(b, { recursive: true });
        for (const name of await readdir(a)) await visit(join(a, name), join(b, name));
      } else {
        if (!textExtensions.test(a) || info.size > 256 * 1024)
          throw new Error('appweave_template_file_invalid');
        await mkdir(dirname(b), { recursive: true });
        await copyFile(a, b);
      }
    };
    await visit(from, to);
    return { copied: true, dest };
  }

  async replace(path: string, query: string, text: string) {
    const file = await this.path(path, true);
    if (!query || !textExtensions.test(file) || (await lstat(file)).size > 256 * 1024)
      throw new Error('appweave_replacement_invalid');
    const before = await readFile(file, 'utf8');
    const replacements = before.split(query).length - 1;
    if (!replacements) throw new Error('appweave_replacement_not_found');
    return {
      ...(await this.write(
        path,
        before.replaceAll(query, () => text)
      )),
      replacements
    };
  }

  async execute(
    path: string,
    action: 'validate_task' | 'validate_skill' | 'run_skill',
    operation?: string,
    input?: unknown,
    cdpPort?: number,
    signal?: AbortSignal,
    scope = 'standalone'
  ) {
    const directory = await this.path(path);
    if (scope !== 'standalone' && !/^[a-f0-9]{64}$/.test(scope))
      throw new Error('appweave_session_scope_invalid');
    const invoke = () =>
      this.executeInDirectory(directory, action, operation, input, cdpPort, signal, scope);
    if (action !== 'run_skill') return invoke();
    const key = JSON.stringify([scope, directory]);
    const result = (this.stateQueues.get(key) ?? Promise.resolve()).then(invoke);
    const settled = result.then(
      () => {},
      () => {}
    );
    this.stateQueues.set(key, settled);
    try {
      return await result;
    } finally {
      if (this.stateQueues.get(key) === settled) this.stateQueues.delete(key);
    }
  }

  private async executeInDirectory(
    directory: string,
    action: 'validate_task' | 'validate_skill' | 'run_skill',
    operation: string | undefined,
    input: unknown,
    cdpPort: number | undefined,
    signal: AbortSignal | undefined,
    scope: string
  ) {
    signal?.throwIfAborted();
    const rel = relative(await realpath(this.root), directory).replaceAll('\\', '/');
    if (
      action === 'validate_task'
        ? !/^logs\/[^/]+\/[^/]+\/llm\/[^/]+$/.test(rel)
        : !/^logs\/05-skills\/[^/]+\/llm\/[^/]+\/output\/[^/]+$/.test(rel)
    )
      throw new Error('appweave_executable_task_required');
    const script = await this.path(
      join(directory, action === 'validate_task' ? 'validate.mjs' : 'scripts/run.ts')
    );
    // Compatibility for the pinned upstream validator: URL.pathname is not a Windows filesystem path.
    if (action === 'validate_task') {
      const source = await readFile(script, 'utf8');
      const broken = 'new URL(import.meta.url).pathname';
      if (source.includes(broken)) {
        const replacement = source.replaceAll(broken, 'keecoFileURLToPath(import.meta.url)');
        const declaration = "import { fileURLToPath as keecoFileURLToPath } from 'node:url';\n";
        await writeFile(
          script,
          replacement.startsWith('#!')
            ? replacement.replace(/^(.*\r?\n)/, '$1' + declaration)
            : declaration + replacement
        );
      }
    }
    if (action === 'run_skill' && (!operation || !/^[a-z0-9-]+$/.test(operation)))
      throw new Error('appweave_operation_required');
    const inputs = await realpath(await mkdtemp(join(tmpdir(), 'keeco-weave-input-')));
    try {
      const argv = [script];
      let state: string | undefined;
      if (action === 'validate_skill') argv.push('validate');
      if (action === 'run_skill') {
        state = await realpath(this.root);
        for (const name of [
          '.runtime',
          scope,
          createHash('sha256').update(directory).digest('hex')
        ]) {
          state = join(state, name);
          await mkdir(state, { recursive: true, mode: 0o700 });
          if (!(await lstat(state)).isDirectory() || (await realpath(state)) !== state)
            throw new Error('appweave_state_path_invalid');
        }
        // Replace the directory entry atomically. A prior script owns the state contents.
        const config = join(state, randomUUID() + '.tmp');
        await writeFile(config, JSON.stringify(cdpPort ? { cdpPort } : {}), {
          flag: 'wx',
          mode: 0o600
        });
        try {
          await rename(config, join(state, 'config.json'));
        } finally {
          await rm(config, { force: true });
        }
        const inputPath = join(inputs, 'input.json');
        await writeFile(inputPath, JSON.stringify(input ?? {}), { flag: 'wx', mode: 0o600 });
        argv.push('run', '--state-dir', state, '--operation', operation!, '--input', inputPath);
      }
      const result = await runIsolatedNodeCommand({
        directory,
        args: argv,
        inputDirectory: inputs,
        ...(state ? { stateDirectory: state } : {}),
        ...(action === 'run_skill' && cdpPort !== undefined ? { loopbackPort: cdpPort } : {}),
        ...(signal ? { signal } : {})
      });
      if (action === 'validate_task' && rel.startsWith('logs/03-context-model/')) {
        const errors = await this.contextEvidenceErrors(directory);
        if (errors.length)
          return {
            exitCode: 1,
            stdout: redactMaterial(result.stdout).slice(0, 24000),
            stderr: errors.join('\n').slice(0, 4000)
          };
      }
      return await this.executionResult(directory, 0, result.stdout, result.stderr);
    } catch (error) {
      const result = error as Error & { code?: number; stdout?: string; stderr?: string };
      return {
        ...(await this.executionResult(
          directory,
          typeof result.code === 'number' ? result.code : -1,
          result.stdout ?? '',
          result.stderr ?? ''
        )),
        executionError: redactMaterial(result.message).slice(0, 4000)
      };
    } finally {
      await rm(inputs, { recursive: true, force: true });
    }
  }

  private async executionResult(
    directory: string,
    exitCode: number,
    stdout: string,
    stderr: string
  ) {
    const text = redactMaterial(stdout);
    let outcome: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (
        parsed &&
        ['success', 'failed', 'needs_user', 'partial'].includes(String(parsed['status']))
      ) {
        outcome = Object.fromEntries(
          ['runId', 'operationId', 'status', 'complete', 'errorCode', 'stopReason', 'nextAction']
            .filter((key) => key in parsed)
            .map((key) => [key, parsed[key]])
        );
        const data = parsed['data'];
        if (data && typeof data === 'object')
          outcome['dataSummary'] = Object.fromEntries(
            Object.entries(data)
              .slice(0, 20)
              .map(([key, value]) => [
                key,
                Array.isArray(value)
                  ? { length: value.length }
                  : value && typeof value === 'object'
                    ? { kind: 'object' }
                    : typeof value === 'string'
                      ? value.slice(0, 200)
                      : value
              ])
          );
      }
    } catch {
      /* Validators may print plain text instead of a run envelope. */
    }
    let stdoutPath: string | undefined;
    if (text.length > 24000) {
      const task = relative(await realpath(this.root), directory)
        .replaceAll('\\', '/')
        .split('/')
        .slice(0, 5)
        .join('/');
      stdoutPath = `${task}/executions/${randomUUID()}.json`;
      const file = await this.path(stdoutPath);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
    return {
      exitCode,
      ...(outcome ? { outcome } : {}),
      stdoutTruncated: text.length > 24000,
      ...(stdoutPath ? { stdoutPath } : {}),
      stdout: text.slice(0, 24000),
      stderr: redactMaterial(stderr).slice(0, 4000)
    };
  }

  /** The pinned upstream file validator misses the reference contract its collector enforces. */
  private async contextEvidenceErrors(directory: string): Promise<string[]> {
    const errors: string[] = [];
    for (const page of await readdir(directory, { withFileTypes: true })) {
      if (!page.isDirectory() || !/^\d{3,}_/.test(page.name)) continue;
      const file = await this.path(join(directory, page.name, 'output', 'concepts.json'));
      const data = JSON.parse(await readFile(file, 'utf8')) as {
        concepts?: { canonical_name?: string; evidence_refs?: unknown[] }[];
      };
      const endpoints = await readFile(
        await this.path(join(directory, page.name, 'inputs', 'endpoints.jsonl')),
        'utf8'
      );
      const refs = new Set(
        endpoints
          .split('\n')
          .filter((line) => line.trim())
          .map((line) => (JSON.parse(line) as { ref: string }).ref)
      );
      for (const concept of data.concepts ?? []) {
        if (
          !(concept.evidence_refs ?? []).some(
            (ref) =>
              typeof ref === 'string' &&
              (refs.has(ref) || /^page\.(aria\.yml|axtree\.md|axtree\.json):/.test(ref))
          )
        )
          errors.push(
            `${page.name}/${concept.canonical_name ?? '?'}: evidence_refs must contain a page-local E### from inputs/endpoints.jsonl (not a global trace:... ID), or a page.axtree.md:... tree reference. See TASK.md.`
          );
      }
    }
    return errors;
  }
}

export function redactMaterial(text: string): string {
  return text
    .replace(
      /("(?:authorization|cookie|set-cookie|access_token|auth_token|refresh_token|password|api_key)"\s*:\s*")([^"\r\n]*)(")/gi,
      (_match, prefix: string, value: string, suffix: string) =>
        `${prefix}${/"authorization"/i.test(prefix) && /^(?:Bearer|Basic)\s*$/i.test(value) ? value : '[REDACTED]'}${suffix}`
    )
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
}
