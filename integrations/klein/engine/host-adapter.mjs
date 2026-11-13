// App-owned engine: upstream HandoffRuntime schedules source-compiled reads;
// upstream CapabilityRuntime binds arguments and executes on the borrowed Page.
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function createApplicationEngine({ configuration, evidenceDirectory }) {
  const catalogPath = fileURLToPath(new URL('../contracts/catalog.json', import.meta.url));
  const catalogBytes = await readFile(catalogPath);
  const catalog = JSON.parse(catalogBytes);
  const provenance = JSON.parse(
    await readFile(new URL('../provenance.json', import.meta.url), 'utf8')
  );
  for (const key of ['compilerRoot', 'runtimeRoot', 'python', 'sourceRoot', 'origin'])
    if (typeof configuration[key] !== 'string' || !configuration[key])
      throw Error('Klein engine configuration missing: ' + key);
  const origin = new URL(configuration.origin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== configuration.origin)
    throw Error('Klein requires an exact application origin');
  if (
    sha(catalogBytes) !== provenance.catalogSha256 ||
    catalog.tools.some((t) => t.request.method !== 'GET')
  )
    throw Error('Compiled catalog changed or contains unverified writes');
  async function assertSourceRevision() {
    for (const [path, hash] of Object.entries(provenance.sourceHashes)) {
      if (sha(await readFile(resolve(configuration.sourceRoot, path))) !== hash)
        throw Error('Source revision changed; recompile the App: ' + path);
    }
  }
  await assertSourceRevision();
  const { HandoffRuntime } = await import(
    pathToFileURL(join(configuration.runtimeRoot, 'demo/runtime/runtime.mjs')).href
  );
  const sessions = new WeakMap();
  let queue = Promise.resolve();
  async function execute({ page, toolName, arguments: args, assertCurrent, signal, invocationId }) {
    if (!catalog.tools.some((t) => t.name === toolName)) throw Error('Unknown compiled tool');
    await assertCurrent();
    if (new URL(page.url()).origin !== configuration.origin)
      throw Error('Browser tab origin does not match this App');
    if (sha(await readFile(catalogPath)) !== provenance.catalogSha256)
      throw Error('Compiled catalog changed');
    await assertSourceRevision();
    await assertCurrent();
    let entry = sessions.get(page);
    if (!entry || !entry.runtime.surfaces.has(entry.id)) {
      const directory = join(evidenceDirectory, invocationId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const adapter = {
        async connect(runtime, borrowedPage) {
          await borrowedPage.evaluate(
            (owner) => {
              globalThis.__runtimeOwner = owner;
            },
            { session: runtime.sessionId, pid: process.pid }
          );
        },
        async control() {}, // KeeCo's lease manager owns human/agent control.
        async read() {
          await entry.current();
          return {
            observed: { connected: !page.isClosed(), target: configuration.origin, principal: null }
          };
        },
        async execute(name, input) {
          await entry.current();
          return invokeCompiler({
            name,
            input,
            page,
            assertCurrent: entry.current,
            signal: entry.signal
          });
        }
      };
      const runtime = new HandoffRuntime({
        evidenceDir: directory,
        operationTimeout: 30000,
        adapter
      });
      entry = { runtime, id: invocationId, current: assertCurrent, signal };
      // Reuse the existing Page. There is no browser launch, new context, tab,
      // CDP discovery endpoint or navigation in this adapter.
      await runtime.connect(page, configuration.origin);
      const tools = catalog.tools.map((tool) => ({
        name: tool.name,
        revision: provenance.catalogSha256,
        effect_class: 'read',
        input_schema: tool.inputSchema,
        output_schema: tool.outputSchema,
        validate: runtime.validator(tool.inputSchema),
        validateOutput: runtime.validator(tool.outputSchema)
      }));
      runtime.surfaces.set(entry.id, { id: entry.id, tools, writable: false });
      runtime.activeId = entry.id;
      entry.binding = await runtime.begin(entry.id);
      sessions.set(page, entry);
    }
    entry.current = assertCurrent;
    entry.signal = signal;
    const value = await entry.runtime.callTool(toolName, { ...entry.binding, input: args.input });
    await assertCurrent();
    return {
      content: [{ type: 'text', text: JSON.stringify(value) }],
      structuredContent: value,
      isError: false
    };
  }
  function invokeCompiler({ name, input, page, assertCurrent, signal }) {
    return new Promise((resolveResult, reject) => {
      const child = spawn(
        configuration.python,
        ['-u', fileURLToPath(new URL('./capability-runner.py', import.meta.url))],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { PATH: process.env.PATH ?? '', PYTHONDONTWRITEBYTECODE: '1' }
        }
      );
      let result,
        failure,
        bytes = 0,
        chain = Promise.resolve();
      const stop = () => child.kill('SIGKILL');
      const timeout = setTimeout(stop, 32000);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      // Keep interpreter diagnostics out of tool output; source text and secrets
      // must not leak through a Python traceback.
      child.stderr.on('data', () => {});
      child.once('error', reject);
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on('line', (line) => {
        bytes += Buffer.byteLength(line);
        if (bytes > 8 * 1024 * 1024) {
          failure = Error('Compiler response exceeds limit');
          stop();
          return;
        }
        chain = chain
          .then(async () => {
            const message = JSON.parse(line);
            if (message.kind === 'evaluate') {
              await assertCurrent();
              // The expression comes only from the pinned, local upstream transport.
              // Agent input is JSON-bound by CapabilityRuntime, never source code.
              const value = await page.evaluate(message.expression);
              await assertCurrent();
              child.stdin.write(JSON.stringify({ value }) + '\n');
            } else if (message.kind === 'result') result = message.value;
            else throw Error('Unexpected compiler message');
          })
          .catch((error) => {
            failure = error;
            stop();
          });
      });
      child.once('close', async (code) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', stop);
        await chain;
        if (failure) reject(failure);
        else if (signal.aborted || code !== 0 || !result)
          reject(Error('Compiled request did not complete'));
        else if (result.isError)
          reject(
            Error(
              result.content?.find((c) => c.type === 'text')?.text ?? 'Application request failed'
            )
          );
        else resolveResult(result.structuredContent);
      });
      child.stdin.on('error', () => {});
      child.stdin.write(
        JSON.stringify({
          compiler: configuration.compilerRoot,
          catalog: catalogPath,
          origin: configuration.origin,
          tool: name,
          arguments: input
        }) + '\n'
      );
    });
  }
  return {
    call(input) {
      const pending = queue.then(() => execute(input));
      queue = pending.catch(() => {});
      return pending;
    }
  };
}
