import {
  nativeModelBoundary,
  sealModelDispatchInput,
  validModelDispatchInput,
  type ModelDispatchInput
} from './model-input.js';
import type { SessionEvent } from './runtime/session.js';

/** Structural proof only. Accepted events must be read from the authoritative
 * inbox by the ledger; current source authorization remains a dispatch check. */
export function validNativeInputSuccessor(
  previous: ModelDispatchInput,
  next: ModelDispatchInput,
  accepted: readonly SessionEvent[]
): boolean {
  try {
    if (!validModelDispatchInput(previous) || !validModelDispatchInput(next)) return false;
    const before = previous.request;
    const after = next.request;
    const oldBoundary = before.boundary as { seq?: number } | undefined;
    if (
      !oldBoundary ||
      !Number.isSafeInteger(oldBoundary.seq) ||
      !accepted.length ||
      !Array.isArray(before.messages) ||
      !Array.isArray(after.messages)
    )
      return false;
    const equal = (left: unknown, right: unknown) =>
      sealModelDispatchInput({ value: left }).requestDigest ===
      sealModelDispatchInput({ value: right }).requestDigest;
    const metadata = (request: Readonly<Record<string, unknown>>) => {
      const {
        messages: _messages,
        boundary: _boundary,
        contextEvidence: _evidence,
        ...rest
      } = request;
      return rest;
    };
    if (!equal(metadata(before), metadata(after))) return false;
    // Preserve every original fact, including transport IDs and tool pairs.
    // Only Context-owned snapshots may be recompiled for the new input.
    const facts = (messages: unknown[]) =>
      messages.filter(
        (message) =>
          !(
            message &&
            typeof message === 'object' &&
            (message as { role?: unknown }).role === 'user' &&
            (message as { source?: { kind?: unknown } }).source?.kind === 'runtime-context'
          )
      );
    const prior = facts(before.messages);
    const current = facts(after.messages);
    if (
      current.length !== prior.length + accepted.length ||
      !equal(prior, current.slice(0, prior.length))
    )
      return false;
    let seq = oldBoundary.seq!;
    const ids = new Set<string>();
    for (const [index, event] of accepted.entries()) {
      if (
        event.type !== 'user/message' ||
        event.data.source.kind !== 'user' ||
        !event.data.source.inputId ||
        ids.has(event.data.source.inputId) ||
        !Number.isSafeInteger(Number(event.seq)) ||
        Number(event.seq) <= seq ||
        !equal(event.data, current[prior.length + index])
      )
        return false;
      seq = Number(event.seq);
      ids.add(event.data.source.inputId);
    }
    return equal(nativeModelBoundary(accepted), after.boundary);
  } catch {
    return false;
  }
}
