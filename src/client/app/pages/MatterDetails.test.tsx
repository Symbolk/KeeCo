import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatterDetails } from './MatterDetails';
import type {
  MatterDocumentView,
  MatterGoalBindingView,
  MatterMessageAssignmentView,
  MatterWorkspaceView
} from '@keeco/shared/api';

/** Governance actions live behind the detail header overflow menu. */
function openMatterActions() {
  fireEvent.click(screen.getByRole('button', { name: '事项操作' }));
}

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  update: vi.fn(),
  complete: vi.fn(),
  change: vi.fn(),
  continue: vi.fn(),
  openCollaboration: vi.fn(),
  goalBindings: vi.fn(),
  bindings: [] as MatterGoalBindingView[],
  memory: {
    matterId: 'matter-1',
    text: '原有交接约定',
    revision: 3,
    updatedBy: 'owner',
    updatedAt: '2026-09-05T10:00:00Z',
    canEdit: true
  },
  rowVersion: 2,
  ownerDisplayName: undefined as string | undefined,
  facts: [] as import('@keeco/shared/api').MatterFactView[],
  impact: [] as import('@keeco/shared/api').MatterImpactView[],
  reentry: {
    sections: [] as import('@keeco/shared/api').MatterReentrySectionView[],
    cursor: {
      seenFactRevision: 0,
      seenEventSequence: 0,
      latestEventSequence: 0,
      requiresReadRefresh: false
    }
  },
  confirmFact: vi.fn().mockResolvedValue({ data: [] }),
  documents: { data: [], unavailable: [] } as {
    data: MatterDocumentView[];
    unavailable: MatterDocumentView[];
  },
  assignments: [] as MatterMessageAssignmentView[],
  workspace: undefined as MatterWorkspaceView | undefined,
  aggregates: undefined as import('@keeco/shared/api').MatterAggregatesView | undefined,
  markViewed: vi.fn().mockResolvedValue({ seenFactRevision: 1 })
}));
vi.mock('@keeco/shared/hooks', () => {
  const query = (data: unknown) => ({
    data,
    isLoading: false,
    error: null,
    refetch: vi.fn(async () => ({ data, error: null }))
  });
  const mutation = (mutateAsync = vi.fn()) => ({ mutateAsync, isPending: false });
  return {
    useOpenMatterCollaboration: () => mutation(mocks.openCollaboration),
    useMatter: () =>
      query({
        matterId: 'matter-1',
        title: '质量整改',
        description: '补齐追溯链',
        kind: 'general',
        state: 'active',
        accountableOwner: { type: 'human', id: 'owner' },
        ownerDisplayName: mocks.ownerDisplayName,
        businessObjectRefs: [],
        policyRefs: [],
        closurePolicyRef: 'closure:manual-review',
        factRevision: 1,
        rowVersion: mocks.rowVersion,
        workspace: mocks.workspace,
        aggregates: mocks.aggregates,
        updatedAt: '2026-09-05T10:00:00Z'
      }),
    useMatterMemory: () => query(mocks.memory),
    useMatterFacts: () => query({ data: mocks.facts }),
    useMatterImpact: () => query({ data: mocks.impact }),
    useMatterReentry: () => query(mocks.reentry),
    useMarkMatterViewed: () => ({
      mutateAsync: mocks.markViewed,
      isPending: false
    }),
    useRecordMatterFact: () => mutation(mocks.confirmFact),
    useMatterGoalBindings: () => query({ data: mocks.bindings }),
    useMatterEvents: () => query({ data: [] }),
    useMatterMembers: () => query({ data: [] }),
    useUsers: () => query([]),
    useMatterDocuments: () => query(mocks.documents),
    useCollaborationMessageAssignments: () => query({ data: mocks.assignments }),
    useUpdateMatterMemory: () => mutation(mocks.save),
    useUpdateMatter: () => mutation(mocks.update),
    useCompleteMatter: () => mutation(mocks.complete),
    useAddMatterMember: () => mutation(),
    useRemoveMatterMember: () => mutation(),
    useBindMatterGoal: () => mutation(),
    useCancelMatterGoalBinding: () => mutation(),
    useReviseMatterGoalBinding: () => mutation()
  };
});
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  mattersApi: { goalBindings: mocks.goalBindings }
}));
function page(user = 'owner') {
  return (
    <App>
      <MatterDetails
        matterId="matter-1"
        currentUserId={user}
        onBack={vi.fn()}
        onChanged={mocks.change}
        onContinue={mocks.continue}
      />
    </App>
  );
}
beforeEach(() => {
  mocks.memory = { ...mocks.memory, text: '原有交接约定', revision: 3, canEdit: true };
  mocks.rowVersion = 2;
  mocks.ownerDisplayName = undefined;
  mocks.bindings = [];
  mocks.save.mockReset();
  mocks.update.mockReset();
  mocks.complete.mockReset();
  mocks.change.mockReset();
  mocks.continue.mockReset();
  mocks.openCollaboration.mockReset();
  mocks.goalBindings.mockReset().mockResolvedValue({ data: [] });
  mocks.facts = [];
  mocks.impact = [];
  mocks.documents = { data: [], unavailable: [] };
  mocks.assignments = [];
  mocks.workspace = undefined;
  mocks.reentry.sections = [];
  mocks.confirmFact.mockReset().mockResolvedValue({ data: [] });
  mocks.markViewed.mockReset().mockResolvedValue({ seenFactRevision: 1 });
});
afterEach(cleanup);

