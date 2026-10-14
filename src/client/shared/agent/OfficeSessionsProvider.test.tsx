import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useContext, useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AccountOfficeSessions,
  OfficeSessionsProvider,
  useOfficeReferenceSessions
} from './OfficeSessionsProvider';
import { useOfficeSession, type OfficeSession, type OfficeSource } from './useOfficeSession';
import { OfficeSessionContext, type OfficeSessionRegistry } from './officeSessionContext';
import { EditorDraftScope, editorDraftKey } from './editorDraftStorage';
import { ApiError } from '../api/errors';
import { invokeOffice, type OfficeDocument } from '../api/office';
import type { SessionDocumentReference } from '@keeco/contracts';

const confirmClose = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../auth', async (original) => ({
  ...(await original<typeof import('../auth')>()),
  useAuth: () => ({
    user: { accountId: 'authoritative-account', id: 'legacy-member', tenantId: 'tenant' }
  })
}));
vi.mock('@keeco/components/basic', async (original) => {
  const actual = await original<typeof import('@keeco/components/basic')>();
  return {
    ...actual,
    App: { ...actual.App, useApp: () => ({ modal: { confirm: confirmClose } }) }
  };
});
vi.mock('../api/office', async (original) => ({
  ...(await original<typeof import('../api/office')>()),
  invokeOffice: vi.fn(),
  fetchOfficeCapabilities: vi.fn(async () => ({})),
  listOfficeProposals: vi.fn(async () => [])
}));
const latest = new Map<string, OfficeSession>();
let registry: OfficeSessionRegistry | null;
let saved: OfficeDocument;
const view = (version: number): OfficeDocument => ({
  documentId: 'doc',
  version,
  digest: String(version).repeat(64),
  format: 'docx',
  result: {
    inspect: {
      kind: 'docx',
      blocks: [{ blockId: 'p1', type: 'paragraph', text: '原文', editable: true }]
    }
  }
});
const source: OfficeSource = { documentId: 'doc', name: '共享.docx' };
function Probe() {
  const value = useContext(OfficeSessionContext);
  useLayoutEffect(() => {
    registry = value;
  }, [value]);
  return null;
}
function Mirror({ name, file = source }: { name: string; file?: OfficeSource }) {
  const session = useOfficeSession(file);
  useLayoutEffect(() => {
    latest.set(name, session);
  }, [name, session]);
  return (
    <output aria-label={name}>
      {session.error || session.values['block:p1'] || session.document?.version || 'loading'}
    </output>
  );
}
function App({
  scope = 'account:one',
  left = true,
  right = true,
  alias = false
}: {
  scope?: string;
  left?: boolean;
  right?: boolean;
  alias?: boolean;
}) {
  return (
    <OfficeSessionsProvider scope={scope}>
      <Probe />
      {left ? (
        <EditorDraftScope.Provider value="old:left">
          <Mirror name="left" />
        </EditorDraftScope.Provider>
      ) : null}
      {right ? (
        <EditorDraftScope.Provider value="old:right">
          <Mirror
            name="right"
            file={alias ? { attachmentId: 'attachment', name: '别名.docx' } : source}
          />
        </EditorDraftScope.Provider>
      ) : null}
    </OfficeSessionsProvider>
  );
}
const reference: SessionDocumentReference = {
  annotations: [],
  intent: 'analysis',
  selection: {
    documentId: 'doc',
    version: 1,
    digest: '1'.repeat(64),
    format: 'docx',
    name: '共享.docx',
    label: '第一段',
    blockId: 'p1'
  }
};
function stage(name: string, text: string) {
  latest.get(name)!.stage('block:p1', [{ type: 'setTextBody', blockId: 'p1', text }], text);
}
beforeEach(() => {
  latest.clear();
  registry = null;
  localStorage.clear();
  vi.clearAllMocks();
  saved = view(1);
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'transact') saved = view(saved.version + 1);
    if (operation === 'snapshot')
      return {
        ...saved,
        digest: 'd'.repeat(64),
        snapshot: true,
        snapshotId: '0199aa00-0000-7000-8000-000000000001',
        savedDigest: saved.digest,
        draftSequence: input['draftSequence'] as number
      };
    return saved;
  });
});
afterEach(cleanup);
async function ready(...names: string[]) {
  await waitFor(() => {
    for (const name of names) expect(latest.get(name)?.document?.documentId).toBe('doc');
  });
}

