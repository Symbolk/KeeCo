import { agentContextConfigSchema, agentContextPlugin } from '@keeco/agent-context';
import { createDirectoryPlugin } from '../builtin/directory/index.js';
import { createKnowledgePlugin, type KnowledgePluginOptions } from '../builtin/knowledge/index.js';
import { createSkillsPlugin, type AkoServiceOptions } from '@keeco/skills';
import {
  createAutomationPlugin,
  automationProjection,
  type AutomationPluginOptions
} from '@keeco/automation';
import {
  conversionConfigSchema,
  createConversionPlugin,
  type ConversionServiceDeps
} from '@keeco/conversion';
import {
  createAccountIdentityPlugin,
  createTeamSpacesPlugin,
  type AccountIdentityOptions
} from '@keeco/identity';
import {
  createMemoryPlugin,
  KEECO_MEM_PLUGIN_NAME,
  memoryConfigSchema,
  memoryProjection,
  type MemoryPluginDeps
} from '../builtin/memory/index.js';
import { GovernedGatewayKeyServiceHost } from '@keeco/model-gateway';
import { monitorPlugin } from '@keeco/monitor';
import {
  createOfficePlugin,
  officeProjection,
  type OfficePluginOptions
} from '../builtin/office/index.js';
import { createTagsPlugin, type TagsServiceDeps } from '@keeco/tags';
import { createWebSearchPlugin, type WebSearchOptions } from '@keeco/websearch';
import type { Pool } from 'pg';
import type { PluginRegistration } from './mount.js';
import type { CapabilityPermissionPort } from '../builtin/permissions/index.js';

export function monitorRegistration(capacity: number): PluginRegistration {
  return {
    name: '@keeco/monitor',
    plugin: monitorPlugin,
    config: { capacity }
  };
}

export function agentContextRegistration(config: unknown = {}): PluginRegistration {
  return {
    name: '@keeco/agent-context',
    plugin: agentContextPlugin,
    config: agentContextConfigSchema.parse(config)
  };
}

export function accountIdentityRegistration(
  pool: Pool,
  options: AccountIdentityOptions
): PluginRegistration {
  return {
    name: '@keeco/identity/account-identity',
    plugin: createAccountIdentityPlugin(pool, options)
  };
}

export function teamSpacesRegistration(pool: Pool): PluginRegistration {
  return {
    name: '@keeco/identity/team-spaces',
    plugin: createTeamSpacesPlugin(pool)
  };
}

export function officeRegistration(options: OfficePluginOptions): PluginRegistration {
  return {
    name: '@keeco/plugins/builtin/office',
    plugin: createOfficePlugin(options),
    projection: officeProjection
  };
}

export function memoryRegistration(deps: MemoryPluginDeps): PluginRegistration {
  return {
    name: '@keeco/plugins/builtin/memory',
    projection: memoryProjection,
    plugin: createMemoryPlugin(deps),
    config: memoryConfigSchema.parse({})
  };
}

export function automationRegistration(options: AutomationPluginOptions): PluginRegistration {
  return {
    name: '@keeco/automation',
    plugin: createAutomationPlugin(options),
    projection: automationProjection
  };
}

/** Builtin knowledge module: service ownership and lifecycle polling. */
export function knowledgeRegistration(options: KnowledgePluginOptions): PluginRegistration {
  return { name: '@keeco/plugins/builtin/knowledge', plugin: createKnowledgePlugin(options) };
}

/** Builtin directory module: tenant-scoped people/team reads. */
export function directoryRegistration(
  pool: Pool,
  permissions: CapabilityPermissionPort
): PluginRegistration {
  return {
    name: '@keeco/plugins/builtin/directory',
    plugin: createDirectoryPlugin(pool, permissions)
  };
}

export function skillsRegistration(options: AkoServiceOptions): PluginRegistration {
  return { name: '@keeco/skills', plugin: createSkillsPlugin(options) };
}

export function tagsRegistration(deps: TagsServiceDeps): PluginRegistration {
  return { name: '@keeco/tags', plugin: createTagsPlugin(deps), config: {} };
}

export function webSearchRegistration(options: WebSearchOptions): PluginRegistration {
  return { name: '@keeco/websearch', plugin: createWebSearchPlugin(options), config: {} };
}

export function conversionRegistration(deps: ConversionServiceDeps): PluginRegistration {
  return {
    name: '@keeco/conversion',
    plugin: createConversionPlugin(deps),
    config: conversionConfigSchema.parse({})
  };
}

export function governedGatewayKeysRegistration(
  deps: ConstructorParameters<typeof GovernedGatewayKeyServiceHost>[1]
): PluginRegistration {
  return {
    name: '@keeco/model-gateway/governed-keys',
    plugin: {
      name: 'keeco-gateway-governed-keys',
      apply(ctx) {
        const host = new GovernedGatewayKeyServiceHost(ctx, deps);
        ctx.effect(() => () => host.release(), 'keeco-gateway-governed-keys');
      }
    }
  };
}

export const memoryPluginId = KEECO_MEM_PLUGIN_NAME;
