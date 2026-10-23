/**
 * Trusted-bundle entry point (phase 3, 2026-10-22; ABI pinned in
 * apps/mobile/TRUSTED-ABI.md). Bundled CLOSED by
 * `apps/mobile/scripts/build-trusted.mjs` into
 * `apps/mobile/dist-trusted/trusted-identity.js`. The bundle has NO module
 * exports: evaluating the IIFE assigns exactly one global,
 * `globalThis.keecoTrusted`, whose value is the bundle object below — that
 * is the ABI's global shape, produced by the build, not by host-side
 * unwrapping. It is host-side code, never re-exported from the
 * browser-safe barrel, and the UI build never copies it.
 *
 * What this bundle does and nothing more:
 *
 * - installs the shared UTF-8 encoder first (bare JSC has no TextEncoder),
 *   so the portable SQLite driver and identity hashing see conforming UTF-8
 *   from the first byte;
 * - publishes `keecoTrusted.install(host)` returning the versioned engine
 *   (mechanics in `trusted-engine-core.ts`);
 * - on initialize it builds the REAL local identity authority over the
 *   injected native facilities: `MobileSqliteDriver` around the exclusive
 *   SQLite binding, the native crypto facility as `IdentityCryptoPort`, the
 *   native clock as identity's `now`, then `openMobileLocalIdentity`. The
 *   facility CSPRNG is also installed as the realm's `crypto.getRandomValues`
 *   (only when the realm has none) so `uuid`'s id minting uses NATIVE random
 *   — the bundle contains no other entropy source. No second identity store,
 *   no new schema, no new token authority;
 * - initialization takes over resources fail-closed: if anything fails,
 *   everything acquired is released before the error crosses the ABI — and
 *   if the RELEASE itself fails, the handle is KEPT so the engine's close
 *   retry can still release it (the failure never swallows the handle);
 * - business entries: `account.bootstrap` (ONCE per engine instance — the
 *   first call creates the one default account and its session, CONCURRENT
 *   calls join that single in-flight bootstrap instead of racing it, and
 *   later calls only revalidate: a revoked or expired session never
 *   silently re-authenticates because the caller retries) and
 *   `account.current` (a SANITIZED view revalidated through
 *   `identity.resolve`). Payloads are validated exactly — garbage refuses
 *   typed, never coerced. The session token lives ONLY in this closure — it
 *   is never returned across the ABI.
 * - phase 5b durable conversation entries (2026-10-23, repaired round):
 *   `session.list` / `session.create` / `session.history`,
 *   `model.settings.get` / `model.settings.save`,
 *   `model.provider.save` / `model.model.save`, `agent.catalog` —
 *   registered during initialize by `trusted-session-entries.ts` over the
 *   REAL SqliteRunStore / SqliteSessionStore / SqliteModelCatalogStore on
 *   the SAME driver (one owner file, per-domain schema versions). Every
 *   call revalidates the live account through `resolveCurrent`; no entry
 *   accepts a caller-supplied tenant/user/account. Provider API keys are
 *   WRITE-ONLY: sealed through the optional native secrets facility (OS
 *   keystore) inside model.provider.save, never read back across the ABI and
 *   refused typed when the facility is absent; agent.catalog claims NO
 *   execution availability.
 *
 * Honest boundaries: this is the identity + durable-data slice. No
 * networking, no fetch, no timers, no filesystem beyond the injected SQLite
 * binding, no model execution yet (Runs stay pending in the ledger until
 * the execution milestone), no UI-facing UUID generator (`@keeco/ids` v7
 * ids are minted here, inside the trusted context, with the native CSPRNG
 * only).
 */
import './shared-utf8.js'; // evaluated FIRST: installs TextEncoder when absent

import type { TrustedInitializePayload } from '../src/trusted-abi.js';
import { encodeUtf8 } from './shared-utf8.js';
import {
  TrustedEntryFailure,
  createTrustedEngineCore,
  type TrustedEntryHandler,
  type TrustedEngineInstance
} from './trusted-engine-core.js';
import { MobileSqliteDriver, MobileSqliteOpenError } from './sqlite-driver.js';
import {
  openMobileLocalIdentity,
  mobileLocalDefaultMetadata
} from './local-identity.js';
import type { SqliteAccountIdentityStore } from '@keeco/identity/portable';
import {
  buildTrustedSessionEntries,
  openTrustedSessionStores,
  type TrustedSessionStores
} from './trusted-session-entries.js';

