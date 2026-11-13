import { z } from 'zod';
import { executionValueDigest, type ToolCapability } from '@keeco/agent-runtime';
import {
  ApplicationError,
  type ApplicationComponentDriver,
  type ApplicationConnectionAuthority
} from '@keeco/app-store';
import type { AppOwner, ExternalAgentProvider } from '@keeco/contracts';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';
import type { ApplicationCapabilitySource } from './application-session-authority.js';

export interface ApplicationAgentPeer {
  provider: ExternalAgentProvider;
  revision: string;
  tools: readonly BuiltinToolContribution[];
}

/** Owns only an application reference to an existing external-agent provider.
 * Native Session execution, credentials, sandbox and permission decisions stay with that provider. */
export class ApplicationAgentAdapters {
  private readonly live = new Map<string, ApplicationAgentPeer>();
  constructor(
    private readonly peer: (
      owner: AppOwner,
      adapter: string
    ) => Promise<ApplicationAgentPeer | null>
  ) {}
  readonly authority: ApplicationConnectionAuthority = {
    inspect: async ({ installation, requirement, binding }) => {
      if (
        binding.authority.service !== 'keeco.external-agents' ||
        binding.authority.reference !== requirement.adapter
      )
        return null;
      const peer = await this.peer(installation.owner, requirement.adapter);
      return peer ? { state: 'connected', revision: peer.revision } : null;
    }
  };
  readonly driver: ApplicationComponentDriver = {
    prepare: async ({ installation, component, connections, signal }) => {
      if (component.driver !== 'agent-adapter') throw new ApplicationError('app_invalid');
      const connection = connections.find((entry) => entry.key === component.connection);
      const peer = await this.peer(installation.owner, component.adapter);
      if (
        !peer ||
        connection?.state !== 'connected' ||
        connection.adapter !== component.adapter ||
        connection.authority.service !== 'keeco.external-agents' ||
        connection.authority.reference !== peer.provider ||
        connection.authority.revision !== peer.revision
      )
        throw new ApplicationError('app_unavailable');
      const key = `${installation.id}:${component.key}`;
      if (this.live.has(key)) throw new ApplicationError('app_conflict');
      const exports = peer.tools.map((tool) => ({
        name: tool.id.slice(`external.${peer.provider}.`.length),
        kind: (tool.sideEffect ?? 'none') === 'none' ? ('resource' as const) : ('action' as const),
        title: tool.id,
        description: tool.description,
        inputSchema: JSON.parse(JSON.stringify(z.toJSONSchema(tool.schema, { io: 'input' }))),
        availability: {
          state: 'authorization-required' as const,
          reason: '执行时检查智能体、项目及文件权限。'
        }
      }));
      this.live.set(key, peer);
      const verify = async () => {
        signal.throwIfAborted();
        const current = await this.peer(installation.owner, component.adapter);
        if (
          this.live.get(key) !== peer ||
          !current ||
          current.revision !== peer.revision ||
          current.tools.length !== peer.tools.length ||
          current.tools.some((tool, index) => tool !== peer.tools[index])
        )
          throw new ApplicationError('app_unavailable');
      };
      return {
        exports,
        verify,
        dispose: async () => {
          if (this.live.get(key) === peer) this.live.delete(key);
        }
      };
    }
  };
  metadata(source: ApplicationCapabilitySource): Omit<ToolCapability, 'run'> | null {
    const component = source.version.definition.components.find(
      (entry) => entry.key === source.binding.componentKey
    );
    if (component?.driver !== 'agent-adapter') return null;
    const peer = this.live.get(`${source.installation.id}:${component.key}`);
    const tool = peer?.tools.find(
      (entry) => entry.id === `external.${peer?.provider}.${source.binding.exportName}`
    );
    if (!tool || peer?.provider !== component.adapter) return null;
    const inputSchema = JSON.parse(JSON.stringify(z.toJSONSchema(tool.schema, { io: 'input' })));
    if (executionValueDigest(inputSchema) !== executionValueDigest(source.capability.inputSchema))
      return null;
    return {
      id: tool.id,
      version: '1.0.0',
      ...(tool.executionTimeoutMs !== undefined
        ? { executionTimeoutMs: tool.executionTimeoutMs }
        : {}),
      description: tool.description,
      sideEffect: tool.sideEffect ?? 'none',
      inputSchema
    };
  }
}