it('uses the authoritative account identity for recovery storage across application windows', async () => {
  render(
    <AccountOfficeSessions>
      <Probe />
      <EditorDraftScope.Provider value="legacy-window">
        <Mirror name="left" />
      </EditorDraftScope.Provider>
    </AccountOfficeSessions>
  );
  await ready('left');
  act(() => stage('left', '统一账号草稿'));
  expect(
    localStorage.getItem(editorDraftKey('account:authoritative-account', 'office:doc'))
  ).toContain('统一账号草稿');
  expect(localStorage.getItem(editorDraftKey('account:legacy-member', 'office:doc'))).toBeNull();
});

it('shares one draft, sequence, undo history and automatic-save setting across two views and an attachment alias', async () => {
  render(<App alias />);
  await ready('left', 'right');
  expect(registry!.viewCount('doc')).toBe(2);
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'open')
  ).toHaveLength(1);
  act(() => {
    stage('left', '左侧输入');
    latest.get('right')!.setAutoSave(false);
  });
  expect(screen.getByLabelText('right').textContent).toBe('左侧输入');
  expect(latest.get('left')!.autoSave).toBe(false);
  expect(latest.get('left')!.draftSequence).toBe(latest.get('right')!.draftSequence);
  act(() => stage('right', '右侧接着输入'));
  expect(screen.getByLabelText('left').textContent).toBe('右侧接着输入');
  await act(async () => {
    await latest.get('left')!.undo();
  });
  expect(screen.getByLabelText('right').textContent).toBe('左侧输入');
});

it('shares the same owner during strict effect remounts', async () => {
  render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  await ready('left', 'right');
  act(() => stage('left', '严格生命周期草稿'));
  expect(screen.getByLabelText('right').textContent).toBe('严格生命周期草稿');
});

it('revalidates authority before reopening a cached document view', async () => {
  const rendered = render(<App right={false} />);
  await ready('left');
  vi.mocked(invokeOffice).mockRejectedValue(new ApiError(403, '文档权限已撤销'));
  rendered.rerender(<App />);
  await waitFor(() =>
    expect(screen.getByLabelText('right').textContent).toContain('文档权限已撤销')
  );
  expect(latest.get('right')!.document).toBeUndefined();
});

it('serializes saves from mirrors and keeps typing from the other view while the same receipt is pending', async () => {
  let finish!: (view: OfficeDocument) => void;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return saved;
  });
  render(<App />);
  await ready('left', 'right');
  act(() => stage('left', '冻结稿'));
  let saving!: Promise<boolean>;
  await act(async () => {
    saving = latest.get('left')!.save();
    expect(await latest.get('right')!.save()).toBe(false);
  });
  expect(
    vi.mocked(invokeOffice).mock.calls.filter(([operation]) => operation === 'transact')
  ).toHaveLength(1);
  act(() => stage('right', '保存中继续输入'));
  await act(async () => {
    saved = view(2);
    finish(saved);
    expect(await saving).toBe(true);
  });
  for (const name of ['left', 'right']) {
    expect(latest.get(name)!.document?.version).toBe(2);
    expect(latest.get(name)!.values['block:p1']).toBe('保存中继续输入');
    expect(latest.get(name)!.dirty).toBe(true);
  }
});

it('keeps a closed document controller actionable without creating an independent preparation buffer', async () => {
  const rendered = render(<App />);
  await ready('left', 'right');
  act(() => stage('left', '关闭后的草稿'));
  expect(await latest.get('left')!.canLeave()).toBe(true);
  expect(confirmClose).not.toHaveBeenCalled();
  rendered.rerender(<App left={false} />);
  expect(registry!.viewCount('doc')).toBe(1);
  expect(screen.getByLabelText('right').textContent).toBe('关闭后的草稿');
  rendered.rerender(<App left={false} right={false} />);
  expect(registry!.viewCount('doc')).toBe(0);
  let baseline;
  await act(async () => {
    baseline = await registry!.preparer('doc')!([reference]).prepare();
  });
  expect(baseline).toMatchObject({
    documentId: 'doc',
    snapshotId: '0199aa00-0000-7000-8000-000000000001'
  });
  expect(vi.mocked(invokeOffice).mock.calls.some(([operation]) => operation === 'transact')).toBe(
    false
  );
  rendered.rerender(<App right={false} />);
  await ready('left');
  expect(screen.getByLabelText('left').textContent).toBe('关闭后的草稿');
});

