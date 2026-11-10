import { z } from 'zod';
import { effectiveCapabilitiesSchema } from './capabilities.js';
import {
  PROTOCOL_MAJOR,
  PROTOCOL_MINOR,
  protocolVersionSchema,
  type ProtocolVersion
} from './version.js';

/**
 * Versioned protocol messages and client negotiation — plugin-system design
 * §3.2/§3.4/§8.7 (WP02).
 *
 * The wire protocol is language-independent JSON with an explicit major/minor
 * version. Unknown major versions are refused outright; a newer minor is
 * accepted but no unknown optional capability is auto-enabled. Transport
 * request keys correlate one exchange only — authority and dedupe always key
 * on operationId.
 */

export { PROTOCOL_MAJOR, PROTOCOL_MINOR, protocolVersionSchema };
export type { ProtocolVersion };

export const messageKindSchema = z.enum(['request', 'result', 'event', 'cancel', 'query']);
export type MessageKind = z.infer<typeof messageKindSchema>;

/** Envelope shared by every interaction message (§8.7). */
export const messageEnvelopeSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  kind: messageKindSchema,
  /** Correlation marker for this transport exchange only — never authority. */
  requestKey: z.string().min(1).max(128).optional(),
  issuedAt: z.iso.datetime()
});
export type MessageEnvelope = z.infer<typeof messageEnvelopeSchema>;

export type VersionDecision =
  | { compatible: true; peerMinorNewer: boolean }
  | { compatible: false; reason: 'unsupported_major' };

/**
 * Major/minor negotiation rule. Same major → compatible regardless of minor
 * (a newer peer minor only means features we may not understand yet); a
 * different major is refused before any payload is interpreted.
 */
export function negotiateProtocolVersion(
  local: ProtocolVersion,
  peer: ProtocolVersion
): VersionDecision {
  if (peer.major !== local.major) return { compatible: false, reason: 'unsupported_major' };
  return { compatible: true, peerMinorNewer: peer.minor > local.minor };
}

// ---- Client negotiation (§3.4, WP02 step 6) ----------------------------------------

export const clientKindSchema = z.enum(['web', 'desktop', 'mobile', 'cli']);
export type ClientKind = z.infer<typeof clientKindSchema>;

/**
 * Presentation facts only. These describe what the *client can show and
 * point at*; they never enter authorization, routing or grant computation.
 */
export const clientPresentationSchema = z.strictObject({
  pointer: z.boolean(),
  keyboard: z.boolean(),
  touch: z.boolean(),
  viewport: z.strictObject({
    width: z.number().int().min(1).max(32_768),
    height: z.number().int().min(1).max(32_768)
  }),
  /** Whether this client renders image observations at all. */
  rendersImages: z.boolean(),
  locale: z.string().max(32).optional()
});
export type ClientPresentation = z.infer<typeof clientPresentationSchema>;

/**
 * Optional capability tokens a client would *like* enabled. Unknown tokens
 * are ignored — never auto-enabled — and every known token still requires an
 * independent grant before it appears in the negotiated result.
 */
export const optionalCapabilityTokenSchema = z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/);
export type OptionalCapabilityToken = z.infer<typeof optionalCapabilityTokenSchema>;

export const clientHelloSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  kind: z.literal('request'),
  role: z.literal('client'),
  clientKind: clientKindSchema,
  presentation: clientPresentationSchema,
  wants: z.array(optionalCapabilityTokenSchema).max(32).optional(),
  issuedAt: z.iso.datetime()
});
export type ClientHello = z.infer<typeof clientHelloSchema>;

/** Server answer: effective authority-derived capabilities plus presentation. */
export const negotiatedSessionSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  kind: z.literal('result'),
  /** Presentation-only features this client may use (never grant-bearing). */
  presentationFeatures: z.array(optionalCapabilityTokenSchema).max(32),
  /** Authority-derived effective capabilities — identical across client kinds. */
  effective: effectiveCapabilitiesSchema,
  /** True when permission/model changes require a full client resync. */
  resyncRequired: z.boolean(),
  issuedAt: z.iso.datetime()
});
export type NegotiatedSession = z.infer<typeof negotiatedSessionSchema>;

/**
 * Resolve requested optional capabilities against what the authority already
 * granted. Unknown requests are dropped, not enabled; known-but-ungranted
 * requests are dropped too. The result never exceeds the grant set.
 */
export function resolveOptionalCapabilities(
  requested: readonly string[],
  granted: ReadonlySet<string>
): string[] {
  const enabled: string[] = [];
  for (const token of requested)
    if (granted.has(token) && !enabled.includes(token)) enabled.push(token);
  return enabled;
}
