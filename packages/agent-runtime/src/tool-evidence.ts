/** Exact ledger material from one successful tool call. The locator confers no authority. */
export interface RunToolEvidence {
  readonly callId: string;
  readonly tool: string;
  readonly arguments: {
    readonly content: string;
    readonly encoding: 'recorded-json' | 'stored-json';
  } | null;
  readonly result: { readonly content: string; readonly encoding: 'text' | 'stored-json' };
}

export function legacyToolEvidence(call: {
  id: string;
  capabilityId: string;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
}): RunToolEvidence {
  return {
    callId: call.id,
    tool: call.capabilityId,
    arguments:
      typeof call.input['rawArguments'] === 'string'
        ? { content: call.input['rawArguments'], encoding: 'recorded-json' }
        : null,
    result:
      typeof call.result?.['text'] === 'string'
        ? { content: call.result['text'], encoding: 'text' }
        : { content: JSON.stringify(call.result ?? {}), encoding: 'stored-json' }
  };
}

export function nativeToolEvidence(call: {
  callId: string;
  tool: string;
  arguments?: Record<string, unknown> | undefined;
  value: unknown;
}): RunToolEvidence {
  return {
    callId: call.callId,
    tool: call.tool,
    // Native intents retain parsed JSON, not the provider's original JSON string.
    arguments:
      call.arguments === undefined
        ? null
        : { content: JSON.stringify(call.arguments), encoding: 'stored-json' },
    result: { content: JSON.stringify(call.value ?? {}), encoding: 'stored-json' }
  };
}
