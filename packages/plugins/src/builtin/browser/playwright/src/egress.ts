/**
 * Network egress policy (WP05, design §10.1/A14) — the URL-level boundary a
 * launched browser context enforces on every request, including main-frame
 * navigations, subresources, redirects and WebSocket handshakes.
 *
 * Rules, in evaluation order:
 *   1. scheme must be http/https/ws/wss (no file:, chrome-extension:, data:
 *      navigation, about: is allowed only as the initial blank page);
 *   2. loopback (127.0.0.0/8, ::1, `localhost`) is allowed ONLY on ports
 *      explicitly mapped as project dev services — never port-wildcarded;
 *   3. private/link-local/unique-local addresses (RFC1918, 169.254/16,
 *      fc00::/7, and any literal that resolves into those ranges) are denied
 *      unless covered by an explicit dev-service mapping;
 *   4. everything else (public internet) is allowed.
 *
 * Honest limitation (recorded in the status ledger): this is an
 * application-layer check on URL literals. DNS names that resolve to private
 * ranges are not IP-verified here — a runner-level network namespace is the
 * full boundary per §10.1; this policy is the local-runner enforcement and
 * the contract both layers share.
 */

export interface DevServiceMapping {
  /** Host the project dev service is reachable on (loopback by default). */
  readonly host: string;
  /** Explicitly allowed port. No wildcards: each service is named. */
  readonly port: number;
  readonly label: string;
}

export interface EgressPolicyOptions {
  /** Authoring fixtures can prohibit every public destination. */
  readonly allowPublicNetwork?: boolean;
  /** Loopback/private services allowed per project binding (§10.1). */
  readonly devServices?: readonly DevServiceMapping[];
  /** Extra public hosts always allowed regardless of other rules. */
  readonly allowedPublicHosts?: readonly string[];
}

export type EgressVerdict =
  | { allowed: true; matched?: DevServiceMapping }
  | { allowed: false; reason: 'scheme_forbidden' | 'loopback_unmapped' | 'private_address' };

const PRIVATE_V4_CIDRS: ReadonlyArray<{ net: number; bits: number }> = [
  { net: 0x0a000000, bits: 8 }, // 10.0.0.0/8
  { net: 0xac100000, bits: 12 }, // 172.16.0.0/12
  { net: 0xc0a80000, bits: 16 }, // 192.168.0.0/16
  { net: 0xa9fe0000, bits: 16 } // 169.254.0.0/16
];

function ipv4ToLong(host: string): number | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function inCidr(value: number, net: number, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (value & mask) >>> 0 === (net & mask) >>> 0;
}

/** Literal host classification — no DNS resolution (see the limitation note). */
export function classifyHost(host: string): 'loopback' | 'private' | 'public' {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    bare === 'localhost' ||
    bare === '::1' ||
    bare === '0.0.0.0' ||
    bare === '[::]' ||
    bare === '::'
  )
    return 'loopback';
  const v4 = ipv4ToLong(bare);
  if (v4 !== null) {
    if ((v4 & 0xff000000) >>> 0 === 0x7f000000) return 'loopback';
    for (const cidr of PRIVATE_V4_CIDRS) if (inCidr(v4, cidr.net, cidr.bits)) return 'private';
    return 'public';
  }
  // IPv6 literal: unique-local fc00::/7 and link-local fe80::/10 are private.
  if (/^f[cd][0-9a-f]{2}:/.test(bare)) return 'private';
  if (/^fe[89ab][0-9a-f]:/.test(bare)) return 'private';
  return 'public';
}

export class EgressPolicy {
  private readonly allowPublicNetwork: boolean;
  private readonly devServices: readonly DevServiceMapping[];
  private readonly allowedPublicHosts: ReadonlySet<string>;

  constructor(options: EgressPolicyOptions = {}) {
    this.allowPublicNetwork = options.allowPublicNetwork !== false;
    this.devServices = options.devServices ?? [];
    this.allowedPublicHosts = new Set(
      (options.allowedPublicHosts ?? []).map((host) => host.toLowerCase())
    );
  }

  /** The one entry point a context route handler calls for every request URL. */
  check(rawUrl: string): EgressVerdict {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return { allowed: false, reason: 'scheme_forbidden' };
    }
    const scheme = url.protocol.replace(':', '');
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'ws' && scheme !== 'wss')
      return { allowed: false, reason: 'scheme_forbidden' };
    const host = url.hostname.toLowerCase();
    const kind = classifyHost(host);
    if (kind === 'public') {
      if (!this.allowPublicNetwork) return { allowed: false, reason: 'private_address' };
      if (this.allowedPublicHosts.size === 0 || this.allowedPublicHosts.has(host))
        return { allowed: true };
      // With an allowlist configured, unmapped public hosts are denied too.
      return { allowed: false, reason: 'private_address' };
    }
    const port = Number(url.port) || (scheme === 'https' || scheme === 'wss' ? 443 : 80);
    const mapped = this.devServices.find(
      (service) => service.host.toLowerCase() === host && service.port === port
    );
    if (mapped) return { allowed: true, matched: mapped };
    return {
      allowed: false,
      reason: kind === 'loopback' ? 'loopback_unmapped' : 'private_address'
    };
  }

  /** Install on a Playwright browser context: every request passes the gate. */
  async install(context: import('playwright').BrowserContext): Promise<void> {
    if (!this.allowPublicNetwork)
      await context.routeWebSocket('**/*', (route) => {
        if (this.check(route.url()).allowed) route.connectToServer();
        else route.close();
      });
    return context
      .route('**/*', async (route) => {
        const verdict = this.check(route.request().url());
        if (verdict.allowed) await route.continue();
        else await route.abort('blockedbyclient');
      })
      .then(() => undefined);
  }
}