it('isolates a new account and ignores an old save response while preserving the previous account recovery copy', async () => {
  let finish!: (view: OfficeDocument) => void;
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'transact')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return saved;
  });
  const rendered = render(<App right={false} />);
  await ready('left');
  act(() => stage('left', '前一个账号草稿'));
  let saving!: Promise<boolean>;
  act(() => {
    saving = latest.get('left')!.save();
  });
  rendered.rerender(<App scope="account:two" right={false} />);
  await ready('left');
  expect(screen.getByLabelText('left').textContent).not.toContain('前一个账号草稿');
  await act(async () => {
    finish(view(2));
    await saving;
  });
  expect(latest.get('left')!.document?.version).toBe(1);
  expect(localStorage.getItem(editorDraftKey('account:one', 'office:doc'))).toContain(
    '前一个账号草稿'
  );
  expect(localStorage.getItem(editorDraftKey('account:two', 'office:doc'))).toBeNull();
});

it('recovers a proven old view draft into account storage without deleting it or resurrecting it after saving', async () => {
  const old = {
    baseline: view(1),
    draftSequence: 5,
    draft: {
      staged: { 'block:p1': [{ type: 'setTextBody', blockId: 'p1', text: '旧视图草稿' }] },
      values: { 'block:p1': '旧视图草稿' }
    },
    inFlight: { staged: {}, values: {} },
    sourceRebasePending: false
  };
  const raw = JSON.stringify({ version: 1, data: old });
  localStorage.setItem(editorDraftKey('old:left', 'office:doc'), raw);
  const first = render(<App right={false} />);
  await ready('left');
  expect(screen.getByLabelText('left').textContent).toBe('旧视图草稿');
  expect(latest.get('left')!.recovered).toBe(true);
  expect(localStorage.getItem(editorDraftKey('old:left', 'office:doc'))).toBe(raw);
  await act(async () => {
    expect(await latest.get('left')!.save()).toBe(true);
  });
  first.unmount();
  latest.clear();
  render(<App right={false} />);
  await ready('left');
  expect(latest.get('left')!.document?.version).toBe(2);
  expect(latest.get('left')!.dirty).toBe(false);
  expect(latest.get('left')!.recovered).toBe(false);
  expect(localStorage.getItem(editorDraftKey('old:left', 'office:doc'))).toBe(raw);
});

it('refuses an independent legacy draft without overwriting either recovery copy', async () => {
  const rendered = render(<App right={false} />);
  await ready('left');
  act(() => stage('left', '当前共享草稿'));
  const raw = JSON.stringify({
    version: 1,
    data: {
      baseline: view(1),
      draft: {
        staged: { 'block:p1': [{ type: 'setTextBody', blockId: 'p1', text: '另一份旧草稿' }] },
        values: { 'block:p1': '另一份旧草稿' }
      }
    }
  });
  localStorage.setItem(editorDraftKey('old:right', 'office:doc'), raw);
  rendered.rerender(<App />);
  await waitFor(() =>
    expect(screen.getByLabelText('right').textContent).toContain('另一份旧的本地草稿')
  );
  expect(screen.getByLabelText('left').textContent).toBe('当前共享草稿');
  expect(localStorage.getItem(editorDraftKey('old:right', 'office:doc'))).toBe(raw);
});

it('hydrates a referenced document after refresh even when its editor view is closed', async () => {
  const rendered = render(<App right={false} />);
  await ready('left');
  act(() => stage('left', '引用的未保存草稿'));
  rendered.unmount();
  latest.clear();
  function ClosedReference() {
    useOfficeReferenceSessions([source]);
    return <Probe />;
  }
  render(
    <OfficeSessionsProvider scope="account:one">
      <ClosedReference />
    </OfficeSessionsProvider>
  );
  await waitFor(() => expect(registry?.get('doc')?.loading).toBe(false));
  expect(registry!.viewCount('doc')).toBe(0);
  expect(registry!.get('doc')!.values['block:p1']).toBe('引用的未保存草稿');
  let prepared;
  await act(async () => {
    prepared = await registry!.preparer('doc')!([reference]).prepare();
  });
  expect(prepared).toMatchObject({ snapshotId: '0199aa00-0000-7000-8000-000000000001' });
});

it('does not import a legacy draft before the backend proves document ownership', async () => {
  const raw = JSON.stringify({
    version: 1,
    data: { baseline: view(1), draft: { staged: { x: [{}] }, values: { x: 'private' } } }
  });
  localStorage.setItem(editorDraftKey('old:left', 'office:doc'), raw);
  vi.mocked(invokeOffice).mockRejectedValue(new ApiError(403, 'forbidden'));
  render(<App right={false} />);
  await waitFor(() => expect(latest.get('left')?.loading).toBe(false));
  expect(localStorage.getItem(editorDraftKey('account:one', 'office:doc'))).toBeNull();
  expect(localStorage.getItem(editorDraftKey('old:left', 'office:doc'))).toBe(raw);
});
