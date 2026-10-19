import type { Plugin } from '@keeco/cordis';
import { createSqliteSessionPersistencePlugin } from '@keeco/plugin-platform';
import {
  AccountClaimAuthorizer,
  SqliteAccountIdentityStore,
  SqliteDeviceAuthorizationStore,
  SqliteDeviceTrustStore,
  type IdentityCryptoPort,
  type OutboundCredentialSealer
} from '@keeco/identity';
import { createCompositionPlugin, createCompositionRevision } from './preset.js';
import type { CompositionEntry } from './profiles/index.js';
import { sqliteOwnerRegistration } from './sqlite-owner.js';
import type { PluginRegistration } from './mount.js';

/** Storage slice of desktop-lite; this does not claim an identity, RunStore or
 * mobile implementation. Unsupported full-node capabilities are not mounted.
 * The SQLite owner itself is the shared single-owner module, not a private one. */
export const desktopLiteStorageProfile = [
  { id: 'storage-sqlite', name: '@keeco/storage-sqlite' },
  { id: 'session-persistence-sqlite', name: '@keeco/session-persistence-sqlite' },
  { id: 'desktop-lite-identity', name: '@keeco/desktop-lite-identity' }
] as const satisfies readonly CompositionEntry[];

/**
 * The lite host's identity slice (five-agent doc line 50: this file is A02's
 * composition voice). Opt-in via `identity: true` — existing mounts keep their
 * shape. Mounts over the SAME owner (inject, never a second open): stable
 * default account (I01/I02), the first-cloud-claim decision face with its
 * import + default-pointer repair (I14/I02), device pairing/trust (I03/I15)
 * and the cross-end authorization cache with offline hard deadlines (I05/H14).
 *
 * Capability isolation (goal line 18): every crypto-touching face takes an
 * injectable `crypto`; hosts without the Node reference register their own
 * IdentityCryptoPort through the platform registry instead of a Node worker.
 */
export interface DesktopLiteIdentityServices {
  readonly accounts: SqliteAccountIdentityStore;
  readonly claims: AccountClaimAuthorizer;
  readonly deviceAuthorization: SqliteDeviceAuthorizationStore;
  readonly deviceTrust: SqliteDeviceTrustStore;
}

export interface DesktopLiteIdentityOptions {
  readonly sessionTtlMs?: number;
  readonly rememberMeTtlMs?: number;
  readonly now?: () => Date;
  /** Non-Node hosts inject their portable capability; default = registry. */
  readonly crypto?: IdentityCryptoPort;
  /**
   * P1 repair (A02 request 2, 2026-10-18): the host-keyring sealer for the
   * outbound credential registry. This plugin scope has no SecretsAccess (and
   * must not mint keys), so the host assembles the adapter and injects it.
   * Absent ⇒ outbound write/read refuse honestly with
   * OUTBOUND_SECRETS_UNAVAILABLE; the endpoint face keeps answering facts.
   */
  readonly outboundSealer?: OutboundCredentialSealer;
}

declare module '@keeco/cordis' {
  interface Context {
    desktopLiteIdentity: DesktopLiteIdentityServices;
  }
}

export function desktopLiteIdentityRegistration(
  options: DesktopLiteIdentityOptions = {}
): PluginRegistration {
  return {
    name: '@keeco/desktop-lite-identity',
    plugin: {
      name: 'keeco-desktop-lite-identity',
      inject: ['sqliteDatabase'],
      provide: ['desktopLiteIdentity'],
      async apply(ctx) {
        const db = ctx.sqliteDatabase;
        const accounts = await SqliteAccountIdentityStore.open(db, {
          sessionTtlMs: options.sessionTtlMs ?? 10 * 60_000,
          rememberMeTtlMs: options.rememberMeTtlMs ?? 60 * 60_000,
          ...(options.now === undefined ? {} : { now: options.now })
        });
        const claims = await AccountClaimAuthorizer.open(db, {
          accounts,
          ...(options.now === undefined ? {} : { now: options.now })
        });
        const deviceAuthorization = await SqliteDeviceAuthorizationStore.open(db, {
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.crypto === undefined ? {} : { crypto: options.crypto })
        });
        const deviceTrust = await SqliteDeviceTrustStore.open(db, {
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.crypto === undefined ? {} : { crypto: options.crypto }),
          ...(options.outboundSealer === undefined
            ? {}
            : { outboundSealer: options.outboundSealer })
        });
        ctx.provide('desktopLiteIdentity', {
          accounts,
          claims,
          deviceAuthorization,
          deviceTrust
        } satisfies DesktopLiteIdentityServices);
      }
    }
  };
}

export interface DesktopLiteStoragePluginOptions extends DesktopLiteIdentityOptions {
  /** Opt in to the identity slice; existing mounts are unchanged without it. */
  readonly identity?: boolean;
}

export function createDesktopLiteStoragePlugin(
  filename: string,
  options: DesktopLiteStoragePluginOptions = {}
): Plugin {
  const mountIdentity = options.identity === true;
  const entries: CompositionEntry[] = desktopLiteStorageProfile.map((entry) =>
    entry.id === 'desktop-lite-identity' && !mountIdentity
      ? { ...entry, disabled: true }
      : { ...entry }
  );
  const registrations: PluginRegistration[] = [
    sqliteOwnerRegistration(filename),
    {
      name: '@keeco/session-persistence-sqlite',
      plugin: {
        name: 'keeco-session-persistence-sqlite',
        inject: ['sqliteDatabase'],
        async apply(ctx) {
          await ctx.plugin(createSqliteSessionPersistencePlugin(ctx.sqliteDatabase));
        }
      }
    }
  ];
  if (mountIdentity) registrations.push(desktopLiteIdentityRegistration(options));
  return createCompositionPlugin(
    createCompositionRevision('desktop-lite-storage', entries),
    registrations
  );
}
