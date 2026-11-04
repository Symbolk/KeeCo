import { z } from 'zod';
import { decodeBase64Text, encodeBase64Text } from './base64.js';

/** A discovery credential, never a device identity or a resource grant. */
export type PeerConnectionReference = {
  endpoint: string;
  fingerprint: string;
  secret: string;
  serviceOrigin?: string;
  relay?: { invitationId: string; deviceId: string; ticket: string };
};
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
const compact = (value: string) =>
  encodeBase64Text(Uint8Array.from(value.match(/../g)!, (b) => parseInt(b, 16)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
function expand(value: string, bytes: number) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('连接码格式无效。');
  const decoded = decodeBase64Text(value);
  if (decoded.length !== bytes || compact(hex(decoded)) !== value)
    throw new Error('连接码格式无效。');
  return hex(decoded);
}
function uuid(value: string) {
  const h = expand(value, 16);
  return z
    .uuidv7()
    .parse(
      `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    );
}
function origin(value: string, relay: boolean) {
  const url = new URL(value);
  // Loopback HTTP is used only by isolated relay tests; production services require HTTPS.
  const testLoopback = relay && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (
    (url.protocol !== 'https:' && !testLoopback) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('连接地址无效。');
  if (!relay && (!url.port || !/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname)))
    throw new Error('连接地址无效。');
  return url.origin;
}

export function readPeerConnectionReference(value: string): PeerConnectionReference | null {
  if (!value.startsWith('keeco-pair:')) return null;
  if (value.length > 2048) throw new Error('连接码过长。');
  const url = new URL(value.slice('keeco-pair:'.length));
  const parts = url.hash.slice(1).split('.');
  if (parts.length !== 2 && parts.length !== 5) throw new Error('连接码格式无效。');
  const relay =
    parts.length === 5
      ? { invitationId: uuid(parts[2]!), deviceId: uuid(parts[3]!), ticket: token.parse(parts[4]) }
      : undefined;
  if (
    [...url.searchParams.keys()].some((k) => k !== 'service') ||
    url.searchParams.getAll('service').length > 1
  )
    throw new Error('连接码格式无效。');
  const service = url.searchParams.get('service');
  const serviceOrigin = service ? origin(service, true) : undefined;
  if (serviceOrigin && new URL(serviceOrigin).protocol !== 'https:')
    throw new Error('连接地址无效。');
  url.hash = '';
  url.search = '';
  return {
    endpoint: origin(url.href, Boolean(relay)),
    fingerprint: expand(parts[0]!, 32),
    secret: token.parse(parts[1]),
    ...(relay ? { relay } : {}),
    ...(serviceOrigin ? { serviceOrigin } : {})
  };
}

/** Only trusted issuers supply the fingerprint and secret; no identifiers are generated here. */
export function peerConnectionReference(value: PeerConnectionReference): string {
  const url = new URL(origin(value.endpoint, Boolean(value.relay)));
  if (!/^[a-f0-9]{64}$/.test(value.fingerprint)) throw new Error('连接指纹无效。');
  if (value.serviceOrigin) {
    const service = new URL(value.serviceOrigin);
    if (service.protocol !== 'https:' || service.origin !== value.serviceOrigin)
      throw new Error('连接地址无效。');
    url.searchParams.set('service', value.serviceOrigin);
  }
  const parts = [compact(value.fingerprint), token.parse(value.secret)];
  if (value.relay)
    parts.push(
      compact(z.uuidv7().parse(value.relay.invitationId).replaceAll('-', '')),
      compact(z.uuidv7().parse(value.relay.deviceId).replaceAll('-', '')),
      token.parse(value.relay.ticket)
    );
  // No redundant path separator: the fragment carries the opaque credential, not an HTTP query.
  return `keeco-pair:${url.origin}${url.search}#${parts.join('.')}`;
}
