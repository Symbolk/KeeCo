import { describe, expect, it } from 'vitest';
import { measureModelInputSize, type ModelInputSizeRequest } from '@keeco/agent-runtime';

describe('neutral model input size accounting', () => {
  it('counts UTF-8 and JSON escaping without calling the result tokens', () => {
    const input: ModelInputSizeRequest = {
      transcript: [{ role: 'user', content: '中😀\n"\\' }],
      instructions: ['规则'],
      tools: [{ id: 'read', description: '读取', inputSchema: { type: 'object' } }]
    };
    const result = measureModelInputSize(input);
    // 中 = 3 bytes, emoji = 4; newline, quote, backslash each escape to 2.
    expect(result.components.userContent).toBe(13);
    expect(result.totalBytes).toBe(Buffer.byteLength(JSON.stringify(input), 'utf8'));
    expect(Object.values(result.components).reduce((a, b) => a + b, 0)).toBe(result.totalBytes);
    expect(result).toMatchObject({
      scope: 'runtime-model-input',
      unit: 'utf8-json-bytes',
      version: 'runtime-model-input-size-v1'
    });
    expect(result.components.serializationAndMetadata).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain('规则');
  });

  it('separates multi-call arguments and groups results without double counting', () => {
    const result = measureModelInputSize({
      transcript: [
        {
          role: 'assistant',
          content: 'ok',
          toolCalls: [
            { id: 'a', name: 'office', arguments: '{"x":1}' },
            { id: 'b', name: 'search', arguments: '{}' }
          ]
        },
        { role: 'tool', toolName: 'office', toolCallId: 'a', content: 'one' },
        { role: 'tool', toolName: 'search', toolCallId: 'b', content: 'two' },
        { role: 'tool', toolName: 'office', toolCallId: 'c', content: 'four' },
        { role: 'tool', toolCallId: 'unknown', content: 'x' }
      ]
    });
    expect(result.components).toMatchObject({
      userContent: 0,
      assistantContent: 2,
      toolArguments: 11,
      toolResults: 11
    });
    expect(result.toolResultsByTool).toEqual([
      { tool: 'office', entries: 2, contentBytes: 7 },
      { tool: 'search', entries: 1, contentBytes: 3 },
      { tool: null, entries: 1, contentBytes: 1 }
    ]);
    expect(result.toolResultsByTool.reduce((sum, group) => sum + group.contentBytes, 0)).toBe(
      result.components.toolResults
    );
    expect(Object.values(result.components).reduce((a, b) => a + b, 0)).toBe(result.totalBytes);
  });

  it('normalizes missing optional arrays and retains empty framing', () => {
    const result = measureModelInputSize({ transcript: [] });
    expect(result).toEqual(measureModelInputSize({ transcript: [], instructions: [], tools: [] }));
    expect(result.components).toEqual({
      userContent: 0,
      assistantContent: 0,
      toolArguments: 0,
      toolResults: 0,
      instructions: 2,
      toolDefinitions: 2,
      serializationAndMetadata: result.totalBytes - 4
    });
    expect(result.toolResultsByTool).toEqual([]);
  });

  it('preserves oversized content and does not include unrelated audit fields', () => {
    const input = {
      transcript: [{ role: 'user' as const, content: 'x'.repeat(200_000) }],
      context: { secretAuditMetadata: 'not part of the model input' },
      round: 10
    };
    const before = structuredClone(input);
    const result = measureModelInputSize(input);
    expect(input).toEqual(before);
    expect(result.components.userContent).toBe(200_000);
    expect(result).toEqual(measureModelInputSize({ transcript: input.transcript }));
    expect(JSON.stringify(result)).not.toContain('secretAuditMetadata');
  });
});
