import { BlockList, isIP } from 'node:net';

/** Match the transport peer against literal IPs and CIDRs, including IPv4 peers on dual-stack sockets. */
export function ipAllowed(allowlist: readonly string[], remoteAddress: string | null): boolean {
  if (!allowlist.length) return true;
  const peer = remoteAddress?.replace(/^\[|\]$/g, '') ?? '';
  const peerFamily = isIP(peer);
  if (!peerFamily) return false;
  const list = new BlockList();
  for (const entry of allowlist) {
    const [address, prefix, ...extra] = entry.trim().split('/');
    if (!address || extra.length) continue;
    const family = isIP(address);
    if (!family || (family === 6 && peerFamily === 4)) continue;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(address, type);
    else if (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128))
      list.addSubnet(address, Number(prefix), type);
  }
  return list.check(peer, peerFamily === 4 ? 'ipv4' : 'ipv6');
}
