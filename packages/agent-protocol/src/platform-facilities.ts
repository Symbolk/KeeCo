/**
 * Injectable Node-free facility ports for @keeco/agent-protocol (mobile
 * trusted-bundle portability slice, phase 5b 2026-10-23).
 *
 * The context modules hash evidence/budgets with `node:crypto createHash`
 * and compare adoption facts with `node:util isDeepStrictEqual`. Same
 * resolution order as the agent-runtime seam:
 *  1. an EXPLICIT default via the setters — the Node barrel installs the
 *     `node:crypto`/`node:util` reference implementations (existing Node
 *     consumers unchanged), the mobile trusted bundle installs the NATIVE
 *     crypto facility plus the JSON-domain comparator;
 *  2. a PORTABLE FALLBACK built in: `@keeco/contracts/sha256` (audited
 *     `@noble/hashes`, byte-identical digests) and
 *     `@keeco/contracts/json-domain` (validated JSON-domain equality that
 *     throws outside its domain). The fallback keeps DIRECT SOURCE
 *     consumers working without the barrel.
 */

import { sha256Hex as portableSha256Hex } from '@keeco/contracts/sha256';
import { jsonDomainDeepEqual } from '@keeco/contracts/json-domain';

export interface AgentProtocolHashPort {
  /** Hex SHA-256 of the UTF-8 encoding of `text`. */
  sha256Hex(text: string): string;
}

export interface AgentProtocolDeepEqualPort {
  /**
   * `util.isDeepStrictEqual` semantics for the values compared here. The
   * built-in fallback covers the validated JSON domain only and throws on
   * anything else.
   */
  deepStrictEqual(left: unknown, right: unknown): boolean;
}

let defaultHash: AgentProtocolHashPort | undefined;
let defaultDeepEqual: AgentProtocolDeepEqualPort | undefined;

export function setDefaultAgentProtocolHash(hash: AgentProtocolHashPort): void {
  defaultHash = hash;
}

export function requireDefaultAgentProtocolHash(): AgentProtocolHashPort {
  defaultHash ??= { sha256Hex: (text) => portableSha256Hex(text) };
  return defaultHash;
}

export function setDefaultAgentProtocolDeepEqual(equal: AgentProtocolDeepEqualPort): void {
  defaultDeepEqual = equal;
}

export function requireDefaultAgentProtocolDeepEqual(): AgentProtocolDeepEqualPort {
  defaultDeepEqual ??= { deepStrictEqual: jsonDomainDeepEqual };
  return defaultDeepEqual;
}
