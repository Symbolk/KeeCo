import { describe, expect, it } from 'vitest';
import { selectAgentProtocol } from './agentProtocol';

describe('selectAgentProtocol', () => {
  it('selects from graph-derived native protocols instead of advisory capabilities', () => {
    expect(
      selectAgentProtocol({
        nativeProtocols: ['openai.responses'],
        protocolCapabilities: {
          'openai.chat': { streaming: true }
        }
      })
    ).toBe('openai.responses');
  });

  it('uses the same Chat-first native protocol order as the backend runtime', () => {
    expect(
      selectAgentProtocol({
        nativeProtocols: [
          'openai.responses',
          'gemini.generate_content',
          'openai.chat',
          'anthropic.messages'
        ]
      })
    ).toBe('openai.chat');
  });

  it('rejects models without graph-derived native protocol evidence', () => {
    expect(
      selectAgentProtocol({
        protocolCapabilities: {
          'openai.chat': { streaming: true }
        }
      })
    ).toBeUndefined();
    expect(selectAgentProtocol({ nativeProtocols: [] })).toBeUndefined();
  });

  it('ignores non-generative native protocols', () => {
    expect(selectAgentProtocol({ nativeProtocols: ['openai.embeddings'] })).toBeUndefined();
  });

  it('falls back to the OpenAI-compatible ingress skin for translated-lane models', () => {
    expect(selectAgentProtocol({ nativeProtocols: [], ingressProtocols: ['openai.chat'] })).toBe(
      'openai.chat'
    );
  });

  it('keeps native protocols ahead of the translated-lane fallback', () => {
    expect(
      selectAgentProtocol({
        nativeProtocols: ['anthropic.messages'],
        ingressProtocols: ['openai.chat', 'anthropic.messages']
      })
    ).toBe('anthropic.messages');
  });

  it('does not fall back when the OpenAI ingress is not open', () => {
    expect(
      selectAgentProtocol({ nativeProtocols: [], ingressProtocols: ['anthropic.messages'] })
    ).toBeUndefined();
  });
});
