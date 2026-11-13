import type { AppOwner, Principal } from '@keeco/contracts';
import { principalScope } from '@keeco/contracts';
import { sha256Hex } from '@keeco/contracts/sha256';
import { ApplicationError, type ApplicationConnectionAuthority } from '@keeco/app-store';
import type { ConnectionCoreStore, ConnectionsHost } from '@keeco/connections';

/** References the existing connection owner. No credentials, implicit login or outbound IO. */
export function applicationConnectionAuthority(options: {
  core: Pick<ConnectionCoreStore, 'connectionOf'>;
  host(): ConnectionsHost | undefined;
  principal(owner: AppOwner): Promise<Principal | null>;
}): ApplicationConnectionAuthority {
  return {
    async inspect({ installation, requirement, binding }) {
      // This owner accepts only an existing connection reference. Authentication
      // and provider configuration stay in its own setup flow, never App storage.
      if (Object.keys(binding.configuration).length) throw new ApplicationError('app_invalid');
      const host = options.host();
      if (!host?.available || !host.management) throw new ApplicationError('app_unavailable');
      const principal = await options.principal(installation.owner);
      const scope = principal && principalScope(principal);
      if (!principal || !scope) return null;
      const row = await options.core.connectionOf(binding.authority.reference);
      if (!row || row.tenantId !== scope.tenantId || row.userId !== scope.userId) return null;
      const provider = host.registry.providerOf(row.providerId);
      if (
        !provider ||
        !provider.authMethods.some((method) => method === row.authMethod) ||
        !host.registry.authMethodOf(row.authMethod)
      )
        throw new ApplicationError('app_unavailable');
      if (
        requirement.adapter === 'mcp'
          ? row.authMethod !== 'mcp'
          : row.providerId !== requirement.adapter
      )
        return null;
      await host.management.authorizeConnection(principal, row.connectionId, 'connection.bind');
      if (
        options.host() !== host ||
        !host.available ||
        host.registry.providerOf(row.providerId) !== provider
      )
        throw new ApplicationError('app_unavailable');
      const current = await options.core.connectionOf(row.connectionId);
      if (JSON.stringify(current) !== JSON.stringify(row))
        throw new ApplicationError('app_conflict');
      const expired =
        row.expiresAt !== null &&
        (!Number.isFinite(Date.parse(row.expiresAt)) || Date.parse(row.expiresAt) <= Date.now());
      return {
        state:
          row.status === 'revoked' || row.status === 'revoke_pending'
            ? 'revoked'
            : row.status === 'reauth_required' || expired
              ? 'expired'
              : 'connected',
        revision: sha256Hex(
          JSON.stringify([
            row.connectionId,
            row.tenantId,
            row.userId,
            row.providerId,
            row.providerAppId,
            row.externalAccountId,
            row.authMethod,
            row.grantedScopes,
            row.enabledOperations,
            row.credentialRevision,
            row.expiresAt,
            row.status
          ])
        )
      };
    }
  };
}