/**
 * Sanitized account view — the ONLY account data that crosses the ABI.
 *
 * Since the phase-5 chat slice (2026-10-23) the view additionally carries the
 * account's OWNER USER row, read through the identity authority itself
 * (`ownerUser`): userId/tenantId/email/status/roles are the REAL persisted
 * projection (the bootstrap's own `identity_user_roles` → `roles` column),
 * never a UI-facing guess or a fabricated admin grant. The session token,
 * session id, credential rows and every digest still NEVER cross the ABI.
 */
export interface TrustedAccountView {
  accountId: string;
  displayName: string;
  email: string;
  ownerUser: {
    userId: string;
    tenantId: string;
    email: string;
    displayName: string;
    status: string;
    roles: string[];
  } | null;
}

/** Bundle global shape (pinned in TRUSTED-ABI.md). */
export interface KeeCoTrustedBundle {
  readonly abiVersion: string;
  install(host: unknown): TrustedEngineInstance;
  /** Facility-free UTF-8 probe for encoding-boundary verification. */
  readonly utf8: { encode(text: string): number[] };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Validates a bootstrap payload EXACTLY; garbage is refused, never coerced. */
function readBootstrapPayload(payload: unknown): { userAgent: string | null } | null {
  if (payload === null || payload === undefined) return { userAgent: null };
  if (!isObject(payload)) return null;
  for (const key of Object.keys(payload)) {
    if (key !== 'userAgent') return null;
  }
  const userAgent = payload['userAgent'];
  if (userAgent === undefined) return { userAgent: null };
  if (typeof userAgent !== 'string') return null;
  return { userAgent: userAgent.slice(0, 256) };
}

function buildInstall(): KeeCoTrustedBundle['install'] {
  return (host: unknown): TrustedEngineInstance => {
    // Trusted closure state — the session token NEVER leaves it.
    let driver: MobileSqliteDriver | undefined;
    let accounts: SqliteAccountIdentityStore | undefined;
    let sessionStores: TrustedSessionStores | undefined;
    let sessionToken: string | null = null;
    let bootstrapped = false;
    let bootstrapInFlight: Promise<TrustedAccountView> | null = null;

    const requireAccounts = (): SqliteAccountIdentityStore => {
      if (!accounts) {
        throw new TrustedEntryFailure(
          'trusted_not_initialized',
          'the trusted identity authority is not initialized'
        );
      }
      return accounts;
    };

    const sanitized = async (principal: {
      authentication: { accountId: string };
      displayName: string;
      email: string;
    }): Promise<TrustedAccountView> => {
      const store = requireAccounts();
      const accountId = principal.authentication.accountId;
      // A READ FAILURE IS NOT PROOF THE OWNER IS MISSING. It propagates as a
      // typed entry failure (the engine core degrades it to a redacted
      // `trusted_entry_failed` settlement); only a genuinely absent row is an
      // honest `ownerUser: null` — never a silently degraded fake view.
      const owner = await store.ownerUser(accountId);
      return {
        accountId,
        displayName: principal.displayName,
        email: principal.email,
        ownerUser: owner === null
          ? null
          : {
              userId: owner.userId,
              tenantId: owner.tenantId,
              email: owner.email,
              displayName: owner.displayName,
              status: owner.status,
              roles: [...owner.roles]
            }
      };
    };

    /** Revalidate through the authority; null = no live session. */
    const resolveCurrent = async (): Promise<TrustedAccountView | null> => {
      if (sessionToken === null) return null;
      const principal = await requireAccounts().resolve(sessionToken);
      if (principal === null) {
        // Missing/revoked/expired: no current account, never a replacement.
        sessionToken = null;
        return null;
      }
      return sanitized(principal);
    };

    const bootstrap: TrustedEntryHandler = async (payload) => {
      const accepted = readBootstrapPayload(payload);
      if (accepted === null) {
        throw new TrustedEntryFailure(
          'trusted_payload_invalid',
          'the entry payload does not match its allowed shape'
        );
      }
      if (bootstrapInFlight !== null) {
        // Concurrent bootstrap: JOIN the one in-flight attempt — a second
        // localDefault would race the singleton and mint two sessions.
        return bootstrapInFlight;
      }
      if (bootstrapped) {
        // Once per engine instance: revalidate, never silently re-login.
        const current = await resolveCurrent();
        if (current === null) {
          throw new TrustedEntryFailure(
            'trusted_entry_failed',
            'the default account session is no longer active on this engine instance'
          );
        }
        return current;
      }
      const attempt = (async (): Promise<TrustedAccountView> => {
        try {
          const login = await requireAccounts().localDefault(
            mobileLocalDefaultMetadata(
              accepted.userAgent === null ? {} : { userAgent: accepted.userAgent }
            )
          );
          sessionToken = login.login.token; // stays in the trusted closure
          return await sanitized(login.login.principal);
        } catch {
          throw new TrustedEntryFailure(
            'trusted_entry_failed',
            'the local default account bootstrap failed'
          );
        }
      })();
      bootstrapInFlight = attempt;
      try {
        const view = await attempt;
        bootstrapped = true;
        return view;
      } finally {
        bootstrapInFlight = null;
      }
    };

    const current: TrustedEntryHandler = async (payload) => {
      if (payload !== null && payload !== undefined) {
        throw new TrustedEntryFailure(
          'trusted_payload_invalid',
          'the entry payload does not match its allowed shape'
        );
      }
      return resolveCurrent();
    };

    const entries = new Map<string, TrustedEntryHandler>([
      ['account.bootstrap', bootstrap],
      ['account.current', current]
    ]);

    return createTrustedEngineCore({
      host,
      entries,
      hooks: {
        async onInitialize(payload: TrustedInitializePayload): Promise<void> {
          const facilities = payload.facilities;
          // Native CSPRNG for uuid's id minting: install the facility-backed
          // getRandomValues as the realm crypto ONLY when the realm has none
          // (a native-provided crypto is never clobbered). uuid resolves
          // `crypto.getRandomValues` lazily on first use, i.e. after this.
          const realm = globalThis as {
            crypto?: { getRandomValues?: unknown };
          };
          if (
            realm.crypto === undefined ||
            typeof realm.crypto.getRandomValues !== 'function'
          ) {
            realm.crypto = {
              getRandomValues: (bytes: Uint8Array): Uint8Array =>
                facilities.crypto.getRandomValues(bytes)
            };
          }
          // No structuredClone polyfill: a JSON round-trip clone silently
          // CHANGES values (Date→string, undefined dropped, NaN→null) instead
          // of throwing, which is worse than an honest absence. Nothing in
          // this slice's execution path clones yet; when a real need appears
          // it gets a validated-domain implementation, not a fake global.
          // Fail-closed takeover: everything acquired here is released on
          // any failure. The raw binding's lifecycle is OURS until the
          // driver has successfully taken it over: an open failure is
          // redacted here too, and if the driver could not release the
          // binding either, the native release is retried once before the
          // redacted error crosses. If the RELEASE itself fails after a
          // successful open, the driver reference is kept so the engine's
          // close retry can release it — a failed cleanup never swallows
          // the handle.
          let opened: MobileSqliteDriver;
          try {
            opened = MobileSqliteDriver.open(facilities.sqlite);
          } catch (openError) {
            let released =
              openError instanceof MobileSqliteOpenError && !openError.bindingRetained;
            if (!released) {
              try {
                facilities.sqlite.close();
                released = true;
              } catch {
                released = false;
              }
            }
            // Redacted: the raw native error never crosses the ABI — only
            // this fixed outcome does, with the honest release disposition.
            throw new TrustedEntryFailure(
              'trusted_facility_invalid',
              released
                ? 'initialization failed and every acquired resource was released'
                : 'initialization failed; resource release failed and the native binding is retained for the host to retry'
            );
          }
          try {
            accounts = await openMobileLocalIdentity(opened, {
              sessionTtlMs: payload.settings.sessionTtlMs,
              rememberMeTtlMs: payload.settings.rememberMeTtlMs,
              crypto: {
                sha256Hex: (text) => facilities.crypto.sha256Hex(text),
                randomUrlSafeToken: () => facilities.crypto.randomUrlSafeToken()
              },
              // The native clock drives identity's expiry decisions.
              now: () => new Date(facilities.clock.now())
            });
            driver = opened;
            // Phase 5b durable slice: the conversation stores open on the
            // SAME driver, after identity has claimed it. Any failure here
            // takes the same fail-closed path as identity's own open — the
            // stores' Node seams are installed from the SAME native crypto
            // facility identity uses.
            sessionStores = await openTrustedSessionStores(
              opened,
              {
                sha256Hex: (text) => facilities.crypto.sha256Hex(text),
                now: () => facilities.clock.now(),
                // Provider-key sealing AND opening (absent on hosts without
                // the facility: model.provider.save then refuses keys typed,
                // and saved credentials read 'unavailable'). open returns
                // null ONLY for a ref that names nothing stored; native
                // corrupt/tag-fail/locked failures throw typed errors.
                ...(facilities.secrets
                  ? {
                      sealSecret: (plaintext: string) => facilities.secrets!.seal(plaintext),
                      openSecret: (ref: string) => facilities.secrets!.open(ref)
                    }
                  : {})
              },
              async (tenantId, userId) => {
                // Only the LIVE account's owner may resolve to its
                // accountId — the identity authority decides, never a
                // caller-supplied pair.
                const live = await resolveCurrent();
                if (
                  live !== null &&
                  live.ownerUser !== null &&
                  live.ownerUser.tenantId === tenantId &&
                  live.ownerUser.userId === userId
                ) {
                  return live.accountId;
                }
                return null;
              }
            );
            const requireSessionStores = (): TrustedSessionStores => {
              if (!sessionStores) {
                throw new TrustedEntryFailure(
                  'trusted_not_initialized',
                  'the trusted session stores are not initialized'
                );
              }
              return sessionStores;
            };
            for (const [name, handler] of buildTrustedSessionEntries(
              requireSessionStores,
              resolveCurrent,
              { sha256Hex: (text) => facilities.crypto.sha256Hex(text), now: () => facilities.clock.now() }
            )) {
              entries.set(name, handler);
            }
          } catch {
            accounts = undefined;
            sessionStores = undefined;
            let released = true;
            try {
              await opened.close();
            } catch {
              released = false;
              driver = opened; // keep the handle for the close retry
            }
            // Redacted: the raw native error never crosses the ABI — only
            // this fixed outcome does, with the honest release disposition.
            throw new TrustedEntryFailure(
              'trusted_facility_invalid',
              released
                ? 'initialization failed and every acquired resource was released'
                : 'initialization failed; resource release failed and the handle is retained for the close retry'
            );
          }
        },
        async onResume(): Promise<void> {
          // Revalidate on resume through the authority itself. A revoked or
          // expired session reads back as no-current-account (no fallback);
          // an authority ERROR fails the resume redacted with the cached
          // session revoked and the engine left suspended (recoverable) —
          // never a successful resume on unverifiable state.
          if (sessionToken === null || !accounts) return;
          try {
            const principal = await accounts.resolve(sessionToken);
            if (principal === null) sessionToken = null;
          } catch {
            sessionToken = null;
            throw new TrustedEntryFailure(
              'trusted_entry_failed',
              'the session could not be revalidated on resume'
            );
          }
        },
        async onClose(): Promise<void> {
          // Idempotent and retryable: the driver reference is cleared only
          // AFTER its close resolves, so a failed close can be retried.
          accounts = undefined;
          sessionStores = undefined;
          sessionToken = null;
          if (driver) {
            const closing = driver;
            try {
              await closing.close();
            } catch {
              // Redacted: the raw native release error never crosses the
              // ABI; the handle is kept so an explicit close can retry it.
              throw new TrustedEntryFailure(
                'trusted_facility_invalid',
                'the native resource release failed; the handle is retained and close may be retried'
              );
            }
            if (driver === closing) driver = undefined;
          }
        }
      }
    });
  };
}

/**
 * The bundle's single value. Evaluating the bundle assigns it to
 * `globalThis.keecoTrusted` (the ONLY global it writes) — the IIFE build
 * keeps this side effect verbatim, so the evaluated global IS this object
 * (`abiVersion` / `install` / `utf8`), never a namespace wrapper.
 */
const keecoTrusted: KeeCoTrustedBundle = {
  abiVersion: '1.0',
  install: buildInstall(),
  // Facility-free UTF-8 probe (byte values, not Uint8Array, so hosts without
  // typed-array bridging can still verify the encoding boundary).
  utf8: {
    encode: (text: string): number[] => [...encodeUtf8(text)]
  }
};

(globalThis as { keecoTrusted?: KeeCoTrustedBundle }).keecoTrusted = keecoTrusted;
