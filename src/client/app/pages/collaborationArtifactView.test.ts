import { describe, expect, it } from 'vitest';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  artifactDisplayTitle,
  artifactQuickActions,
  artifactStableId,
  buildCollaborationArtifacts,
  classifyArtifactStatus,
  classifyArtifactType,
  formatArtifactTime,
  isCollaborationWorkArtifact,
  matchesArtifactType,
  producerFromDetail,
  selectRecentWorkingSet
} from './collaborationArtifactView';

const generated: CollaborationReferenceItem = {
  id: 'file-report',
  kind: 'generated',
  title: '测试报告 v3.2.md',
  mediaType: 'text/markdown',
  detail: '测试助手的产出',
  runId: 'run-1',
  attachment: {
    id: 'att-report',
    name: '测试报告 v3.2.md',
    mediaType: 'text/markdown',
    sizeBytes: 128,
    contentDigest: '',
    extractedCharacters: 0,
    truncated: false,
    status: 'ready',
    createdAt: '2026-09-10T10:30:00.000Z'
  }
};

const livingDoc: CollaborationReferenceItem = {
  id: 'document:office-home',
  kind: 'generated',
  title: '首页方案.docx',
  officeDocumentId: 'office-home',
  officeDocumentVersion: 3,
  mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  detail: '产品助手的产出',
  runId: 'run-2'
};

