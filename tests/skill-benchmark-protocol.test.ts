import { expect, it, vi } from 'vitest';
import { runSkillBenchmark } from '../packages/evaluation/src/skill-runner.js';
import type {
  EvaluationModelCall,
  SkillBenchmarkRunner
} from '../packages/evaluation/src/types.js';

function fixture(contents: string[], maxCalls = contents.length) {
  const call = vi.fn<EvaluationModelCall>(async () => ({
    content: contents.shift()!,
    totalTokens: 10,
    modelFingerprint: 'protocol-test:no-real-model'
  }));
  const input: Parameters<SkillBenchmarkRunner>[0] = {
    candidate: { mode: 'no-skill', digest: 'test', instruction: '', snapshotDigest: 'test' },
    prompt: 'Protocol fixture, not a capability score.',
    workspace: '/isolated-fixture',
    signal: new AbortController().signal,
    maxCalls,
    call,
    authorize: vi.fn(async () => {}),
    execute: vi.fn(async () => ({ return_code: 0 })),
    onTrace: vi.fn()
  };
  return { input, call };
}

it('corrects malformed prose within the original budget without executing embedded commands', async () => {
  const f = fixture([
    'I will do it: {"command":"do-not-execute"}',
    '{"command":"fixture-command"}',
    '{"done":true}'
  ]);
  const result = await runSkillBenchmark(f.input);
  expect(result.totalTokens).toBe(30);
  expect(f.call).toHaveBeenCalledTimes(3);
  expect(f.input.execute).toHaveBeenCalledExactlyOnceWith('fixture-command');
  const prompt = f.call.mock.calls[1]![1];
  expect(JSON.parse(prompt).at(-1)).toMatchObject({
    error: expect.stringContaining('invalid_action')
  });
});

it('counts invalid schemas toward exhaustion and never executes them', async () => {
  const f = fixture(['{"command":"unsafe","done":true}', '{"done":false}']);
  await expect(runSkillBenchmark(f.input)).rejects.toThrow('evaluation_step_budget_exhausted');
  expect(f.input.execute).not.toHaveBeenCalled();
  expect(f.call).toHaveBeenCalledTimes(2);
});

it('does not retry provider failures or bypass revocation after a malformed response', async () => {
  const provider = fixture([]);
  provider.input.maxCalls = 3;
  provider.call.mockRejectedValueOnce(new Error('transport-failed'));
  await expect(runSkillBenchmark(provider.input)).rejects.toThrow('transport-failed');
  expect(provider.call).toHaveBeenCalledTimes(1);

  const revoked = fixture(['not json', '{"done":true}']);
  const authorize = vi.fn(async () => {});
  authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('revoked'));
  revoked.input.authorize = authorize;
  await expect(runSkillBenchmark(revoked.input)).rejects.toThrow('revoked');
  expect(revoked.call).toHaveBeenCalledTimes(1);
  expect(revoked.input.execute).not.toHaveBeenCalled();
});