it('continues from the matter with its current context without starting an execution', async () => {
  const entry = {
    collaborationId: 'existing-collaboration',
    created: false,
    matter: {
      matterId: 'matter-1',
      state: 'active',
      accountableOwner: { type: 'human', id: 'owner' }
    }
  };
  mocks.openCollaboration.mockResolvedValue(entry);
  render(page());
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  await waitFor(() =>
    expect(mocks.continue).toHaveBeenCalledWith(entry, {
      matterId: 'matter-1',
      referenceOnly: true
    })
  );
  expect(mocks.openCollaboration).toHaveBeenCalledExactlyOnceWith('matter-1');
  expect(mocks.goalBindings).toHaveBeenCalledExactlyOnceWith('matter-1');
});

it('keeps a failed entry visible and permits a retry without navigating', async () => {
  mocks.openCollaboration.mockRejectedValue(new Error('关联权限已撤销'));
  render(page());
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  expect(await screen.findByText('关联权限已撤销')).toBeTruthy();
  expect(mocks.continue).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: '质量整改' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  await waitFor(() => expect(mocks.openCollaboration).toHaveBeenCalledTimes(2));
});

it('waits for the latest goal and coalesces rapid clicks', async () => {
  let resolveGoals!: (value: { data: MatterGoalBindingView[] }) => void;
  mocks.goalBindings.mockReturnValue(
    new Promise((resolve) => {
      resolveGoals = resolve;
    })
  );
  const entry = {
    collaborationId: 'existing',
    created: false,
    matter: {
      matterId: 'matter-1',
      state: 'active',
      accountableOwner: { type: 'human', id: 'owner' }
    }
  };
  mocks.openCollaboration.mockResolvedValue(entry);
  render(page());
  const button = screen.getByRole('button', { name: '继续处理' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(mocks.goalBindings).toHaveBeenCalledOnce());
  expect(mocks.continue).not.toHaveBeenCalled();
  resolveGoals({
    data: [
      {
        revision: { state: 'active', role: 'primary' },
        progress: { canContinue: true }
      } as MatterGoalBindingView
    ]
  });
  await waitFor(() =>
    expect(mocks.continue).toHaveBeenCalledWith(entry, {
      matterId: 'matter-1',
      referenceOnly: false
    })
  );
  expect(mocks.openCollaboration).toHaveBeenCalledOnce();
});

it('shows the authorized owner name before opening the members section', () => {
  mocks.ownerDisplayName = '王工';
  render(page('reviewer'));
  expect(screen.getByText('负责人 · 王工')).toBeTruthy();
  expect(screen.queryByText('负责人 · owner')).toBeNull();
});

it('connects the matter overview to persisted goals and memory without counting removed goals', () => {
  const binding = {
    bindingId: 'binding-complete',
    goalId: 'goal-complete',
    revision: {
      state: 'active',
      role: 'primary',
      goalRevision: { revision: 1, digest: 'contract' }
    },
    progress: { state: 'completed' }
  } as MatterGoalBindingView;
  mocks.bindings = [
    binding,
    {
      ...binding,
      bindingId: 'binding-removed',
      revision: { ...binding.revision, state: 'cancelled' }
    }
  ];
  render(page());
  expect(screen.getByRole('button', { name: '关联' }).textContent).toBe('关联1');
  expect(screen.getByText('原有交接约定')).toBeTruthy();
  expect(screen.queryByText('版本 3')).toBeNull();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('renders stored memory as readable headings and lists while preserving the edit source', () => {
  mocks.memory.text = '## 交接约定\n\n- 核对来源\n- 人工验收';
  render(page());
  expect(screen.getByRole('heading', { name: '交接约定' })).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
  expect((screen.getByRole('textbox', { name: '事项记忆内容' }) as HTMLTextAreaElement).value).toBe(
    mocks.memory.text
  );
});

it('shows the latest goal progress without inventing access to another collaboration', () => {
  const binding = {
    bindingId: 'binding-1',
    goalId: 'goal-1',
    revision: {
      state: 'active',
      role: 'primary',
      goalRevision: { revision: 1, digest: 'contract-1' }
    },
    progress: {
      state: 'active',
      canContinue: false,
      checkpointVersion: 2,
      goalRevision: 1,
      contractDigest: 'contract-1'
    }
  } as MatterGoalBindingView;
  mocks.bindings = [binding];
  const view = render(page('observer'));
  fireEvent.click(screen.getByRole('button', { name: '关联' }));
  expect(screen.getByText('最新进展：进行中')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看最新会话' })).toBeNull();
  mocks.bindings = [
    {
      ...binding,
      progress: {
        ...binding.progress!,
        state: 'completed',
        checkpointVersion: 3,
        collaborationId: 'accessible-collaboration'
      }
    }
  ];
  view.rerender(page('observer'));
  expect(screen.getByText(/最新进展：目标已完成/)).toBeTruthy();
  const link = screen.getByRole('link', { name: '查看最新会话' });
  expect(link.getAttribute('href')).toBe('/session/accessible-collaboration');
  expect(link.getAttribute('target')).toBe('_blank');
});

it('keeps the memory draft and its revision when another member saves', async () => {
  mocks.save.mockRejectedValue(new Error('事项记忆已变化'));
  const view = render(page());
  fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
  fireEvent.change(screen.getByRole('textbox', { name: '事项记忆内容' }), {
    target: { value: '我的未保存交接补充' }
  });
  fireEvent.click(screen.getByRole('button', { name: '关联' }));
  fireEvent.click(screen.getByRole('button', { name: '详情' }));
  expect((screen.getByRole('textbox', { name: '事项记忆内容' }) as HTMLTextAreaElement).value).toBe(
    '我的未保存交接补充'
  );
  mocks.memory = { ...mocks.memory, text: '同事的新记忆', revision: 4 };
  view.rerender(page());
  fireEvent.click(screen.getByRole('button', { name: '保存记忆' }));
  await screen.findByText('同一段内容有不同修改');
  expect(mocks.save).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: '事项记忆内容' }) as HTMLTextAreaElement).value).toBe(
    '我的未保存交接补充'
  );
  expect(mocks.change).not.toHaveBeenCalled();
});

