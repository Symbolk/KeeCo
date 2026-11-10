import type {
  CollaborationMatterContextView,
  ListResponse,
  MatterGoalBindingView,
  MatterRunContextRequest,
  MatterView
} from '@keeco/shared/api';

// Memory and relationship edits do not change the approved goal contract.
// Read the latest background at admission while retaining the selected facts.
export function isCurrentMatterSelection(
  selection: MatterRunContextRequest,
  matter: MatterView | undefined
): boolean {
  return Boolean(
    matter &&
    matter.matterId === selection.matterId &&
    (selection.referenceOnly || matter.state === 'active' || matter.state === 'blocked')
  );
}

export function workingMatterSelectionKey(
  userId?: string,
  collaborationId?: string,
  tenantId?: string
) {
  return `working-matter:v1:${[tenantId ?? '', userId ?? '', collaborationId ?? ''].map(encodeURIComponent).join(':')}`;
}

export function matterEntrySelection(
  matter: MatterView,
  currentUserId: string | undefined,
  bindings: MatterGoalBindingView[]
): MatterRunContextRequest {
  const active = bindings.filter((binding) => binding.revision.state === 'active');
  const primary = active.filter((binding) => binding.revision.role === 'primary');
  const required = active.filter((binding) => binding.revision.role === 'required');
  const goal =
    primary.length === 1
      ? primary[0]
      : primary.length === 0 && required.length === 1
        ? required[0]
        : undefined;
  const canContinue =
    matter.accountableOwner.type === 'human' &&
    matter.accountableOwner.id === currentUserId &&
    (matter.state === 'active' || matter.state === 'blocked') &&
    goal?.progress?.canContinue === true;
  return { matterId: matter.matterId, referenceOnly: !canContinue };
}

export function saveWorkingMatterSelection(
  context: MatterRunContextRequest,
  userId: string | undefined,
  collaborationId: string,
  tenantId: string | undefined
) {
  try {
    sessionStorage.setItem(
      workingMatterSelectionKey(userId, collaborationId, tenantId),
      JSON.stringify(context)
    );
  } catch {
    throw new Error('浏览器暂时无法保存工作事项，请重试。当前页面和输入内容已保留。');
  }
}

export function readWorkingMatterSelection(key: string): MatterRunContextRequest | undefined {
  try {
    const item = JSON.parse(
      sessionStorage.getItem(key) ?? 'null'
    ) as MatterRunContextRequest | null;
    if (
      item &&
      typeof item.matterId === 'string' &&
      (item.referenceOnly === undefined || typeof item.referenceOnly === 'boolean')
    ) {
      const current = { matterId: item.matterId, referenceOnly: item.referenceOnly ?? false };
      sessionStorage.setItem(key, JSON.stringify(current));
      return current;
    }
  } catch {
    return;
  }
}

export async function prepareMatterRunSelection(
  selection: MatterRunContextRequest,
  collaborationId: string,
  read: {
    collaborationContext: (id: string) => Promise<CollaborationMatterContextView>;
    goalBindings: (id: string) => Promise<ListResponse<MatterGoalBindingView>>;
  }
): Promise<MatterRunContextRequest> {
  const context = await read.collaborationContext(collaborationId);
  const matter = context.matters.find(
    (item) => item.matter.matterId === selection.matterId
  )?.matter;
  if (!isCurrentMatterSelection(selection, matter)) {
    throw new Error('事项的目标内容或可访问状态已经变化，请查看最新事项。输入内容已保留。');
  }
  if (selection.referenceOnly) return { matterId: matter!.matterId, referenceOnly: true };
  const bindings = (await read.goalBindings(selection.matterId)).data.filter(
    (item) => item.revision.state === 'active'
  );
  const primary = bindings.filter((item) => item.revision.role === 'primary');
  const required = bindings.filter((item) => item.revision.role === 'required');
  const governing =
    primary.length === 1
      ? primary[0]
      : primary.length === 0 && required.length === 1
        ? required[0]
        : undefined;
  if (!governing || governing.progress?.canContinue !== true) {
    throw new Error('目标目前无法继续推进，请查看目标状态和上一轮执行结果。输入内容已保留。');
  }
  return { matterId: matter!.matterId, referenceOnly: false };
}
