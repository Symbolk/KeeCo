import type { CallCorrelationRecord } from '@keeco/harness';

/** A declaration is created before authorization. Only an admitted dispatch proves review. */
export function reviewedApplicationDeclaration(
  call: Pick<CallCorrelationRecord, 'kind' | 'intent' | 'dispatchState'> | undefined
) {
  if (call?.kind !== 'tool' || call.intent?.notDispatched) return undefined;
  if (
    call.dispatchState === 'in-flight' ||
    call.dispatchState === 'completed' ||
    call.dispatchState === 'external-unknown'
  )
    return call.intent?.applicationDeclaration;
  return undefined;
}
