// Harbor owns the sandbox and verifier. This worker invokes the existing KeeCo
// policy unchanged; the parent supplies a real model transport and container I/O.
import { createInterface } from 'node:readline';
import { runSkillBenchmark } from '../../../packages/evaluation/src/skill-runner.js';

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const emit = (value: unknown) => process.stdout.write(JSON.stringify(value) + '\n');
async function next() {
  const line = await lines.next();
  if (line.done) throw Error('docops_bridge_closed');
  return JSON.parse(line.value);
}
async function request(kind: string, input: unknown) {
  emit({ kind, input });
  const result = await next();
  if (Object.hasOwn(result, 'error')) throw Error(result.error || 'docops_bridge_error');
  return result.value;
}
try {
  const config = await next();
  const result = await runSkillBenchmark({
    candidate: config.candidate,
    prompt: config.instruction,
    workspace: '/root',
    maxCalls: config.maxCalls,
    signal: AbortSignal.timeout(config.timeoutMs),
    authorize: async () => {}, // The trusted Harbor parent authorizes this frozen trial.
    call: (instructions, prompt) => request('model', { instructions, prompt }),
    execute: (command) => request('execute', { command }),
    onTrace: (record) => emit({ kind: 'trace', record })
  });
  emit({ kind: 'completed', result });
} catch (error) {
  emit({ kind: 'failed', error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await lines.return?.();
}