it('records explicit acceptance against the version shown when the review opened', async () => {
  mocks.complete.mockResolvedValue({ matterId: 'matter-1', state: 'completed' });
  const view = render(page());
  openMatterActions();
  fireEvent.click(screen.getByRole('menuitem', { name: '验收事项' }));
  fireEvent.change(screen.getByRole('textbox', { name: '验收说明' }), {
    target: { value: '交付已核验，验收通过。' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '验收依据' }), {
    target: { value: 'report:1\nquality:confirmed' }
  });
  mocks.rowVersion = 3;
  view.rerender(page());
  fireEvent.click(screen.getByRole('button', { name: '确认验收' }));
  await waitFor(() =>
    expect(mocks.complete).toHaveBeenCalledWith({
      matterId: 'matter-1',
      summary: '交付已核验，验收通过。',
      evidenceRefs: ['report:1', 'quality:confirmed']
    })
  );
  expect(mocks.change).toHaveBeenCalledOnce();
});

it('keeps governance actions out of a read-only member view', () => {
  mocks.memory.canEdit = false;
  render(page('observer'));
  expect(screen.queryByRole('button', { name: '事项操作' })).toBeNull();
  expect(screen.queryByRole('button', { name: '验收事项' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '详情' }));
  expect(screen.getByText('原有交接约定')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '编辑记忆' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '详情' }));
  expect(screen.queryByRole('button', { name: '添加事项成员' })).toBeNull();
});

