import { agentContextConfigSchema, agentContextPlugin } from '@keeco/agent-context';
import { createSkillsPlugin, type AkoServiceOptions } from '@keeco/skills';
import { createAutomationPlugin, type AutomationPluginOptions } from '@keeco/automation';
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
  type MemoryPluginDeps
} from '@keeco/memory';
import {
  createMemoryWorkbenchPlugin,
  memoryWorkbenchConfigSchema,
  type MemoryWorkbenchServicePluginDeps
} from '@keeco/memory-workbench';
import { GovernedGatewayKeyServiceHost } from '@keeco/model-gateway';
import { monitorPlugin } from '@keeco/monitor';
import { createOfficePlugin, type OfficePluginOptions } from '@keeco/office';
import { createTagsPlugin, type TagsServiceDeps } from '@keeco/tags';
import { createWebSearchPlugin, type WebSearchOptions } from '@keeco/websearch';
import type { Pool } from 'pg';
import type { PluginRegistration } from './mount.js';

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
  return { name: '@keeco/office', plugin: createOfficePlugin(options) };
}

export function memoryRegistration(deps: MemoryPluginDeps): PluginRegistration {
  return {
    name: '@keeco/memory',
    plugin: createMemoryPlugin(deps),
    config: memoryConfigSchema.parse({})
  };
}

export function memoryWorkbenchRegistration(
  deps: MemoryWorkbenchServicePluginDeps
): PluginRegistration {
  return {
    name: '@keeco/memory-workbench',
    plugin: createMemoryWorkbenchPlugin(deps),
    config: memoryWorkbenchConfigSchema.parse({})
  };
}

export function automationRegistration(options: AutomationPluginOptions): PluginRegistration {
  return { name: '@keeco/automation', plugin: createAutomationPlugin(options) };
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
