import { describe, expect, it, vi } from 'vitest';
import type { MatterGoalBindingView, MatterRunContextRequest, MatterView } from '@keeco/shared/api';
import {
  isCurrentMatterSelection,
  matterEntrySelection,
  prepareMatterRunSelection,
  readWorkingMatterSelection,
  saveWorkingMatterSelection,
  workingMatterSelectionKey
} from './matterRunSelection';

const selection: MatterRunContextRequest = {
  matterId: 'matter-1',
  matterFactRevision: 2,
  matterRowVersion: 5,
  goalBindingRevisions: []
};
const matter = {
  matterId: 'matter-1',
  factRevision: 2,
  rowVersion: 5,
  state: 'active',
  accountableOwner: { type: 'human', id: 'owner' }
} as MatterView;

it('selects a governable goal only for its owner and otherwise keeps the matter as background', () => {
  const primary = {
    revision: { state: 'active', role: 'primary' },
    progress: { canContinue: true }
  } as MatterGoalBindingView;
  const required = { ...primary, revision: { ...primary.revision, role: 'required' as const } };
  expect(matterEntrySelection(matter, 'owner', [primary])).toEqual({
    matterId: matter.matterId,
    referenceOnly: false
  });
  expect(matterEntrySelection(matter, 'owner', [required]).referenceOnly).toBe(false);
  for (const user of ['member', undefined]) {
    expect(matterEntrySelection(matter, user, [primary]).referenceOnly).toBe(true);
  }
  for (const state of ['draft', 'completed', 'cancelled'] as const) {
    expect(matterEntrySelection({ ...matter, state }, 'owner', [primary]).referenceOnly).toBe(true);
  }
  for (const goals of [
    [],
    [primary, primary],
    [required, required],
    [{ ...primary, progress: undefined }],
    [{ ...primary, progress: { ...primary.progress!, canContinue: false } }]
  ]) {
    expect(matterEntrySelection(matter, 'owner', goals).referenceOnly).toBe(true);
  }
});

it('saves the entry for exactly one reader and conversation without touching drafts', () => {
  sessionStorage.setItem('unsent-draft', '已有未发送内容');
  const context = { matterId: 'matter-1', referenceOnly: true };
  saveWorkingMatterSelection(context, 'owner', 'conversation-1', 'tenant-1');
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('owner', 'conversation-1', 'tenant-1'))
  ).toEqual(context);
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('owner', 'conversation-2', 'tenant-1'))
  ).toBeUndefined();
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('member', 'conversation-1', 'tenant-1'))
  ).toBeUndefined();
  expect(sessionStorage.getItem('unsent-draft')).toBe('已有未发送内容');
  sessionStorage.clear();
});

describe('Matter execution selection', () => {
  it('keeps the selection when facts, memory or relationships change', () => {
    expect(isCurrentMatterSelection(selection, matter)).toBe(true);
    expect(isCurrentMatterSelection(selection, { ...matter, rowVersion: 6 })).toBe(true);
  });

  it('checks access and execution state while reading current facts', () => {
    expect(isCurrentMatterSelection(selection, undefined)).toBe(false);
    expect(isCurrentMatterSelection(selection, { ...matter, factRevision: 3 })).toBe(true);
    expect(isCurrentMatterSelection(selection, { ...matter, state: 'blocked' })).toBe(true);
    for (const state of ['completed', 'cancelled', 'draft'] as const) {
      expect(isCurrentMatterSelection(selection, { ...matter, state })).toBe(false);
    }
  });
});

it('rechecks authority and the latest goal before each run without consuming the working choice', async () => {
  const goal = {
    bindingId: 'binding-1',
    revision: {
      role: 'primary',
      state: 'active',
      bindingRevisionId: 'revision-1',
      revision: 1,
      digest: 'digest-1'
    },
    progress: { canContinue: true }
  } as MatterGoalBindingView;
  const selected = {
    ...selection,
    goalBindingRevisions: [
      { bindingId: 'binding-1', revisionId: 'revision-1', revision: 1, digest: 'digest-1' }
    ]
  };
  const read = {
    collaborationContext: vi.fn().mockResolvedValue({ matters: [{ matter }] }),
    goalBindings: vi.fn().mockResolvedValue({ data: [goal] })
  };
  const key = workingMatterSelectionKey('user-1', 'collaboration-1', 'tenant-1');
  sessionStorage.setItem(key, JSON.stringify(selected));
  for (let i = 0; i < 2; i++) {
    const saved = readWorkingMatterSelection(key)!;
    expect(await prepareMatterRunSelection(saved, 'collaboration-1', read)).toEqual({
      matterId: 'matter-1',
      referenceOnly: false
    });
  }
  expect(read.collaborationContext).toHaveBeenCalledTimes(2);
  expect(read.goalBindings).toHaveBeenCalledTimes(2);
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('user-2', 'collaboration-1'))
  ).toBeUndefined();
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('user-1', 'collaboration-1', 'tenant-2'))
  ).toBeUndefined();
  read.goalBindings.mockResolvedValue({ data: [{ ...goal, progress: { canContinue: false } }] });
  await expect(prepareMatterRunSelection(selected, 'collaboration-1', read)).rejects.toThrow(
    '无法继续'
  );
  expect(readWorkingMatterSelection(key)).toEqual({ matterId: 'matter-1', referenceOnly: false });
  sessionStorage.removeItem(key);
});

it('reads current bindings and rejects failed authority reads', async () => {
  const read = {
    collaborationContext: vi.fn().mockRejectedValue(new Error('权限已失效')),
    goalBindings: vi.fn()
  };
  await expect(prepareMatterRunSelection(selection, 'collaboration-1', read)).rejects.toThrow(
    '权限已失效'
  );
  expect(read.goalBindings).not.toHaveBeenCalled();
  read.collaborationContext.mockResolvedValue({ matters: [{ matter }] });
  read.goalBindings.mockResolvedValue({
    data: [
      {
        bindingId: 'changed',
        revision: {
          role: 'primary',
          state: 'active',
          bindingRevisionId: 'r2',
          revision: 2,
          digest: 'new'
        },
        progress: { canContinue: true }
      }
    ]
  });
  await expect(prepareMatterRunSelection(selection, 'collaboration-1', read)).resolves.toEqual({
    matterId: 'matter-1',
    referenceOnly: false
  });
});
