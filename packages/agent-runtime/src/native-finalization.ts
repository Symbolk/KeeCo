const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Only a committed first-party terminal result can supply a final reply. */
export function readNativeFinalization(call: {
  kind?: string;
  intent?: unknown;
  receipt?: unknown;
}): { status: 'completed' | 'blocked'; summary: string } | null {
  if (
    call.kind !== 'tool' ||
    !object(call.intent) ||
    !object(call.intent.executionPin) ||
    call.intent.executionPin.capability !== 'agent.finish' ||
    !object(call.receipt) ||
    call.receipt.outcome !== 'succeeded' ||
    !object(call.receipt.result)
  )
    return null;
  const result = call.receipt.result;
  const value = result.value;
  if (
    result.isError !== false ||
    result.concludesTurn !== true ||
    !object(value) ||
    !['completed', 'blocked'].includes(String(value.status)) ||
    typeof value.summary !== 'string' ||
    !value.summary.trim()
  )
    return null;
  return { status: value.status as 'completed' | 'blocked', summary: value.summary };
}
