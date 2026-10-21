import { expect, it, vi } from 'vitest';
import type { RunRecord, ModelContentPart } from '@keeco/agent-runtime';
import { createSessionSteerDelivery } from '@keeco/execution-plane';

it('preserves media on legacy and graph workers, and refuses text-only Harness media before sending', async () => {
  let kind: string | null = 'legacy';
  let tenant = 'owner';
  const legacy = vi.fn(async () => ({ outcome: 'appended' }));
  const bridge = vi.fn(async () => true);
  const port = createSessionSteerDelivery({
    getRun: async () =>
      ({ id: 'run', tenantId: tenant, status: 'running', executionKind: kind }) as RunRecord,
    legacy: () => ({ steerInput: legacy }),
    bridge: { deliver: bridge }
  });
  const parts = [
    {
      type: 'image',
      source: {
        kind: 'attachment',
        attachmentId: 'attachment',
        digest: 'sha256:verified',
        mediaType: 'image/png'
      }
    }
  ] as ModelContentPart[];
  const input = { tenantId: 'owner', runId: 'run', inputId: 'supplement', text: '看这张图', parts };
  expect(await port.deliver(input)).toBe('delivered');
  expect(legacy).toHaveBeenCalledWith('run', { inputId: 'supplement', text: input.text, parts });
  kind = 'harness';
  expect(await port.deliver(input)).toBe('steer_not_supported');
  expect(bridge).not.toHaveBeenCalled();
  expect(await port.deliver({ ...input, parts: [] })).toBe('delivered');
  expect(bridge).toHaveBeenCalledExactlyOnceWith('run', 'supplement', input.text, 'steer');
  tenant = 'other';
  expect(await port.deliver(input)).toBe('run_not_found');
  expect(legacy).toHaveBeenCalledTimes(1);
});
