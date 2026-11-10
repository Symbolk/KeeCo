import { z } from 'zod';
import {
  entityIdSchema,
  interactionKindSchema,
  providerAliasSchema
} from './interaction/identity.js';

/** Carrier for the one-time node pairing code, the confirmed scope, and its expiry. */
export const NODE_PAIRING_QR_PREFIX = 'keeco-node-pair:';

const nodePairingQrSchema = z.strictObject({
  version: z.literal(1),
  code: z.string().min(6).max(16),
  expiresMs: z.number().int().positive(),
  kinds: z.array(interactionKindSchema).min(1).max(2),
  providers: z.array(providerAliasSchema).min(1).max(8),
  deviceId: entityIdSchema.optional()
});

export type NodePairingQrPayload = z.infer<typeof nodePairingQrSchema>;

export function nodePairingQrValue(input: NodePairingQrPayload): string {
  return NODE_PAIRING_QR_PREFIX + JSON.stringify(nodePairingQrSchema.parse(input));
}

export function readNodePairingQr(value: string): NodePairingQrPayload {
  const raw = value.trim();
  if (!raw.startsWith(NODE_PAIRING_QR_PREFIX)) throw new Error('不是节点配对二维码。');
  return nodePairingQrSchema.parse(JSON.parse(raw.slice(NODE_PAIRING_QR_PREFIX.length)));
}

/**
 * A typed pairing code is unchanged. A scanned QR is refused unless the
 * capability, driver and expiry in the payload are intact and still valid.
 */
export function pairingCodeFromCarrier(value: string, now = Date.now()): string {
  const raw = value.trim();
  if (!raw.startsWith(NODE_PAIRING_QR_PREFIX)) return raw;
  let payload: NodePairingQrPayload;
  try {
    payload = readNodePairingQr(raw);
  } catch {
    throw new Error('配对码格式无效。');
  }
  if (payload.expiresMs <= now) throw new Error('配对码已过期，请重新签发。');
  return payload.code;
}
