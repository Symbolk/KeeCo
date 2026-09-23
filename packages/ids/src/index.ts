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
