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
 *   `model.provider.save` / `model.model.save` —
 *   registered during initialize by `trusted-session-entries.ts` over the
 *   REAL SqliteRunStore / SqliteSessionStore / SqliteModelCatalogStore on
 *   the SAME driver (one owner file, per-domain schema versions). Every
 *   call revalidates the live account through `resolveCurrent`; no entry
 *   accepts a caller-supplied tenant/user/account. Provider API keys are
 *   WRITE-ONLY: sealed through the optional native secrets facility (OS
 *   keystore) inside model.provider.save, never read back across the ABI and
 *   refused typed when the facility is absent.
 * - phase 5d authorized-model entries (enterprise round, 2026-10-23):
 *   `model.catalog` / `model.default.get` / `model.default.save` plus
 *   `runtime.modes` / `agent.catalog`, registered by
 *   `trusted-model-entries.ts` over the SAME chat stores and the SAME
 *   connected-models registrar the execution lane composed — desktop
 *   route semantics, computed availability, no second model authority.
 *
 * Honest boundaries: this is the identity + durable-data + chat-execution
 * slice. No filesystem beyond the injected SQLite binding, no UI-facing UUID
 * generator (`@keeco/ids` v7 ids are minted here, inside the trusted context,
 * with the native CSPRNG only). Networking and timers exist ONLY as the
 * standard realm surface built over the host's bounded native facilities
 * (phase 5d): a host that omits them gets a realm with no fetch and no
 * timers — model execution is then honestly reported unavailable, never
 * polyfilled.
 */
import './shared-utf8.js'; // evaluated FIRST: installs TextEncoder when absent