it('keeps a failed acceptance visible with its draft and original review version', async () => {
  mocks.complete.mockRejectedValue(new Error('事项已更新，请重新核对'));
  const view = render(page());
  openMatterActions();
  fireEvent.click(screen.getByRole('menuitem', { name: '验收事项' }));
  fireEvent.change(screen.getByRole('textbox', { name: '验收说明' }), {
    target: { value: '已经核对的交付说明' }
  });
  mocks.rowVersion = 4;
  view.rerender(page());
  fireEvent.click(screen.getByRole('button', { name: '确认验收' }));
  await screen.findByText('验收尚未保存');
  expect((screen.getByRole('textbox', { name: '验收说明' }) as HTMLTextAreaElement).value).toBe(
    '已经核对的交付说明'
  );
  expect(mocks.complete).toHaveBeenCalledWith(
    expect.objectContaining({ matterId: 'matter-1', summary: '已经核对的交付说明' })
  );
  expect(mocks.change).not.toHaveBeenCalled();
});

function fact(
  factId: string,
  validity: import('@keeco/shared/api').MatterFactView['validity'],
  summary: string
): import('@keeco/shared/api').MatterFactView {
  return {
    factId,
    matterId: 'matter-1',
    kind: 'date',
    key: 'release.date',
    summary,
    sourceRef: 'message-1',
    occurredAt: '2026-09-01T09:00:00Z',
    recordedAt: '2026-09-01T09:00:00Z',
    revision: 1,
    validity,
    recordedById: 'owner'
  };
}

