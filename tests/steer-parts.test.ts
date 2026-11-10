import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  ScriptedModelAdapter,
  builtinTestCapabilities,
  isDriverState,
  type ModelContentPart
} from '@keeco/agent-runtime';

/**
 * WP09 §10.3 step 4 — steer supplements carry attachment parts (附图) through
 * the legacy run loop: the pending receipt keeps them, the tool-boundary
 * adoption renders them as multimodal transcript messages, replays dedupe on
 * the exact parts, and anything but attachment-sourced parts is refused at
 * the trusted seam. No-parts receipts stay byte-identical to the legacy
 * shape.
 */

const imagePart = (attachmentId: string): ModelContentPart => ({
  type: 'image',
  source: {
    kind: 'attachment',
    attachmentId,
    mediaType: 'image/png',
    byteSize: 8,
    digest: `sha256:${attachmentId}`
  },
  name: `${attachmentId}.png`
});

const textPart = (attachmentId: string): ModelContentPart => ({
  type: 'text',
  text: `attachment ${attachmentId}`,
  source: {
    kind: 'attachment',
    attachmentId,
    mediaType: 'text/plain',
    byteSize: 4,
    digest: `sha256:${attachmentId}`
  }
});

async function makeService(
  model = new ScriptedModelAdapter([
    { content: null, toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"keeco"}' }] },
    { content: 'final: ok', toolCalls: [] }
  ])
) {
  const store = new InMemoryRunStore();
  const service = new AgentRunService({
    store,
    targets: [new LocalTrustedTarget(model, builtinTestCapabilities())],
    authority: 'local-test',
    scope: { tenantId: 'tenant-a', workspaceId: 'ws-1' }
  });
  return { store, service };
}

const submitRunning = async (service: AgentRunService, idempotencyKey: string) => {
  const submitted = await service.submit({
    idempotencyKey,
    prompt: 'use the tool',
    tools: ['test.echo']
  });
  if (submitted.outcome !== 'created') throw new Error(submitted.outcome);
  await service.dispatchAll(1);
  return submitted.run.id;
};

describe('steer attachment parts (legacy loop)', () => {
  it('stages parts in the pending receipt and adopts them into the transcript at the tool boundary', async () => {
    const { store, service } = await makeService();
    const runId = await submitRunning(service, 'parts-adopt');
    const parts = [textPart('att_intro'), imagePart('att_shot')];
    expect(
      await service.steerInput(runId, { inputId: 'supplement-1', text: '看这两个附件', parts })
    ).toMatchObject({ outcome: 'appended' });

    const staged = await store.getRun(runId);
    expect(isDriverState(staged!.driverState) && staged!.driverState.pendingSteers?.[0]).toEqual({
      inputId: 'supplement-1',
      text: '看这两个附件',
      parts
    });

    expect(await service.dispatchAll(1)).toBe(1); // tool call — adoption boundary
    const adopted = await store.getRun(runId);
    const state = adopted?.driverState;
    if (!isDriverState(state)) throw new Error('expected legacy driver state');
    expect(state.pendingSteers).toEqual([]);
    expect(state.adoptedSteers?.[0]).toEqual({
      inputId: 'supplement-1',
      text: '看这两个附件',
      parts
    });
    expect(state.transcript).toHaveLength(4);
    expect(state.transcript[0]).toEqual({ role: 'user', content: 'use the tool' });
    // The adopted supplement is the exact multimodal user message — text plus
    // the attachment-sourced parts, nothing else. It lands at the tool
    // boundary, before the tool result entry.
    expect(state.transcript[2]).toEqual({
      role: 'user',
      content: '看这两个附件',
      contentParts: parts
    });
    expect(await service.dispatchAll()).toBe(1);
    expect((await store.getRun(runId))?.status).toBe('succeeded');
  });

  it('keeps a no-parts receipt byte-identical to the legacy shape', async () => {
    const { store, service } = await makeService();
    const runId = await submitRunning(service, 'parts-plain');
    expect(
      await service.steerInput(runId, { inputId: 'supplement-plain', text: '仅文字' })
    ).toMatchObject({ outcome: 'appended' });
    const staged = await store.getRun(runId);
    const receipt = isDriverState(staged!.driverState) && staged!.driverState.pendingSteers?.[0];
    expect(receipt).toEqual({ inputId: 'supplement-plain', text: '仅文字' });
    expect(receipt && 'parts' in receipt).toBe(false);
  });

  it('replays dedupe on identical parts and conflict on different parts or text', async () => {
    const { service } = await makeService();
    const runId = await submitRunning(service, 'parts-replay');
    const parts = [imagePart('att_replay')];
    expect(
      await service.steerInput(runId, { inputId: 'supplement-r', text: '同一补充', parts })
    ).toMatchObject({ outcome: 'appended' });
    // Same inputId, same text, same parts → idempotent replay.
    expect(
      await service.steerInput(runId, { inputId: 'supplement-r', text: '同一补充', parts })
    ).toMatchObject({ outcome: 'appended' });
    // Same inputId but different parts → conflict, the first receipt stands.
    expect(
      await service.steerInput(runId, {
        inputId: 'supplement-r',
        text: '同一补充',
        parts: [imagePart('att_other')]
      })
    ).toMatchObject({ outcome: 'steer_conflict' });
    // Same inputId, parts dropped → conflict (parts were part of the receipt).
    expect(
      await service.steerInput(runId, { inputId: 'supplement-r', text: '同一补充' })
    ).toMatchObject({ outcome: 'steer_conflict' });
    // Same inputId but different text → conflict regardless of parts.
    expect(
      await service.steerInput(runId, { inputId: 'supplement-r', text: '别的补充', parts })
    ).toMatchObject({ outcome: 'steer_conflict' });
  });

  it('refuses non-attachment sources, oversized part lists and native parts at the trusted seam', async () => {
    const { store, service } = await makeService();
    const runId = await submitRunning(service, 'parts-invalid');
    await expect(
      service.steerInput(runId, {
        inputId: 'supplement-x',
        text: 'inline',
        parts: [
          {
            type: 'image',
            source: { kind: 'url', url: 'https://test.invalid/x.png' }
          } as unknown as ModelContentPart
        ]
      })
    ).rejects.toThrow('steer_parts_invalid');
    await expect(
      service.steerInput(runId, {
        inputId: 'supplement-x',
        text: 'too many',
        parts: Array.from({ length: 9 }, (_, index) => imagePart(`att_${index}`))
      })
    ).rejects.toThrow('steer_parts_invalid');
    await expect(
      service.steerInput(runId, {
        inputId: 'supplement-x',
        text: 'native',
        parts: [
          { type: 'tool_use', id: 't1', name: 'tool', input: {} }
        ] as unknown as ModelContentPart[]
      })
    ).rejects.toThrow('steer_parts_invalid');
    // Nothing staged: the refused steers never created receipts.
    const run = await store.getRun(runId);
    expect(isDriverState(run!.driverState) && (run!.driverState.pendingSteers?.length ?? 0)).toBe(
      0
    );
  });
});