import { installRealmUrlStandard } from './realm-url.js';
import {
  installRealmStandardFacilities,
  type RealmStandardHandle
} from './realm-standard.js';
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
import {
  buildTrustedChatEntries,
  openTrustedChatServices,
  type TrustedChatServices
} from './trusted-chat-entries.js';
import { buildTrustedModelEntries } from './trusted-model-entries.js';
import {
  buildTrustedAccountConnectionEntries,
  hasAadSecretsFace,
  openTrustedAccountConnections,
  type TrustedAccountConnectionServices
} from './trusted-account-connection-entries.js';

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
    let realmStandard: RealmStandardHandle | undefined;
    let accounts: SqliteAccountIdentityStore | undefined;
    let sessionStores: TrustedSessionStores | undefined;
    let chatServices: TrustedChatServices | undefined;
    let connectionServices: TrustedAccountConnectionServices | undefined;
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
        // A live owner exists: arm the execution lane's interval/first kick
        // NOW (restart reconciliation starts with the session, never before).
        chatServices?.begin();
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
          // of throwing, which is worse than an honest absence. The realm
          // standard facilities (below) install a FAITHFUL deep clone over
          // the clonable domain that throws on anything it cannot preserve —
          // never a silently-changing fake.
          // Phase 5d realm standards: when the host injects the async event
          // pump with the http/timers facilities, the standard surface
          // (fetch/Response streams, AbortController, TextDecoder, FormData,
          // structuredClone, the timer family) is installed over them BEFORE
          // any store or service opens — the execution lane composes against
          // a realm whose globals already exist or honestly never will.
          if (facilities.http && facilities.timers && facilities.async) {
            // The enterprise lane's URL consumers (authorizationOrigin, the
            // connected-model authority's canonical href comparisons and the
            // websocket upgrade) ride the same standard surface — installed
            // lazily HERE, so the globals exist only once the host injected
            // the standard facilities and never at bundle load.
            await installRealmUrlStandard();
            realmStandard = installRealmStandardFacilities({
              http: facilities.http,
              timers: facilities.timers,
              async: facilities.async
            });
          }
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
            // Phase 5d enterprise connection lane: the SAME account-connection
            // owners the desktop composes (SqliteDeviceTrustStore +
            // SqliteAccountConnections + the shared device-authorization flow)
            // on the SAME driver, with the AAD secrets face adapting to the
            // OutboundCredentialSealer contract. Opened BEFORE the chat
            // services: the execution lane's enterprise model federation is
            // composed over these SAME links/credentials (LocalConnectedModels
            // in trusted-chat-entries), so a host that opened them must hand
            // the live owners to the chat composition, not a later null.
            // Opened ONLY when the host injected that face — without it there
            // is no honest enterprise credential path, and both the connection
            // entries and the enterprise model lane stay absent (the transport
            // answers its typed unavailability) instead of degrading to a
            // binding-less seal. Pending handoffs live in the flow's memory
            // and die with this engine instance (a restart abandons them
            // safely); nothing here holds a resource the driver close does not
            // already release.
            if (facilities.secrets && hasAadSecretsFace(facilities.secrets)) {
              connectionServices = await openTrustedAccountConnections(
                opened,
                facilities.secrets,
                {
                  deviceName: 'KeeCo Android 应用',
                  userAgent: 'KeeCo Android',
                  newDeviceKey: () => facilities.crypto.randomUrlSafeToken(),
                  crypto: {
                    sha256Hex: (text) => facilities.crypto.sha256Hex(text),
                    randomUrlSafeToken: () => facilities.crypto.randomUrlSafeToken()
                  },
                  now: () => new Date(facilities.clock.now())
                }
              );
            }
            // Phase 5d chat execution slice: the REAL SessionService +
            // SqliteSessionAdmission AND the personal-local execution lane
            // (model target over the catalog credentials, binding authority,
            // AgentRunService, session execution port, single-flight session
            // loop, preview hub) on the same driver/stores, after the
            // sessions domain and agent_runs schema exist (the same order the
            // desktop personal-local composition uses). The run service
            // composes lazily over the LIVE owner — see trusted-chat-entries —
            // and the enterprise connection owners (when the lane above
            // opened) ride the SAME composition: connected models federate
            // through the SAME links/credentials with NO personal provider
            // key, while a host without the lane composes personal-local only.
            const enterpriseConnections = connectionServices
              ? {
                  links: connectionServices.links,
                  credentials: connectionServices.credentials
                }
              : null;
            chatServices = await openTrustedChatServices(
              opened,
              requireSessionStores(),
              resolveCurrent,
              () => facilities.clock.now(),
              enterpriseConnections
            );
            const requireChatServices = (): TrustedChatServices => {
              if (!chatServices) {
                throw new TrustedEntryFailure(
                  'trusted_not_initialized',
                  'the trusted chat services are not initialized'
                );
              }
              return chatServices;
            };
            for (const [name, handler] of buildTrustedChatEntries(
              requireChatServices,
              resolveCurrent,
              'personal'
            )) {
              entries.set(name, handler);
            }
            // Phase 5d authorized-model round: `model.catalog` /
            // `model.default.get` / `model.default.save` plus the moved
            // `runtime.modes` / `agent.catalog`, over the SAME chat stores and
            // the SAME connected-models registrar the execution lane above
            // composed (no second model owner). Registered AFTER the chat
            // entries: these handlers read the composition, so a service-less
            // realm can never answer a model question.
            for (const [name, handler] of buildTrustedModelEntries(
              requireChatServices,
              resolveCurrent
            )) {
              entries.set(name, handler);
            }
            if (connectionServices !== undefined) {
              for (const [name, handler] of buildTrustedAccountConnectionEntries(
                opened,
                () => {
                  if (!connectionServices) {
                    throw new TrustedEntryFailure(
                      'trusted_not_initialized',
                      'the account connection lane is not initialized'
                    );
                  }
                  return connectionServices;
                },
                resolveCurrent
              )) {
                entries.set(name, handler);
              }
            }
          } catch {
            accounts = undefined;
            sessionStores = undefined;
            const failingChat = chatServices;
            chatServices = undefined;
            connectionServices = undefined;
            // Same close ordering as onClose for a partially-initialized
            // chat lane (it can exist when a LATER initialize step failed):
            // shutdown authority first, transport second, then quiesce — so
            // a failed initialization never leaks a running pump or jobs.
            failingChat?.fence();
            realmStandard?.dispose();
            realmStandard = undefined;
            let released = true;
            try {
              await failingChat?.quiesce();
            } catch {
              // Initialization is already failing; the durable ledger keeps
              // the Run truth and the next open's recovery owns the leases.
              // This is an ATTEMPT report, not a durability claim.
            }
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
          // Idempotent and retryable: NO owner reference is cleared until its
          // own release step succeeds, so a failed close keeps the full
          // closing state and can be retried (a retry that "succeeds" by
          // forgetting unfinished ownership would be a lie).
          const closingChat = chatServices;
          // 1. SHUTDOWN AUTHORITY FIRST (R6 ordering), with OWNERSHIP INTACT:
          // the fence freezes run-service composition, sets the composed
          // service's closing flag (no new claim can be admitted) and aborts
          // every inflight dispatch controller with the process-shutdown
          // reason — all synchronously. The identity/session references stay
          // LIVE here on purpose: an in-flight revalidation pass that runs
          // during the drain must still resolve the real owner, or it would
          // misread the closing realm as missing_service and REVOKE the run
          // (a fake cancellation the shared recovery contract forbids).
          closingChat?.fence();
          // 2. Transport disposal AFTER the fence: cancels live http jobs and
          // settles their waiters synchronously, so an in-flight execution
          // pass fails fast instead of hanging on a held-open stream, and an
          // aborted continuation can no longer arm a retry or write a fresh
          // receipt — the authority it would consult already said no.
          // dispose() is idempotent.
          realmStandard?.dispose();
          realmStandard = undefined;
          // 3. Quiesce the execution lane before releasing its owner: stop
          // the admission ticks, wait out the in-flight single-flight pass,
          // and await the BACKGROUND dispatch chains (pump.stop alone never
          // owns those). No Run is marked canceled — unfinished leases stay
          // recovery-owned for the next engine over the same durable ledger.
          // A quiesce FAILURE keeps every owner reachable for an honest
          // close RETRY; nothing is claimed durable without evidence.
          try {
            await closingChat?.quiesce();
          } catch {
            throw new TrustedEntryFailure(
              'trusted_facility_invalid',
              'execution quiesce failed during close; every owner is retained and close may be retried'
            );
          }
          // 4. Only after the drain succeeded does the closing engine drop
          // its identity/session ownership; from here entries refuse typed.
          accounts = undefined;
          sessionStores = undefined;
          chatServices = undefined;
          connectionServices = undefined;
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