describe('matter facts board', () => {
  it('separates current decisions from proposals and reveals provenance only on demand', () => {
    mocks.facts = [
      fact('fact-proposal', 'candidate', '建议推迟到 10/18'),
      fact('fact-decision', 'effective', '发布日期 10/16')
    ];
    const { unmount } = render(page());
    const board = screen.getByRole('list', { name: '已确认的事实与决定' });
    const rows = within(board).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('发布日期 10/16');
    expect(rows[0].textContent).toContain('已确认');
    const details = within(rows[0]).getByText('来源与时间').closest('details');
    expect(details?.open).toBe(false);
    fireEvent.click(within(rows[0]).getByText('来源与时间'));
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain('message-1');
    expect(details?.textContent).toContain('release.date');
    expect(details?.querySelector('time')?.dateTime).toBe('2026-09-01T09:00:00Z');
    const pending = screen.getByRole('list', { name: '待处理的事实与提议' });
    expect(pending.textContent).toContain('建议推迟到 10/18');
    expect(pending.textContent).toContain('待确认');
    expect(pending.textContent).not.toContain('发布日期 10/16');
    expect(
      pending.compareDocumentPosition(screen.getByRole('region', { name: '相关成员' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(mocks.confirmFact).not.toHaveBeenCalled();
    unmount();
    mocks.facts = [];
  });

  it('confirms a candidate as an explicit decision with its original identity', async () => {
    mocks.facts = [{ ...fact('fact-proposal', 'candidate', '建议推迟到 10/18'), value: '10/18' }];
    const { unmount } = render(page());
    fireEvent.click(screen.getByRole('button', { name: '确认事实：建议推迟到 10/18' }));
    await waitFor(() => expect(mocks.confirmFact).toHaveBeenCalled());
    expect(mocks.confirmFact.mock.calls[0][0]).toMatchObject({
      matterId: 'matter-1',
      kind: 'date',
      key: 'release.date',
      value: '10/18',
      confirm: true,
      supersedes: 'fact-proposal'
    });
    unmount();
    mocks.facts = [];
  });

  it('keeps the board read-only for non-owners', () => {
    mocks.facts = [fact('fact-proposal', 'candidate', '建议推迟到 10/18')];
    const { unmount } = render(page('guest'));
    expect(screen.queryByRole('button', { name: '确认事实：建议推迟到 10/18' })).toBeNull();
    expect(screen.getByText('待确认')).toBeTruthy();
    unmount();
    mocks.facts = [];
  });

  it('keeps expired, revoked and replaced records in collapsed history', () => {
    mocks.facts = [
      fact('current', 'effective', '发布日期 10/18'),
      fact('replaced', 'superseded', '发布日期 10/16'),
      fact('revoked', 'revoked', '已经撤销的约定'),
      fact('expired', 'expired', '已经过期的约定'),
      fact('pending', 'pending_verification', '需要重新核验的约定')
    ];
    render(page());
    const current = screen.getByRole('list', { name: '已确认的事实与决定' });
    expect(within(current).getAllByRole('listitem')).toHaveLength(1);
    const pending = screen.getByRole('list', { name: '待处理的事实与提议' });
    expect(pending.textContent).toContain('待核验');
    expect(within(pending).queryByRole('button')).toBeNull();
    const history = screen.getByText('查看历史记录').closest('details');
    expect(history?.open).toBe(false);
    fireEvent.click(screen.getByText('查看历史记录'));
    expect(history?.open).toBe(true);
    if (!history) throw new Error('history missing');
    expect(within(history).getAllByRole('listitem')).toHaveLength(3);
    expect(history.textContent).toContain('已被替代');
    expect(history.textContent).toContain('已撤销');
    expect(history.textContent).toContain('已过期');
    expect(within(history).queryByRole('button')).toBeNull();
  });

  it('does not silently lose facts after the twelfth record', () => {
    mocks.facts = [
      ...Array.from({ length: 14 }, (_, i) => fact(`current-${i}`, 'effective', `当前约定 ${i}`)),
      ...Array.from({ length: 14 }, (_, i) => fact(`old-${i}`, 'superseded', `历史约定 ${i}`))
    ];
    render(page());
    expect(
      within(screen.getByRole('list', { name: '已确认的事实与决定' })).getAllByRole('listitem')
    ).toHaveLength(14);
    fireEvent.click(screen.getByText('查看历史记录'));
    expect(
      within(screen.getByRole('list', { name: '历史事实与决定' })).getAllByRole('listitem')
    ).toHaveLength(14);
  });

  it('does not repeat current decisions and proposals from the reentry snapshot', () => {
    mocks.facts = [
      fact('current', 'effective', '发布日期 10/16'),
      fact('candidate', 'candidate', '建议推迟到 10/18')
    ];
    mocks.reentry.sections = [
      {
        kind: 'still_effective',
        entries: [
          {
            summary: '发布日期 10/16',
            sourceRef: 'message-1',
            at: '2026-09-01',
            validity: 'effective'
          }
        ]
      },
      {
        kind: 'pending_decisions',
        entries: [
          {
            summary: '建议推迟到 10/18',
            sourceRef: 'message-1',
            at: '2026-09-01',
            validity: 'candidate'
          }
        ]
      }
    ];
    render(page());
    expect(screen.getAllByText('发布日期 10/16')).toHaveLength(1);
    expect(screen.getAllByText('建议推迟到 10/18')).toHaveLength(1);
  });
});

describe('matter impact notice', () => {
  it('explains why related matters are affected without claiming execution', () => {
    mocks.facts = [fact('fact-pending', 'pending_verification', '方案 B 依赖')];
    mocks.impact = [
      {
        matterId: 'matter-website',
        depth: 1,
        reasons: [
          {
            relationId: 'rel-1',
            kind: 'reference',
            fromMatterId: 'matter-website',
            toMatterId: 'matter-1',
            affectedKey: 'release.plan'
          }
        ]
      }
    ];
    const { unmount } = render(page());
    const notice = screen.getByText(/关联影响/).closest('details');
    if (!notice) throw new Error('notice details missing');
    expect(notice.textContent).toContain('matter-website');
    expect(notice.textContent).toContain('引用');
    expect(notice.textContent).toContain('仍需明确决定');
    unmount();
    mocks.facts = [];
    mocks.impact = [];
  });
});

describe('matter reentry card', () => {
  it('keeps changes readable when an older response has no snapshot boundary', () => {
    const cursor = mocks.reentry.cursor;
    mocks.reentry.cursor = { seenFactRevision: 3 } as typeof cursor;
    mocks.reentry.sections = [
      {
        kind: 'changed',
        entries: [
          {
            summary: '新的交接说明',
            sourceRef: 'new-note',
            at: '2026-09-10T09:00:00Z',
            validity: 'candidate'
          }
        ]
      }
    ];
    const { unmount } = render(page());
    fireEvent.click(screen.getByText('自上次查看以来'));
    expect(screen.getByText('新的交接说明')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '标记已读' })).toBeNull();
    expect(mocks.markViewed).not.toHaveBeenCalled();
    unmount();
    mocks.reentry.cursor = cursor;
    mocks.reentry.sections = [];
  });

  it('requires an explicit read action and reports a failed read marker', async () => {
    mocks.reentry = {
      sections: [
        {
          kind: 'changed',
          entries: [
            {
              summary: '新测试结果影响方案 B 的一个依赖',
              sourceRef: 'message-12',
              at: '2026-09-08T09:00:00Z',
              validity: 'pending_verification'
            }
          ]
        }
      ],
      cursor: {
        seenFactRevision: 1,
        seenEventSequence: 4,
        latestEventSequence: 8,
        requiresReadRefresh: false
      }
    };
    mocks.markViewed.mockRejectedValue(new Error('service unavailable'));
    const { unmount } = render(page());
    expect(screen.getByText('自上次查看以来').closest('details')?.open).toBe(false);
    expect(mocks.markViewed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('自上次查看以来'));
    expect(screen.getByText(/新测试结果影响方案 B/)).toBeTruthy();
    expect(mocks.markViewed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '标记已读' }));
    expect(await screen.findByText('标记已读失败，请稍后重试。')).toBeTruthy();
    expect(mocks.markViewed).toHaveBeenCalledExactlyOnceWith({
      matterId: 'matter-1',
      throughEventSequence: 8
    });
    expect(screen.getByRole('button', { name: '标记已读' })).toBeTruthy();
    unmount();
    mocks.reentry = {
      sections: [],
      cursor: {
        seenFactRevision: 0,
        seenEventSequence: 0,
        latestEventSequence: 0,
        requiresReadRefresh: false
      }
    };
  });
});

