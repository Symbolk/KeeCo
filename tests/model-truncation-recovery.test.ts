import { describe, expect, it, vi } from 'vitest';
import {
  generateWithEmptyCompletionRetry as generateWithRetry,
  type ModelGenerateRequest,
  type ModelStreamDelta
} from '@keeco/agent-runtime';
import { settleTurn } from '@keeco/model-adapters/providers/parse';
const generateWithEmptyCompletionRetry = (
  generate: Parameters<typeof generateWithRetry>[0],
  request: ModelGenerateRequest
) => generateWithRetry(generate, request, async () => {});
const request: ModelGenerateRequest = {
  transcript: [{ role: 'user', content: '写报告' }],
  tools: [],
  instructions: ['Original instruction']
};
const usage = { promptTokens: 10, completionTokens: 20, totalTokens: 30 };
describe('unchanged-request provider recovery', () => {
  it('retries the original request and accounts for both generations', async () => {
    const generate = vi
      .fn()
      .mockImplementationOnce(() =>
        settleTurn({ content: '上半段', toolCalls: [], finishReason: 'length', usage })
      )
      .mockResolvedValueOnce({ content: '下半段', toolCalls: [], usage });
    const response = await generateWithEmptyCompletionRetry(generate, request);
    expect(response.content).toBe('下半段');
    expect(response.usage?.totalTokens).toBe(60);
    expect(generate.mock.calls[1]![0].transcript).toEqual(request.transcript);
    expect(generate.mock.calls[1]![0].instructions).toEqual(request.instructions);
    expect(request.transcript).toHaveLength(1);
  });
  it('discards truncated tool JSON and streams only a complete replacement tool', async () => {
    const streamed: ModelStreamDelta[] = [];
    const broken = { id: 'broken', name: 'session.office', arguments: '{"plan":' };
    const saved = { id: 'valid', name: 'session.office', arguments: '{"operation":"inspect"}' };
    const generate = vi
      .fn()
      .mockImplementationOnce((r: ModelGenerateRequest) => {
        r.onDelta?.({ toolCall: { index: 0, ...broken } });
        return settleTurn({ content: null, toolCalls: [broken], finishReason: 'length', usage });
      })
      .mockImplementationOnce((r: ModelGenerateRequest) => {
        r.onDelta?.({ toolCall: { index: 0, ...saved } });
        return { content: null, toolCalls: [saved], usage };
      });
    const response = await generateWithEmptyCompletionRetry(generate, {
      ...request,
      onDelta: (d) => streamed.push(d)
    });
    expect(response.toolCalls).toEqual([saved]);
    expect(streamed).toEqual([{ toolCall: { index: 0, ...saved } }]);
    expect(generate.mock.calls[1]![0].transcript).toEqual(request.transcript);
    expect(generate.mock.calls[1]![0].instructions).toEqual(request.instructions);
    expect(response.usage?.totalTokens).toBe(60);
  });
  it('retries transient HTTP errors but surfaces permanent errors', async () => {
    const { ProviderHttpError } = await import('@keeco/agent-runtime');
    for (const status of [429, 503]) {
      const generate = vi
        .fn()
        .mockRejectedValueOnce(new ProviderHttpError('provider_http_error', status, 'failed'))
        .mockResolvedValueOnce({ content: 'ok', toolCalls: [] });
      expect((await generateWithEmptyCompletionRetry(generate, request)).content).toBe('ok');
      expect(generate).toHaveBeenCalledTimes(2);
    }
    const generate = vi
      .fn()
      .mockRejectedValue(new ProviderHttpError('provider_http_error', 401, 'unauthorized'));
    await expect(generateWithEmptyCompletionRetry(generate, request)).rejects.toMatchObject({
      status: 401
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it('bounds persistent transport outages and retains all spent usage', async () => {
    const { ProviderHttpError } = await import('@keeco/agent-runtime');
    const generate = vi
      .fn()
      .mockRejectedValue(new ProviderHttpError('provider_http_error', 502, 'unavailable', usage));
    await expect(generateWithEmptyCompletionRetry(generate, request)).rejects.toMatchObject({
      code: 'provider_http_error',
      status: 502,
      usage: { totalTokens: 90 }
    });
    expect(generate).toHaveBeenCalledTimes(3);
  });
  it('cancels while waiting to retry and retains spent usage', async () => {
    const controller = new AbortController();
    const generate = vi.fn(async () => {
      queueMicrotask(() => controller.abort());
      return settleTurn({ content: '片段', toolCalls: [], finishReason: 'length', usage });
    });
    await expect(
      generateWithRetry(generate, { ...request, signal: controller.signal })
    ).rejects.toMatchObject({ usage });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it('honors cancellation without requesting a continuation', async () => {
    const controller = new AbortController();
    const generate = vi.fn(async () => {
      controller.abort();
      return settleTurn({ content: '片段', toolCalls: [], finishReason: 'length', usage });
    });
    await expect(
      generateWithEmptyCompletionRetry(generate, { ...request, signal: controller.signal })
    ).rejects.toMatchObject({ code: 'provider_truncated' });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it('keeps partial payload out of public errors', () => {
    try {
      settleTurn({ content: 'private content', toolCalls: [], finishReason: 'length', usage });
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain('private content');
    }
  });
});
