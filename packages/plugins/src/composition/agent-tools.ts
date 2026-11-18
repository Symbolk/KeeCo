import type { Context, Fiber } from '@keeco/cordis';
import { builtinCapabilityOwner } from '../builtin/catalog.js';
import { ownBuiltinTools } from '../builtin/owned-tools.js';
import type { BuiltinToolContribution } from '../builtin/types.js';
import {
  agentRuntimeTools,
  sessionRuntimeTools,
  type SessionRuntimeHost
} from '../builtin/sessions/index.js';
import { memoryTools } from '../builtin/memory/index.js';
import { websearchTools } from '../builtin/websearch/index.js';
import { skillTools } from '../builtin/skills/index.js';
import { interactionNativeTools } from '../builtin/interactions/index.js';
import {
  projectManagementTools,
  projectContextTools,
  projectGitTools
} from '../builtin/projects/index.js';
import type { ProjectToolHost, ProjectGitToolHost } from '../builtin/projects/tools.js';
import {
  projectFileNativeTools,
  projectProcessNativeTools
} from '../builtin/project-files/index.js';
import type {
  ProjectFileToolHost,
  ProjectProcessToolHost
} from '../builtin/project-files/tools.js';
import { sessionManagementTools } from '../builtin/session-management/index.js';
import type { WorkManagement } from '../builtin/work-management/index.js';

/** Composition owns business selection; the execution target owns sealed dispatch only. */
export function createCoreToolContributions(options: {
  runtime: Parameters<typeof agentRuntimeTools>[0];
  memory: Parameters<typeof memoryTools>[0];
  web?: Parameters<typeof websearchTools>[0];
  skills: Parameters<typeof skillTools>[0];
  session: () =>
    | (SessionRuntimeHost &
        ProjectToolHost &
        ProjectGitToolHost &
        ProjectFileToolHost &
        ProjectProcessToolHost & { management?: WorkManagement })
    | null;
}): BuiltinToolContribution[] {
  const beforePublish = async (run: import('@keeco/agent-runtime').RunRecord) => {
    await options.runtime.beforeFinish?.(run);
    await options.session()?.revisionTasks?.beforePublish(run);
  };
  return [
    ...agentRuntimeTools({
      ...options.runtime,
      moduleForCapability: builtinCapabilityOwner,
      beforeFinish: beforePublish
    }),
    ...memoryTools(options.memory),
    ...(options.web ? websearchTools(options.web) : []),
    ...skillTools(options.skills),
    ...sessionRuntimeTools({
      resolve: options.session,
      interactions: interactionNativeTools(options.session)
    }),
    ...sessionManagementTools(() => options.session()?.management),
    ...projectManagementTools(() => options.session()?.management),
    ...projectContextTools(options.session),
    ...projectGitTools(options.session),
    ...projectFileNativeTools(options.session, async (run) => {
      await options.session()?.revisionTasks?.beforePublish(run);
    }),
    ...projectProcessNativeTools(options.session)
  ];
}

/** Each module is a Cordis child fiber, sharing the existing target/registry. */
export async function mountBuiltinToolOwners(
  context: Context,
  tools: readonly BuiltinToolContribution[]
) {
  const groups = new Map<string, BuiltinToolContribution[]>();
  for (const tool of tools) {
    if (tool.lifecycle) continue; // Already owned by its service plugin.
    const module = builtinCapabilityOwner(tool.id) ?? 'host';
    const group = groups.get(module) ?? [];
    group.push(tool);
    groups.set(module, group);
  }
  const fibers: Fiber[] = [];
  const owned = new Map<BuiltinToolContribution, BuiltinToolContribution>();
  const close = async () => {
    const results = await Promise.allSettled(
      fibers
        .splice(0)
        .reverse()
        .map((fiber) => fiber.dispose())
    );
    const errors = results
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason);
    if (errors.length) throw new AggregateError(errors, 'builtin_tool_owners_cleanup_failed');
  };
  try {
    for (const [module, contributions] of groups) {
      const fiber = context.plugin({
        name: `keeco-builtin-tools-${module}`,
        apply(ctx) {
          ownBuiltinTools(ctx, contributions).forEach((tool, index) =>
            owned.set(contributions[index]!, tool)
          );
        }
      });
      fibers.push(fiber);
      await fiber;
    }
    return { tools: tools.map((tool) => owned.get(tool) ?? tool), close };
  } catch (cause) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError([cause, cleanup], 'builtin_tool_owners_prepare_failed', {
        cause: cleanup
      });
    }
    throw cause;
  }
}
