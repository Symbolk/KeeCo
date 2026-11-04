import type { BoundTool, ExecutionPrincipal, RunRecord } from '@keeco/agent-runtime';
import type { SessionConnectorSelection } from '@keeco/contracts';
import { AppStoreError } from '@keeco/app-store';
import {
  ConnectionInvokeError,
  type ConnectionCoreStore,
  type ConnectionInvocationService,
  type ConnectionInvocationAuthorityContext
} from '@keeco/connections';
import type { AppStoreHttpHost } from '@keeco/plugins/composition';

/** Installs are references on the original tool binding, never a separate execution authority. */
export class LocalHttpApplicationExecution {
  constructor(
    private readonly options: {
      host(): AppStoreHttpHost | undefined;
      invocation(): ConnectionInvocationService | null;
      core: Pick<ConnectionCoreStore, 'connectionOf'>;
      actorActive(principal: ExecutionPrincipal): Promise<boolean>;
    }
  ) {}
  private async owner(principal: ExecutionPrincipal) {
    const local = principal.localOwnerAuthentication;
    if (!local || principal.subject.kind !== 'user' || !(await this.options.actorActive(principal)))
      throw new AppStoreError('app_store_forbidden');
    return { kind: 'local-owner' as const, id: local.ownerId };
  }
  async resolve(
    principal: ExecutionPrincipal,
    selections: readonly SessionConnectorSelection[]
  ): Promise<readonly BoundTool[]> {
    const owner = await this.owner(principal);
    const host = this.options.host(),
      invocation = this.options.invocation();
    if (!host || !invocation) throw new AppStoreError('app_store_host_unavailable');
    const tools: BoundTool[] = [];
    for (const selection of selections) {
      if (!selection.storeInstallationId || selection.connectorId !== 'http-request')
        throw new AppStoreError('app_store_admission_denied');
      const resolved = await host.binding(owner, selection.storeInstallationId);
      if (
        resolved.credential.connectionId !== selection.connectionId ||
        resolved.credential.tenantId !== principal.tenantId
      )
        throw new AppStoreError('app_store_forbidden');
      const row = await this.options.core.connectionOf(selection.connectionId);
      if (
        !row ||
        row.tenantId !== principal.tenantId ||
        row.userId !== principal.subject.id ||
        row.providerId !== 'http-request' ||
        row.status !== 'active'
      )
        throw new AppStoreError('app_store_forbidden');
      for (const operation of selection.operations) {
        const entry = invocation.operationOf(selection.connectorId, operation);
        if (
          !entry ||
          !['get', 'post'].includes(operation) ||
          !entry.requiredScopes.every((scope) => row.grantedScopes.includes(scope)) ||
          (row.enabledOperations.length && !row.enabledOperations.includes(operation))
        )
          throw new AppStoreError('app_store_admission_denied');
        tools.push({
          capability: `connector.http-request.${operation}`,
          capabilityVersion: entry.version,
          plugin: null,
          operations: [operation],
          connector: {
            connectorId: 'http-request',
            connectionId: selection.connectionId,
            ownerAccountId: null,
            ownerId: owner.id,
            visibility: 'personal',
            accountLabel: row.displayLabel?.trim().slice(0, 200) || 'HTTP 服务授权',
            grantedOperations: [...selection.operations],
            storeBinding: resolved.binding
          }
        });
      }
      await host.assertBinding(owner, resolved.binding, selection.connectionId);
    }
    return tools;
  }
  async validate(input: {
    run: RunRecord;
    tool: BoundTool;
    authority: ConnectionInvocationAuthorityContext;
  }) {
    try {
      const principal = input.run.binding?.principal;
      const pin = input.tool.connector;
      if (
        !principal ||
        !pin?.storeBinding ||
        !pin.connectionId ||
        pin.connectorId !== 'http-request'
      )
        throw new AppStoreError('app_store_admission_denied');
      const owner = await this.owner(principal),
        host = this.options.host();
      if (
        !host ||
        pin.ownerId !== owner.id ||
        input.authority.connection.connectionId !== pin.connectionId ||
        input.authority.connector.id !== 'http-request'
      )
        throw new AppStoreError('app_store_forbidden');
      const credential = await host.assertBinding(owner, pin.storeBinding, pin.connectionId);
      const current = await this.options.core.connectionOf(pin.connectionId);
      if (
        !current ||
        current.status !== 'active' ||
        current.tenantId !== principal.tenantId ||
        current.userId !== principal.subject.id ||
        current.tenantId !== credential.tenantId ||
        current.providerId !== input.authority.connection.providerId ||
        current.providerAppId !== input.authority.connection.providerAppId ||
        current.externalAccountId !== input.authority.connection.externalAccountId ||
        current.authMethod !== input.authority.connection.authMethod
      )
        throw new AppStoreError('app_store_forbidden');
      input.authority.signal.throwIfAborted();
    } catch (error) {
      if (input.authority.signal.aborted) throw input.authority.signal.reason;
      throw new ConnectionInvokeError(
        'authorization_refused',
        error instanceof AppStoreError ? error.code : 'app_store_unavailable'
      );
    }
  }
}
