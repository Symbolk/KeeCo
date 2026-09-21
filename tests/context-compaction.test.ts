import { describe, expect, it } from 'vitest';
import type { AgentContextAssemblyRequest, DriverTranscriptEntry } from '@keeco/agent-runtime';
import {
  AGENT_CONTEXT_STRATEGY_VERSION,
  agentContextConfigSchema,
  compactAgentContext
} from '@keeco/agent-context';

function request(transcript: DriverTranscriptEntry[]): AgentContextAssemblyRequest {
  return { runId: 'run-context-test', iteration: 2, transcript };
}

describe('agent context compaction', () => {
  it('keeps the source immutable and preserves a replayable tool-call group', () => {
    const transcript: DriverTranscriptEntry[] = [
      { role: 'user', content: `old request ${'x'.repeat(1_200)}` },
      {
        role: 'assistant',
        content: 'I will inspect it.',
        toolName: 'test.echo',
        toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"hello"}' }]
      },
      { role: 'tool', content: 'hello', toolCallId: 'tc1', toolName: 'test.echo' }
    ];
    const before = structuredClone(transcript);
    const result = compactAgentContext(
      request(transcript),
      agentContextConfigSchema.parse({ maxCharacters: 600, summaryCharacters: 180 })
    );

    expect(transcript).toEqual(before);
    expect(result.strategyVersion).toBe(AGENT_CONTEXT_STRATEGY_VERSION);
    expect(result.compactedEntryCount).toBe(1);
    expect(result.transcript.map((entry) => entry.role)).toEqual(['user', 'assistant', 'tool']);
    expect(result.transcript[0]?.content).toContain('old request');
    expect(result.transcript[1]?.toolCalls?.[0]?.id).toBe('tc1');
    expect(result.transcript[2]?.toolCallId).toBe('tc1');
    expect(result.assembledCharacterCount).toBeLessThanOrEqual(600);
  });

  it('summarizes an oversized tool exchange instead of emitting an orphan receipt', () => {
    const transcript: DriverTranscriptEntry[] = [
      { role: 'user', content: 'run the tool' },
      {
        role: 'assistant',
        content: '',
        toolName: 'test.echo',
        toolCalls: [
          {
            id: 'tc-large',
            name: 'test.echo',
            arguments: JSON.stringify({ text: 'x'.repeat(900) })
          }
        ]
      },
      {
        role: 'tool',
        content: 'y'.repeat(900),
        toolCallId: 'tc-large',
        toolName: 'test.echo'
      }
    ];
    const result = compactAgentContext(
      request(transcript),
      agentContextConfigSchema.parse({ maxCharacters: 256, summaryCharacters: 96 })
    );

    expect(result.compactedEntryCount).toBe(3);
    expect(result.transcript).toHaveLength(1);
    expect(result.transcript[0]?.role).toBe('user');
    expect(result.assembledCharacterCount).toBeLessThanOrEqual(256);
  });

  it('does not retain an already-orphaned tool receipt in the derived suffix', () => {
    const transcript: DriverTranscriptEntry[] = [
      { role: 'user', content: `old ${'x'.repeat(700)}` },
      { role: 'tool', content: 'orphan', toolCallId: 'missing', toolName: 'test.echo' }
    ];
    const result = compactAgentContext(
      request(transcript),
      agentContextConfigSchema.parse({ maxCharacters: 256, summaryCharacters: 96 })
    );

    expect(result.compactedEntryCount).toBe(2);
    expect(result.transcript).toHaveLength(1);
    expect(result.transcript.some((entry) => entry.role === 'tool')).toBe(false);
  });

  it('returns an isolated copy when no compaction is required', () => {
    const transcript: DriverTranscriptEntry[] = [{ role: 'user', content: 'short request' }];
    const result = compactAgentContext(
      request(transcript),
      agentContextConfigSchema.parse({ maxCharacters: 512, summaryCharacters: 128 })
    );
    result.transcript[0]!.content = 'changed';

    expect(result.compactedEntryCount).toBe(0);
    expect(transcript[0]?.content).toBe('short request');
  });
});
