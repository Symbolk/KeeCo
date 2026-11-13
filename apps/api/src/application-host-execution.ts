import { z } from 'zod';
import { executionValueDigest, type BoundTool, type RunRecord } from '@keeco/agent-runtime';
import type { ApplicationService } from '@keeco/app-store';
import type {
  AppInvocationCapabilityReference,
  NativeToolDispatchReference
} from '@keeco/contracts';
import type { SqliteApplicationInvocation } from '@keeco/execution-plane';
import { applicationPolicyCapability } from '@keeco/execution-plane';
import {
  officeToolDefinitions,
  officeBuiltinTools,
  type OfficeInvocationPort
} from '@keeco/plugins/builtin/office';
import {
  personalTodoToolDefinitions,
  personalTodoTools,
  type PersonalTodos
} from '@keeco/plugins/builtin/personal-todos';
import {
  notificationToolDefinitions,
  notificationTools
} from '@keeco/plugins/builtin/notifications';
import type { NotificationService } from '@keeco/notifications';
import {
  fileToolDefinitions,
  fileBuiltinTools,
  type PersonalFilesService
} from '@keeco/plugins/builtin/files';
import type { ApplicationCapabilitySource } from './application-session-authority.js';

/** A host-owned implementation, never a business permission named by tool arguments. */
export interface ApplicationHostOperation {
  capability: string;
  description: string;
  sideEffect: 'none' | 'idempotent' | 'external-unknown';
  execute(input: {
    run: RunRecord;
    reference: NativeToolDispatchReference;
    application: AppInvocationCapabilityReference;
    args: Record<string, unknown>;
    signal: AbortSignal;
  }): Promise<Record<string, unknown>>;
}
export class ApplicationHostExecution {
  constructor(
    private readonly options: {
      applications: ApplicationService;
      invocation(): SqliteApplicationInvocation;
      todos(): PersonalTodos | undefined;
      notifications(): NotificationService | undefined;
      files(): PersonalFilesService | undefined;
      documents(): OfficeInvocationPort | undefined;
      owner(): Promise<{ ownerId: string; tenantId: string; userId: string } | null>;
    }
  ) {}

  resolve(source: ApplicationCapabilitySource): ApplicationHostOperation | null {
    const component = source.version.definition.components.find(
      (item) => item.key === source.binding.componentKey
    );
    if (
      component?.driver !== 'host' ||
      source.version.definition.kind !== 'builtin' ||
      component.service !== source.version.definition.key
    )
      return null;
    const operation = source.binding.exportName;
    const office = component.service === 'keeco.documents' ? this.options.documents() : undefined;
    const definitions =
      component.service === 'keeco.todos'
        ? personalTodoToolDefinitions
        : component.service === 'keeco.notifications'
          ? notificationToolDefinitions
          : component.service === 'keeco.files'
            ? fileToolDefinitions
            : office
              ? officeToolDefinitions(office)
              : [];
    const capability =
      component.service === 'keeco.todos'
        ? (
            {
              list: 'todos.read',
              create: 'todos.create',
              update: 'todos.update',
              remove: 'todos.delete'
            } as Record<string, string>
          )[operation]
        : component.service === 'keeco.documents'
          ? `office.${operation}`
          : component.service === 'keeco.files'
            ? (
                { list: 'files.list', get: 'files.read', manage: 'files.manage' } as Record<
                  string,
                  string
                >
              )[operation]
            : (
                { list: 'notifications.read', markRead: 'notifications.markRead' } as Record<
                  string,
                  string
                >
              )[operation];
    const definition = definitions.find((entry) => entry.id === capability);
    const declaration = source.version.definition.capabilities.find(
      (entry) => entry.key === source.capability.key
    );
    if (
      !definition ||
      !declaration ||
      declaration.kind === 'discovery' ||
      declaration.implementation.component !== component.key ||
      declaration.implementation.export !== operation ||
      !declaration.permissionKeys.some((key) =>
        source.version.definition.permissions.some(
          (permission) =>
            permission.key === key &&
            permission.operation === applicationPolicyCapability(definition.id)
        )
      ) ||
      source.capability.kind !== (definition.sideEffect === 'none' ? 'resource' : 'action') ||
      executionValueDigest(source.capability.inputSchema) !==
        executionValueDigest(z.toJSONSchema(definition.schema, { target: 'draft-7' }))
    )
      return null;
    return {
      capability: definition.id,
      description: definition.description,
      sideEffect: definition.sideEffect,
      execute: async ({ run, reference, application, args, signal }) => {
        const authorize = (
          current: RunRecord,
          id: string,
          input: Record<string, unknown>,
          native?: NativeToolDispatchReference
        ) => this.options.invocation().invocation(current, id, input, native, application);
        const authorizeOwner = async (...parameters: Parameters<typeof authorize>) => {
          const access = await authorize(...parameters);
          const owner = await this.options.owner();
          if (!owner || owner.ownerId !== access.ownerId)
            throw new Error('application_owner_required');
          return { ...access, tenantId: owner.tenantId, userId: owner.userId };
        };
        const tools =
          component.service === 'keeco.todos'
            ? personalTodoTools(this.options.todos, authorize)
            : component.service === 'keeco.files'
              ? fileBuiltinTools(this.options.files, async (current, id, input, native) =>
                  authorizeOwner(current, id, input, native)
                )
              : office
                ? officeBuiltinTools(
                    office,
                    async (...parameters) => (await authorize(...parameters)).invocation
                  )
                : notificationTools(this.options.notifications, authorizeOwner);
        const tool = tools.find((entry) => entry.id === definition.id);
        if (!tool) throw new Error('application_capability_unavailable');
        return tool.run(args, run, signal, {
          callId: reference.callId.slice(5),
          native: reference
        });
      }
    };
  }
  async operation(run: RunRecord, tool: BoundTool): Promise<string | null> {
    const application = tool.application;
    const ownerId = run.binding?.principal.localOwnerAuthentication?.ownerId;
    if (!application || !ownerId || tool.capability !== `app.${application.capabilityId}`)
      return null;
    const source = await this.options.applications.resolveCapability(
      { kind: 'local-owner', id: ownerId },
      application.installationId,
      application.revisionId,
      application.capabilityId
    );
    if (
      !source ||
      application.versionId !== source.version.id ||
      application.controlRevision !== source.installation.controlRevision ||
      application.componentKey !== source.binding.componentKey ||
      tool.operations.length !== 1 ||
      tool.operations[0] !== source.binding.exportName
    )
      return null;
    return this.resolve(source)?.capability ?? null;
  }
}
