import { beforeEach, expect, it, vi } from 'vitest';
import {
  captureSessionDraft,
  clearAllSessionDrafts,
  clearSessionDraft,
  hasPreviousSessionDraft,
  loadSessionAttachmentRefs,
  loadSessionCapabilities,
  loadSessionDraft,
  loadSessionDraftAgent,
  loadSessionReferences,
  restorePreviousSessionDraft,
  saveSessionAttachmentRefs,
  saveSessionDraft,
  saveSessionDraftSnapshot,
  sessionDraftSnapshotFrom,
  transferSessionDraft
} from './sessionDraft';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
const snapshot = () =>
  sessionDraftSnapshotFrom({
    text: '还未发送的正文',
    attachments: [
      { fileId: 'server-file', name: '资料.pdf', mimeType: 'application/pdf', sizeBytes: 25 }
    ],
    capabilities: {
      modelId: 'chosen-model',
      knowledgeBaseIds: ['kb'],
      applications: [],
      executionOptions: { approvalMode: 'always_ask' },
      runtimeMode: null
    },
    references: [{ resourceId: 'doc', versionRef: 'v2' }],
    skills: [{ skillId: 'skill', revisionId: 'r1' }],
    documents: [],
    agent: {
      id: '019f0000-0000-7000-8000-000000000001',
      name: '写作助手',
      installationId: '019f0000-0000-7000-8000-000000000002'
    }
  });
it('moves the complete snapshot atomically and later edits remain readable after reload', () => {
  const target = captureSessionDraft('owner', 'project:p');
  transferSessionDraft('owner', 'project:p', snapshot(), target);
  expect(loadSessionDraft('owner', 'project:p')).toBe('还未发送的正文');
  expect(loadSessionAttachmentRefs('owner', 'project:p')[0]?.fileId).toBe('server-file');
  expect(loadSessionCapabilities('owner', 'project:p').modelId).toBe('chosen-model');
  expect(loadSessionReferences('owner', 'project:p')[0]?.versionRef).toBe('v2');
  expect(loadSessionDraftAgent('owner', 'project:p')).toMatchObject({
    id: '019f0000-0000-7000-8000-000000000001',
    installationId: '019f0000-0000-7000-8000-000000000002'
  });
  saveSessionDraft('owner', 'project:p', '切换后继续编辑');
  expect(loadSessionDraft('owner', 'project:p')).toBe('切换后继续编辑');
  expect(loadSessionAttachmentRefs('owner', 'project:p')).toHaveLength(1);
  expect(loadSessionDraft('someone-else', 'project:p')).toBe('');
});
it('retains both conflicting drafts, including attachments, and makes restoration reversible', () => {
  saveSessionDraft('owner', 'project:p', '目标项目原稿');
  saveSessionAttachmentRefs('owner', 'project:p', [
    { fileId: 'old-file', name: '原稿.txt', mimeType: 'text/plain', sizeBytes: 10 }
  ]);
  transferSessionDraft('owner', 'project:p', snapshot(), captureSessionDraft('owner', 'project:p'));
  expect(hasPreviousSessionDraft('owner', 'project:p')).toBe(true);
  restorePreviousSessionDraft('owner', 'project:p');
  expect(loadSessionDraft('owner', 'project:p')).toBe('目标项目原稿');
  expect(loadSessionAttachmentRefs('owner', 'project:p')[0]?.fileId).toBe('old-file');
  restorePreviousSessionDraft('owner', 'project:p');
  expect(loadSessionDraft('owner', 'project:p')).toBe('还未发送的正文');
});
it('does not change either draft on quota failure or a target changed in another tab', () => {
  saveSessionDraftSnapshot('owner', 'new', snapshot());
  const target = captureSessionDraft('owner', 'project:p');
  saveSessionDraft('owner', 'project:p', '另一标签页编辑');
  expect(() => transferSessionDraft('owner', 'project:p', snapshot(), target)).toThrow(
    '其他页面更新'
  );
  const current = captureSessionDraft('owner', 'project:p');
  const setter = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  expect(() => transferSessionDraft('owner', 'project:p', snapshot(), current)).toThrow('quota');
  setter.mockRestore();
  expect(loadSessionDraft('owner', 'project:p')).toBe('另一标签页编辑');
  expect(loadSessionDraft('owner', 'new')).toBe('还未发送的正文');
  expect(loadSessionAttachmentRefs('owner', 'new')).toHaveLength(1);
});
it('clears transferred draft contents and backups without affecting another user', () => {
  saveSessionDraftSnapshot('owner', 'project:p', snapshot());
  saveSessionDraftSnapshot('other', 'project:p', snapshot());
  clearSessionDraft('owner', 'project:p');
  expect(loadSessionDraft('owner', 'project:p')).toBe('');
  expect(loadSessionDraftAgent('owner', 'project:p')).toBeUndefined();
  saveSessionDraftSnapshot('owner', 'new', snapshot());
  clearAllSessionDrafts('owner');
  expect(loadSessionDraft('owner', 'new')).toBe('');
  expect(loadSessionDraft('other', 'project:p')).toBe('还未发送的正文');
});
