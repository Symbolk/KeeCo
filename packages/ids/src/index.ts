import { v7, validate, version } from 'uuid';

/** KeeCo-owned persistent entity IDs are canonical, unprefixed UUID v7 values. */
export function newEntityId(): string {
  return v7();
}

/** External identifiers, digests, tokens, and legacy IDs are not entity IDs. */
export function isEntityId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    validate(value) &&
    version(value) === 7 &&
    value === value.toLowerCase()
  );
}

/** Read-only compatibility for account references persisted by migration 0079.
 * The identity authority must still resolve the account. This never allocates,
 * derives or legitimizes a new legacy ID; new entities always use newEntityId(). */
export function isAccountReferenceIncludingLegacy(value: unknown): value is string {
  return (
    isEntityId(value) || (typeof value === 'string' && /^acct:[A-Za-z0-9_-]{1,200}$/.test(value))
  );
}
