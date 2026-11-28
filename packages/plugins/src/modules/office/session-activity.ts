import { isRecordedOfficeUseTool } from '@keeco/office/task-policy';
import { sessionActivitySchema, type SessionActivity } from '@keeco/contracts';

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Activity reported by each operation of the Office tool. */
export const officeOperationActivities: Readonly<Record<string, SessionActivity['action']>> = {
  inspect: 'fileRead',
  render: 'fileRead',
  compose: 'fileWrite',
  transact: 'fileWrite',
  generatepage: 'fileWrite',
  updateoutline: 'fileWrite',
  undo: 'fileWrite',
  redo: 'fileWrite',
  create: 'tool',
  export: 'tool'
};

export function officeOperationActivity(operation: unknown): SessionActivity['action'] | undefined {
  return typeof operation === 'string' && Object.hasOwn(officeOperationActivities, operation)
    ? officeOperationActivities[operation]
    : undefined;
}

/** Normalize earlier Office call records and the operation-based Session transport. */
function recordedOfficeOperation(tool: unknown, operation: unknown): unknown {
  if (isRecordedOfficeUseTool(tool) || tool === 'plugin.keeco-office') return operation;
  return typeof tool === 'string' && tool.startsWith('office.') ? tool.slice(7) : undefined;
}

/** Translate the Office owner's receipt to the standard Session activity fields. */
export function officeSessionActivity({
  tool,
  operation,
  output,
  succeeded,
  declared
}: {
  tool: unknown;
  operation: unknown;
  output: unknown;
  succeeded: boolean;
  declared: SessionActivity['action'] | undefined;
}): Pick<SessionActivity, 'action' | 'target' | 'targetId'> | undefined {
  const officeOperation = recordedOfficeOperation(tool, operation);
  if (typeof officeOperation !== 'string' || !officeOperation) return;
  const fields = succeeded ? record(output) : undefined;
  const document =
    fields?.isError === false
      ? record(fields.value)
      : fields?.isError === true
        ? undefined
        : fields;
  const proposed = typeof document?.proposalId === 'string' && document.status === 'pending';
  const action = declared ?? officeOperationActivity(officeOperation) ?? 'tool';
  const id = sessionActivitySchema.shape.targetId.safeParse(document?.documentId).data;
  const name = document?.sourceName ?? (id ? document?.name : undefined);
  return {
    action: action === 'fileWrite' && (proposed || document?.changed === false) ? 'tool' : action,
    ...(typeof name === 'string' && name && id ? { target: name, targetId: id } : {})
  };
}
