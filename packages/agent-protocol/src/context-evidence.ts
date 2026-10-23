import { requireDefaultAgentProtocolHash } from './platform-facilities.js';
import { sessionContextTranscript, type RunSessionContext } from './context.js';

/** A locator is not a grant. Only derive these from the server-sealed snapshot. */
export interface SessionToolEvidence {
  readonly reference: string;
  readonly digest: string;
  readonly runId: string;
  readonly callId: string;
  readonly toolCallId: string;
  readonly tool: string;
  readonly arguments: string;
  readonly content: string;
}

export function sessionToolEvidence(
  sections: RunSessionContext['sections']
): SessionToolEvidence[] {
  return sections.flatMap((section): SessionToolEvidence[] => {
    if (section.role !== 'notice') return [];
    try {
      const wrapper = JSON.parse(section.text);
      if (wrapper.truncated === true) return [];
      const trace = typeof wrapper.trace === 'string' ? JSON.parse(wrapper.trace) : wrapper.trace;
      const entries = sessionContextTranscript([section]);
      const call = entries[0]?.toolCalls?.[0];
      const result = entries[1];
      if (!call || result?.role !== 'tool' || result.toolCallId !== call.id) return [];
      return [
        {
          reference: wrapper.traceReference,
          digest: `sha256:${requireDefaultAgentProtocolHash().sha256Hex(result.content)}`,
          runId: trace.runId,
          callId: trace.callId,
          toolCallId: call.id,
          tool: call.name,
          arguments: call.arguments,
          content: result.content
        }
      ];
    } catch {
      return [];
    }
  });
}