describe('matter detail workspace tabs', () => {
  it('lists verified artifacts and keeps unverifiable ones collapsed', () => {
    mocks.documents = {
      data: [
        {
          documentId: 'doc-1',
          version: 3,
          digest: 'sha256:abc',
          format: 'docx',
          name: '整改报告',
          recordedAt: '2026-09-08T09:00:00Z'
        }
      ],
      unavailable: [
        {
          documentId: 'doc-2',
          version: 1,
          digest: 'sha256:def',
          format: 'pdf',
          name: '旧版报告',
          reason: 'digest_mismatch'
        }
      ]
    };
    render(page());
    fireEvent.click(screen.getByRole('button', { name: '成果' }));
    const verified = screen.getByRole('list', { name: '已核验成果' });
    expect(verified.textContent).toContain('整改报告');
    expect(verified.textContent).toContain('v3');
    const unavailable = screen.getByText(/暂不可用的成果/).closest('details');
    expect(unavailable?.open).toBe(false);
    fireEvent.click(screen.getByText(/暂不可用的成果/));
    expect(unavailable?.textContent).toContain('校验不一致');
  });

  it('shows related documents in details and lists a todo only once', () => {
    mocks.documents = {
      data: [
        { documentId: 'doc-1', version: 1, digest: 'sha256:a', format: 'docx', name: '发布计划' }
      ],
      unavailable: []
    };
    mocks.facts = [
      {
        factId: 'todo-1',
        matterId: 'matter-1',
        kind: 'todo',
        key: 'todo.release',
        summary: '确认发布窗口',
        recordedById: 'owner',
        sourceRef: 'discussion',
        validity: 'candidate',
        revision: 1,
        occurredAt: '2026-09-12T09:24:00Z',
        recordedAt: '2026-09-12T09:24:00Z'
      }
    ];
    render(page());
    expect(
      within(screen.getByRole('list', { name: '相关成果' })).getByText('发布计划')
    ).toBeTruthy();
    expect(screen.getAllByText('确认发布窗口')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: '待处理项' })).toBeNull();
  });

  it('explains that discussion needs a collaboration context before listing assignments', () => {
    mocks.assignments = [
      {
        assignmentId: 'assignment-1',
        collaborationId: 'collaboration-1',
        messageId: 'message-9',
        matterId: 'matter-1',
        matterTitle: '质量整改',
        matterState: 'active',
        source: 'explicit',
        confidence: 1,
        assignedById: 'owner',
        createdAt: '2026-09-08T09:00:00Z'
      },
      {
        assignmentId: 'assignment-2',
        collaborationId: 'collaboration-1',
        messageId: 'message-10',
        matterId: 'another-matter',
        matterTitle: '其他事项',
        matterState: 'active',
        source: 'explicit',
        confidence: 1,
        assignedById: 'owner',
        createdAt: '2026-09-08T09:00:00Z'
      }
    ];
    render(page());
    fireEvent.click(screen.getByRole('button', { name: '讨论' }));
    expect(screen.getByText(/从会话中指派消息后/)).toBeTruthy();
    expect(screen.queryByText('message-9')).toBeNull();
  });

  it('renders the current stage ladder and the open todo checklist', () => {
    mocks.workspace = {
      priority: 'high',
      external: false,
      tags: [],
      dueAt: null,
      stageKey: 'build',
      stages: [
        { key: 'intake', label: '需求确认', state: 'completed' },
        { key: 'build', label: '开发完成', state: 'active' },
        { key: 'release', label: '发布', state: 'pending' }
      ]
    };
    mocks.facts = [
      {
        ...fact('todo-1', 'candidate', '补齐追溯链'),
        kind: 'todo'
      }
    ];
    render(page());
    const ladder = screen.getByLabelText('当前状态');
    expect(ladder.textContent).toContain('需求确认');
    expect(ladder.textContent).toContain('开发完成');
    const checklist = screen.getByRole('region', { name: '待处理事项' });
    expect(checklist.textContent).toContain('补齐追溯链');
    // Stage dots are numbered, and the current milestone is marked for CSS.
    expect(ladder.querySelectorAll('.matter-stage-dot')).toHaveLength(3);
    expect(ladder.querySelector('[data-current="true"]')?.textContent).toContain('开发完成');
    fireEvent.click(screen.getByRole('checkbox', { name: '完成待办：补齐追溯链' }));
    expect(mocks.confirmFact).toHaveBeenCalledWith(
      expect.objectContaining({
        matterId: 'matter-1',
        kind: 'todo',
        confirm: true,
        supersedes: 'todo-1'
      })
    );
  });

  it('keeps the todo checklist read-only for non-owners', () => {
    mocks.facts = [{ ...fact('todo-1', 'candidate', '补齐追溯链'), kind: 'todo' }];
    render(page('guest'));
    const checkbox = screen.getByRole('checkbox', {
      name: '完成待办：补齐追溯链'
    }) as HTMLInputElement;
    expect(checkbox.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '添加待办' })).toBeNull();
  });

  it('records a manually added todo as a confirmed fact with its recorder', async () => {
    mocks.confirmFact.mockResolvedValue({ data: [] });
    render(page());
    fireEvent.click(screen.getByRole('button', { name: '添加待办' }));
    fireEvent.change(screen.getByRole('textbox', { name: '待办内容' }), {
      target: { value: '确认对外公告内容' }
    });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '添加待办' }));
    await waitFor(() =>
      expect(mocks.confirmFact).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: 'matter-1',
          kind: 'todo',
          summary: '确认对外公告内容',
          sourceRef: 'manual:owner',
          confirm: true
        })
      )
    );
  });

  it('surfaces the latest progress, linked artifacts and members in the details body', () => {
    mocks.aggregates = {
      discussionCount: 2,
      openTodoCount: 1,
      pendingDecisionCount: 0,
      memberCount: 1,
      members: [{ id: 'owner', displayName: '王工', role: 'owner' }],
      latestProgress: {
        type: 'matter.document_verified',
        actorName: '产品助手',
        summary: '测试发现 2 个中风险问题。',
        at: new Date().toISOString()
      }
    };
    mocks.documents = {
      data: [
        {
          documentId: 'doc-1',
          version: 3,
          digest: 'sha256:abc',
          format: 'docx',
          name: '整改报告',
          recordedAt: '2026-09-08T09:00:00Z'
        }
      ],
      unavailable: []
    };
    render(page());
    expect(screen.getByText('最新进展')).toBeTruthy();
    expect(screen.getByText('测试发现 2 个中风险问题。')).toBeTruthy();
    expect(screen.getByText('相关成果')).toBeTruthy();
    const artifacts = screen.getByRole('list', { name: '相关成果' });
    expect(artifacts.textContent).toContain('整改报告');
    expect(within(artifacts).getByRole('button', { name: /打\s*开/ })).toBeTruthy();
    expect(screen.getByLabelText('相关成员')).toBeTruthy();
  });
});
