/**
 * Computer-use guidance face (WP08 follow-up, 2026-10-17 slice ①) — the
 * read-only server surface behind the admin console guidance page:
 *
 *   GET /api/v1/interactions/computer-use/status
 *
 * The page answers ONE operator question honestly: "why is computer.* not
 * usable on this machine yet, and what must I do about it?" Three layers of
 * truth, each reported separately because each has a different remedy:
 *
 *   1. driver pin — the boot-time verifyDriverInstallation verdict over the
 *      config-pinned binary (operator fixes YAML/the installation);
 *   2. composition — whether the plugin actually mounted (missing artifact /
 *      identity planes are composition facts, not user actions);
 *   3. macOS TCC — the provider's LIVE probe (check_permissions through the
 *      driver itself, read-only, 5s provider cache): Accessibility and Screen
 *      Recording granted to the driver binary. Granting is a user action in
 *      System Settings; this code never retries a pending grant in a loop.
 *
 * Authorization matches the ops-status family: the session must resolve an
 * authoritative account and the caller needs `sandbox.read`. The route is
 * registered unconditionally — an unconfigured deployment answers
 * `{ configured: false }` instead of 404, so the page can guide the operator
 * to the YAML section rather than dead-ending.
 */

import { z } from 'zod';
import { sameOrigin } from './management-credentials.js';
import type { FastifyInstance } from 'fastify';
import type { ProviderCapabilities } from '@keeco/interaction-contracts';
import {
  classifyDriver,
  classifyOsAuthorization,
  classifyReachability,
  type KeeCoComputerGrant
} from './interaction-availability.js';

/** The config-pinned driver facts; no secret material, only digests/paths. */
export interface ComputerUseDriverConfig {
  readonly driverBinary: string;
  readonly driverVersion: string;
  readonly driverSha256: string;
  readonly driverSocket?: string | null;
}

/**
 * Structural slice of the computer-use plugin bundle
 * (`@keeco/plugins/builtin/computer`) the route consumes — describeSnapshot() is
 * the LIVE capability probe; tests inject a stub without composing a plugin.
 */
export interface ComputerUseStatusPlugin {
  describeSnapshot(): Promise<{ at: number; value: ProviderCapabilities }>;
}

export interface InteractionComputerUseStatusOptions {
  /** The parsed computerUse config section; null = not configured. */
  readonly computerUse: ComputerUseDriverConfig | null;
  /** Boot verification failure (already resolved in app.ts); null = verified. */
  readonly driverFailure: string | null;
  /** The composed plugin, or null when the family stayed absent. */
  readonly plugin: ComputerUseStatusPlugin | null;
  /** Human-readable composition blockers beyond the driver (plane absence). */
  readonly composeBlockers: readonly string[];
  /** Directory authorization — composition binds `sandbox.read`. */
  readonly authorize: (user: { id: string; tenantId: string }) => Promise<boolean>;
  /**
   * Account KeeCo grant for computer use. Absent or a thrown read is unknown,
   * never an implied grant.
   */
  readonly setting?: {
    read(accountId: string): Promise<{ enabled: boolean; revision: number }>;
    set(
      accountId: string,
      enabled: boolean,
      revision: number
    ): Promise<{ enabled: boolean; revision: number }>;
  };
  readonly keecoAuthorization?: (accountId: string) => Promise<KeeCoComputerGrant>;
}

export function registerInteractionComputerUseStatusRoute(
  app: FastifyInstance,
  options: InteractionComputerUseStatusOptions
) {
  if (options.setting)
    app.post('/api/v1/interactions/computer-use/enabled', async (request, reply) => {
      const principal = request.sessionPrincipal;
      if (
        !principal?.accountId ||
        !sameOrigin(request) ||
        !(await options.authorize({ id: principal.user.id, tenantId: principal.user.tenantId }))
      )
        return reply.code(403).send({ error: { code: 'computer_account_required' } });
      const input = z
        .strictObject({ enabled: z.boolean(), revision: z.number().int().nonnegative() })
        .safeParse(request.body);
      if (!input.success)
        return reply.code(400).send({ error: { code: 'invalid_computer_setting' } });
      try {
        return await options.setting!.set(
          principal.accountId,
          input.data.enabled,
          input.data.revision
        );
      } catch {
        return reply.code(409).send({ error: { code: 'computer_setting_unavailable' } });
      }
    });
  app.get('/api/v1/interactions/computer-use/status', async (request, reply) => {
    const principal = request.sessionPrincipal;
    if (!principal?.accountId)
      return reply.code(403).send({
        error: {
          code: 'account_resolution_required',
          message: '会话未能解析到权威账号（accountId）。'
        }
      });
    if (!(await options.authorize({ id: principal.user.id, tenantId: principal.user.tenantId })))
      return reply.code(403).send({
        error: {
          code: 'permission_required',
          message: '需要 sandbox.read 权限查看 Computer Use 状态。'
        }
      });

    // LIVE probe: describeSnapshot() runs the driver's read-only check_permissions
    // (the provider caches 5s). A probe failure is an honest field, never a
    // fake capability list — the same posture the provider itself encodes.
    let capabilities: ProviderCapabilities | null = null;
    let probedAt: string | null = null;
    let probeError: string | null = null;
    if (options.plugin) {
      try {
        const snapshot = await options.plugin.describeSnapshot();
        probedAt = new Date(snapshot.at).toISOString();
        capabilities = snapshot.value;
      } catch (error) {
        probeError = error instanceof Error ? error.message : String(error);
      }
    }
    let keecoAuthorization: KeeCoComputerGrant = 'unknown';
    const setting = await options.setting?.read(principal.accountId).catch(() => undefined);
    if (setting) keecoAuthorization = setting.enabled ? 'granted' : 'denied';
    else if (options.keecoAuthorization) {
      try {
        keecoAuthorization = await options.keecoAuthorization(principal.accountId);
      } catch {
        keecoAuthorization = 'unknown';
      }
    }
    return reply.code(200).send({
      ...(setting ? { setting } : {}),
      configured: options.computerUse !== null,
      driver:
        options.computerUse === null
          ? null
          : {
              binaryPath: options.computerUse.driverBinary,
              version: options.computerUse.driverVersion,
              sha256: options.computerUse.driverSha256,
              verified: options.driverFailure === null,
              failure: options.driverFailure
            },
      composed: options.plugin !== null,
      permissionHost:
        options.computerUse?.driverSocket && process.platform === 'darwin'
          ? { name: 'KeeComputerUse', settingsUrl: 'keeco-computer-use://permissions' }
          : null,
      ...(options.plugin === null && options.computerUse !== null
        ? { composeBlockers: [...options.composeBlockers] }
        : {}),
      capabilities,
      probedAt,
      probeError,
      gates: {
        driver: classifyDriver({
          ...(setting ? { setting } : {}),
          configured: options.computerUse !== null,
          verified: options.computerUse !== null && options.driverFailure === null
        }),
        reachability: classifyReachability({
          probeError,
          capabilities:
            options.driverFailure === null && options.plugin !== null ? capabilities : null
        }),
        keecoAuthorization,
        osAuthorization: classifyOsAuthorization(
          options.driverFailure === null && options.plugin !== null && !probeError
            ? capabilities?.permissionStates
            : null
        )
      }
    });
  });
}