const upload: CollaborationReferenceItem = {
  id: 'upload-1',
  kind: 'upload',
  title: '用户调研原始数据.xlsx',
  mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

describe('collaboration artifact identity', () => {
  it('keeps work artifacts distinct from materials and capabilities', () => {
    expect(isCollaborationWorkArtifact(generated)).toBe(true);
    expect(isCollaborationWorkArtifact(livingDoc)).toBe(true);
    expect(isCollaborationWorkArtifact(upload)).toBe(false);
    expect(isCollaborationWorkArtifact({ id: 'agent-1', kind: 'agent', title: '周报助手' })).toBe(
      false
    );
  });

  it('uses the working document as the stable identity across versions', () => {
    expect(artifactStableId(livingDoc)).toBe('document:office-home');
    expect(artifactDisplayTitle('首页方案 v3.docx')).toBe('首页方案');
    expect(artifactDisplayTitle('首页方案-最终版')).toBe('首页方案');
  });
});

describe('artifact classification', () => {
  it('classifies living documents as in-progress work, not uploaded files', () => {
    expect(classifyArtifactType(livingDoc)).toBe('design');
    expect(classifyArtifactStatus(livingDoc)).toBe('in_progress');
    expect(classifyArtifactType(generated)).toBe('report');
    expect(classifyArtifactStatus(generated)).toBe('completed');
    expect(
      classifyArtifactType({
        id: 'data-1',
        kind: 'generated',
        title: '用户调研数据.xlsx',
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      })
    ).toBe('dataset');
  });
});

describe('buildCollaborationArtifacts', () => {
  it('merges versions of the same document and links the producing matter', () => {
    const artifacts = buildCollaborationArtifacts({
      items: [
        livingDoc,
        { ...livingDoc, id: 'document:office-home:v2', officeDocumentVersion: 2 },
        generated,
        upload,
        { id: 'agent-1', kind: 'agent', title: '周报助手' }
      ],
      matters: [{ matterId: 'matter-home', title: '首页改版', state: 'active' }],
      matterDocuments: [
        {
          matterId: 'matter-home',
          title: '首页改版',
          state: 'active',
          documents: [
            {
              documentId: 'office-home',
              version: 3,
              digest: 'sha256:abc',
              format: 'docx',
              name: '首页方案.docx',
              sourceRunId: 'run-2'
            }
          ]
        }
      ],
      collaborators: [
        { id: 'human:u1', name: '周鹏', type: 'human' },
        { id: 'agent:product', name: '产品助手', type: 'agent' }
      ],
      currentUserId: 'u1',
      favorites: ['document:office-home']
    });

    expect(artifacts.map((item) => item.id).sort()).toEqual([
      'attachment:att-report',
      'document:office-home'
    ]);
    const homepage = artifacts.find((item) => item.id === 'document:office-home');
    expect(homepage).toMatchObject({
      title: '首页方案',
      versionLabel: 'v3',
      status: 'in_progress',
      favorite: true,
      matter: { matterId: 'matter-home', title: '首页改版', relation: 'produced_by' }
    });
    expect(homepage?.members.map((member) => member.name)).not.toContain('周鹏');
    expect(homepage?.members.map((member) => member.name)).toContain('产品助手');
    expect(homepage?.activities[0]?.text).toBe('已记录成果 v3');
    expect(homepage?.activities[0]?.at).toBeUndefined();
  });

  it('prefers the current matter and recent opens for the working set', () => {
    const artifacts = buildCollaborationArtifacts({
      items: [
        livingDoc,
        generated,
        {
          id: 'plan',
          kind: 'generated',
          title: '发布计划.docx',
          officeDocumentId: 'office-plan',
          officeDocumentVersion: 1,
          mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          attachment: {
            id: 'att-plan',
            name: '发布计划.docx',
            mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            sizeBytes: 64,
            contentDigest: '',
            extractedCharacters: 0,
            truncated: false,
            status: 'ready',
            createdAt: '2026-09-11T01:00:00.000Z'
          }
        }
      ],
      matters: [{ matterId: 'matter-home', title: '首页改版', state: 'active' }],
      matterDocuments: [
        {
          matterId: 'matter-home',
          title: '首页改版',
          state: 'active',
          documents: [
            {
              documentId: 'office-home',
              version: 3,
              digest: 'sha256:abc',
              format: 'docx',
              name: '首页方案',
              sourceRunId: 'run-2'
            }
          ]
        }
      ]
    });
    expect(artifacts.find((item) => item.id === 'document:office-home')?.matter?.matterId).toBe(
      'matter-home'
    );
    const working = selectRecentWorkingSet(artifacts, {
      currentMatterId: 'matter-home',
      openedIds: ['attachment:att-report'],
      limit: 2
    });
    expect(working.map((item) => item.id)).toContain('document:office-home');
    expect(working[0]?.id).toBe('document:office-home');
  });
});

describe('artifact presentation helpers', () => {
  it('formats relative time and type-specific actions', () => {
    const now = Date.parse('2026-09-11T03:00:00.000Z');
    expect(formatArtifactTime('2026-09-11T01:00:00.000Z', now)).toBe('2 小时前');
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(18, 30, 0, 0);
    expect(formatArtifactTime(yesterday.toISOString(), now)).toBe('昨天 18:30');
    expect(producerFromDetail('测试助手的产出')).toBe('测试助手');
    expect(artifactQuickActions('code').map((item) => item.key)).toEqual([
      'open',
      'versions',
      'share'
    ]);
    expect(
      matchesArtifactType(buildCollaborationArtifacts({ items: [generated] })[0]!, 'document')
    ).toBe(true);
  });
});

it('preserves meaningful numbers in artifact titles', () => {
  expect(artifactDisplayTitle('2026预算.docx')).toBe('2026预算');
  expect(artifactDisplayTitle('财务报告2026.pdf')).toBe('财务报告2026');
});
it('does not prioritize unrelated artifacts when there is no current matter', () => {
  const artifacts = buildCollaborationArtifacts({ items: [livingDoc, generated] });
  artifacts[0].matter = {
    matterId: 'linked',
    title: '有关事项',
    state: 'active',
    relation: 'produced_by'
  };
  const recent = selectRecentWorkingSet(artifacts, { openedIds: [artifacts[0].id], limit: 1 });
  expect(recent[0].id).toBe(artifacts[0].id);
});
