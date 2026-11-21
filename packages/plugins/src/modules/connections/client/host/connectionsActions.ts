/**
 * Connection action wiring (A05, design I07/I12 read-write side).
 *
 * The renderer's half of A02's frozen device-trust surface:
 *
 *   POST /api/v1/connectors/devices/pairing/invitations          issue a one-time pairing code
 *   POST /api/v1/connectors/devices/pairing/invitations/revoke   revoke an unused invitation
 *   POST /api/v1/connectors/devices/credentials/rotate   rotate THIS device's credential
 *   POST /api/v1/connectors/devices/credentials/status   gate-check a device key
 *
 * Honesty rules:
 * - the issued code is returned exactly once; nothing here stores, logs or
 *   re-derives it, and the UI must say so before it is dismissed;
 * - a rotated credential response is the authority's own receipt — the client
 *   never keeps the new key, because it never generated it;
 * - an unknown device key answers `null` with 200 (no existence leak), so
 *   `null` is a real answer and not an error;
 * - `rotate`/`status` need a device key that lives with the host (the keychain
 *   owner), not in the renderer. Callers pass it in; the browser UI must not
 *   fabricate one.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deviceCredentialRotatedSchema,
  deviceCredentialStatusSchema,
  pairingInvitationIssuedSchema,
  type DeviceCredentialRotatedDto,
  type DeviceCredentialStatusDto,
  type PairingInvitationIssuedDto
} from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';

export const PAIRING_INVITATIONS_PATH = '/api/v1/connectors/devices/pairing/invitations';
export const PAIRING_REVOKE_PATH = '/api/v1/connectors/devices/pairing/invitations/revoke';
export const DEVICE_ROTATE_PATH = '/api/v1/connectors/devices/credentials/rotate';
export const DEVICE_STATUS_PATH = '/api/v1/connectors/devices/credentials/status';

/** Strict boundary: a drifted invitation receipt is not displayed. */
export function parseIssuedInvitation(value: unknown): PairingInvitationIssuedDto {
  const parsed = pairingInvitationIssuedSchema.safeParse(value);
  if (!parsed.success) throw new Error('pairing_invitation_invalid');
  return parsed.data;
}

export function parseRotatedCredential(value: unknown): DeviceCredentialRotatedDto {
  const parsed = deviceCredentialRotatedSchema.safeParse(value);
  if (!parsed.success) throw new Error('device_credential_rotate_invalid');
  return parsed.data;
}

/** `null` is the route's own "unknown key" answer (no existence leak). */
export function parseCredentialStatus(value: unknown): DeviceCredentialStatusDto | null {
  if (value === null) return null;
  const parsed = deviceCredentialStatusSchema.safeParse(value);
  if (!parsed.success) throw new Error('device_credential_status_invalid');
  return parsed.data;
}

export interface IssueInvitationInput {
  /** Defaults live in the port; the UI only sets these when the user asks. */
  ttlMs?: number;
  maxAttempts?: number;
}

/**
 * Issues one `device-connect` invitation. The response carries the raw code
 * exactly once; callers must show it immediately and must not persist it.
 */
export function useIssuePairingInvitation() {
  return useMutation({
    mutationFn: async (input: IssueInvitationInput = {}): Promise<PairingInvitationIssuedDto> => {
      const raw = await apiRequest<unknown>(PAIRING_INVITATIONS_PATH, {
        method: 'POST',
        body: {
          purpose: 'device-connect',
          ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }),
          ...(input.maxAttempts === undefined ? {} : { maxAttempts: input.maxAttempts })
        }
      });
      return parseIssuedInvitation(raw);
    }
  });
}

/** Revokes an invitation that has not been consumed. 204 carries no body. */
export function useRevokePairingInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (invitationId: string): Promise<void> => {
      await apiRequest<unknown>(PAIRING_REVOKE_PATH, {
        method: 'POST',
        body: { invitationId }
      });
      await client.invalidateQueries({ queryKey: ['connections-view'] });
    }
  });
}

/**
 * Rotates this device's credential to `nextDeviceKey`. The key must already be
 * generated and stored by the keychain owner (the desktop host); the renderer
 * never invents one and never holds the plaintext after the call.
 */
export function useRotateDeviceCredential() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (nextDeviceKey: string): Promise<DeviceCredentialRotatedDto> => {
      if (nextDeviceKey === '') throw new Error('device_rotation_key_missing');
      const raw = await apiRequest<unknown>(DEVICE_ROTATE_PATH, {
        method: 'POST',
        body: { nextDeviceKey }
      });
      await client.invalidateQueries({ queryKey: ['connections-view'] });
      return parseRotatedCredential(raw);
    }
  });
}

/**
 * Gate-checks a device key (pre-session proof). Disabled without a key: the
 * route requires one and the renderer has no legitimate source of its own.
 */
export function useDeviceCredentialStatus(deviceKey: string | null) {
  return useQuery({
    queryKey: ['device-credential-status', deviceKey],
    enabled: deviceKey !== null && deviceKey !== '',
    retry: false,
    staleTime: 15_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (deviceKey === null || deviceKey === '') {
        throw new Error('device_credential_key_missing');
      }
      const raw = await apiRequest<unknown>(DEVICE_STATUS_PATH, {
        method: 'POST',
        signal,
        body: { deviceKey }
      });
      return parseCredentialStatus(raw);
    }
  });
}
