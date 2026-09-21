import { describe, expect, it } from 'vitest';
import type { CollaborationRunActivityView, CollaborationRunView } from '@tlaic/shared/api';
import {
  collectCollaborationSideItems,
  extractEmbeddedMessageReferences
} from './collaborationSideItems';

const presentation = {
  lifecycle: 'active' as const,
  stage: 2,
  label: '执行中',
  detail: '正在执行',
  activity: '正在执行',
  tone: 'running',
  allowedActions: ['cancel'] as CollaborationRunView['presentation']['allowedActions']
};

function run(
  overrides: Partial<CollaborationRunView> & { message?: string } = {}
): CollaborationRunView & { message?: string } {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
    status: 'running',
    presentation,
    strategy: 'direct',
    steps: [],
    usage: {
      tokens: 0,
      costMicros: 0,
      maxTokens: 0,
      maxCostMicros: 0,
      handoffs: 0,
      replans: 0
    },
    createdAt: '2026-08-20T04:00:00Z',
    updatedAt: '2026-08-20T04:00:00Z',
    ...overrides
  };
}

describe('collectCollaborationSideItems', () => {
  it('does not treat a partial attachment placeholder as quoted document content', () => {
    const items = collectCollaborationSideItems({
      runs: [
        run({
          attachments: [
            {
              id: 'blank-doc',
              name: 'blank.docx',
              mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              sizeBytes: 512,
              contentDigest: 'sha256:abc',
              extractedCharacters: 0,
              truncated: false,
              status: 'partial',
              parseDiagnostic: 'text_unavailable',
              preview: '[Office attachment: blank.docx; full-text extraction unavailable]',
              createdAt: '2026-08-20T04:00:00Z'
            }
          ]
        })
      ]
    });
    expect(items.references[0]?.attachment?.status).toBe('partial');
    expect(items.references[0]?.content).toBeUndefined();
  });

  it('keeps document and export associations after every original trace card is compacted', () => {
    const value = run({
      activities: [],
      activityWindow: { epoch: 5, retained: 0, hasEarlier: true },
      documentReceipts: [
        {
          activityId: 'export-v1',
          revision: 1,
          documentId: 'office-release',
          version: 1,
          digest: `sha256:${'1'.repeat(64)}`,
          format: 'docx',
          name: '发布计划.docx',
          attachmentId: 'export-v1',
          sizeBytes: 1000
        },
        {
          activityId: 'edit-v2',
          revision: 1,
          documentId: 'office-release',
          version: 2,
          digest: `sha256:${'2'.repeat(64)}`,
          format: 'docx',
          name: '发布计划.docx'
        }
      ]
    });
    const first = collectCollaborationSideItems({ runs: [value] });
    expect(first.references).toHaveLength(1);
    expect(first.references[0]).toMatchObject({
      officeDocumentId: 'office-release',
      officeDocumentVersion: 2
    });
    expect(first.references[0]?.attachment).toBeUndefined();
    expect(first.documentLinks).toEqual({ 'export-v1': 'office-release' });
    expect(collectCollaborationSideItems({ runs: [JSON.parse(JSON.stringify(value))] })).toEqual(
      first
    );
  });

  it('does not override an authoritative empty receipt projection with stale hot activities', () => {
    const value = run({
      documentReceipts: [],
      activities: [
        {
          activityId: 'old-create',
          kind: 'tool',
          status: 'succeeded',
          operation: 'create',
          output: {
            documentId: 'office-release',
            version: 1,
            digest: '1'.repeat(64),
            format: 'docx',
            result: { title: '发布计划' }
          }
        }
      ]
    });
    expect(collectCollaborationSideItems({ runs: [value] }).references).toEqual([]);
  });

  const documentReceipt = (
    version = 1,
    overrides: Partial<CollaborationRunActivityView> = {}
  ): CollaborationRunActivityView => ({
    activityId: `create-or-edit-${version}`,
    revision: 1,
    kind: 'tool',
    status: 'succeeded',
    operation: 'tool_1234567890abcdef_create',
    subject: 'Office',
    output: {
      documentId: 'office-release-plan',
      format: 'docx',
      version,
      digest: String(version).repeat(64),
      result: { title: '发布计划' }
    },
    ...overrides
  });

  it('makes a working document available before any export or assistant reply exists', () => {
    const references = collectCollaborationSideItems({
      runs: [run({ activities: [documentReceipt()] })]
    }).references;
    expect(references).toHaveLength(1);
    expect(references[0]).toMatchObject({
      id: 'document:office-release-plan',
      title: '发布计划.docx',
      kind: 'generated',
      officeDocumentId: 'office-release-plan',
      officeDocumentVersion: 1,
      officeDocumentDigest: `sha256:${'1'.repeat(64)}`,
      runId: 'run-1'
    });
    expect(references[0]?.attachment).toBeUndefined();
  });

  it('keeps the highest recorded version under one identity regardless of run order', () => {
    const earlier = run({ runId: 'earlier', activities: [documentReceipt(1)] });
    const later = run({ runId: 'later', activities: [documentReceipt(3), documentReceipt(2)] });
    for (const runs of [
      [earlier, later],
      [later, earlier]
    ]) {
      const references = collectCollaborationSideItems({ runs }).references;
      expect(references).toHaveLength(1);
      expect(references[0]).toMatchObject({
        id: 'document:office-release-plan',
        officeDocumentVersion: 3,
        runId: 'later',
        detail: '已记录 v3'
      });
    }
  });

  it('restores a document from a bounded receipt and a delegated tool observation', () => {
    const activity = documentReceipt();
    activity.output = { truncated: true, originalBytes: 7000, receipt: activity.output! };
    const value = run({
      steps: [
        {
          id: 'draft',
          role: 'delegate',
          status: 'failed',
          agentName: '文档助手',
          attempt: 1,
          dependsOn: [],
          agentLoop: { status: 'failed', turns: [{ number: 1, steps: [activity] }] }
        }
      ]
    });
    expect(collectCollaborationSideItems({ runs: [value] }).references[0]).toMatchObject({
      officeDocumentId: 'office-release-plan',
      officeDocumentVersion: 1
    });
  });

  it('does not turn prose, failed or unattributed output into a working document', () => {
    const receipt = documentReceipt().output;
    const value = run({
      result: receipt,
      message: JSON.stringify(receipt),
      activities: [
        documentReceipt(1, { activityId: 'failed', status: 'failed' }),
        documentReceipt(1, { activityId: 'running', status: 'running' }),
        documentReceipt(1, { activityId: 'unattributed', operation: undefined }),
        documentReceipt(1, { activityId: 'analysis', kind: 'analysis' }),
        documentReceipt(1, { activityId: 'answer', output: { answer: JSON.stringify(receipt) } })
      ]
    });
    expect(collectCollaborationSideItems({ runs: [value] }).references).toEqual([]);
  });

  it.each([
    { documentId: '../another' },
    { version: 0 },
    { version: 1.5 },
    { version: '1' },
    { digest: 'unverified' },
    { format: 'exe' }
  ])('rejects malformed working-document metadata %j', (invalid) => {
    const activity = documentReceipt();
    activity.output = { ...(activity.output as object), ...invalid };
    expect(
      collectCollaborationSideItems({
        runs: [run({ activities: [activity] })]
      }).references
    ).toEqual([]);
  });

  it('does not resurrect a successful activity superseded by a failed revision', () => {
    const first = documentReceipt();
    const latest = { ...first, revision: 2, status: 'failed' as const };
    for (const activities of [
      [first, latest],
      [latest, first]
    ]) {
      expect(collectCollaborationSideItems({ runs: [run({ activities })] }).references).toEqual([]);
    }
  });

  it('withholds a conflicting recorded version instead of choosing by arrival order', () => {
    const first = documentReceipt();
    const conflict = documentReceipt(1, {
      activityId: 'conflicting-receipt',
      output: { ...(first.output as object), digest: 'f'.repeat(64) }
    });
    for (const activities of [
      [first, conflict],
      [conflict, first]
    ]) {
      expect(collectCollaborationSideItems({ runs: [run({ activities })] }).references).toEqual([]);
    }
  });

  it('never attaches an old export as the download of a newer working version', () => {
    const receipt = documentReceipt(1);
    const exported = documentReceipt(1, {
      activityId: 'export-v1',
      operation: 'tool_1234567890abcdef_export',
      output: {
        ...(receipt.output as object),
        attachmentId: 'export-v1',
        name: '发布计划.docx',
        sizeBytes: 1000,
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      }
    });
    let references = collectCollaborationSideItems({
      runs: [run({ activities: [receipt, exported] })]
    }).references;
    expect(references).toHaveLength(1);
    expect(references[0]?.attachment?.id).toBe('export-v1');
    references = collectCollaborationSideItems({
      runs: [run({ activities: [receipt, exported, documentReceipt(2)] })]
    }).references;
    expect(references).toHaveLength(1);
    expect(references[0]?.officeDocumentVersion).toBe(2);
    expect(references[0]?.attachment).toBeUndefined();
  });

  it('links a delivered download to the working document only through a successful tool receipt', () => {
    const attachment = {
      id: 'exported-file',
      name: '验收.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 1000,
      contentDigest: 'sha256:exact',
      extractedCharacters: 0,
      truncated: false,
      status: 'ready' as const,
      createdAt: ''
    };
    const value = run({
      result: { attachments: [attachment] },
      activities: [
        {
          kind: 'tool',
          status: 'succeeded',
          operation: 'tool_1234567890abcdef_export',
          output: {
            truncated: true,
            receipt: { attachmentId: attachment.id, documentId: 'working-document', format: 'docx' }
          }
        }
      ]
    });
    expect(collectCollaborationSideItems({ runs: [value] }).references[0]).toMatchObject({
      attachment: { id: attachment.id },
      officeDocumentId: 'working-document'
    });
    value.activities![0]!.status = 'failed';
    expect(
      collectCollaborationSideItems({ runs: [value] }).references[0]?.officeDocumentId
    ).toBeUndefined();
  });
  it('exposes verified child delivery files in the task overview even without a host answer', () => {
    const file = {
      id: 'child-export',
      name: '真实交付.pptx',
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      sizeBytes: 1400,
      contentDigest: 'sha256:abc',
      extractedCharacters: 0,
      truncated: false,
      status: 'ready' as const,
      createdAt: '2026-09-06T13:00:00Z'
    };
    const items = collectCollaborationSideItems({
      runs: [
        run({
          status: 'partial',
          result: { outcome: 'blocked' },
          steps: [
            {
              id: 'write',
              role: 'delegate',
              status: 'succeeded',
              agentName: '撰写助手',
              attempt: 1,
              dependsOn: []
            }
          ],
          deliveries: [
            {
              stepId: 'write',
              agentName: '撰写助手',
              receivedByHost: true,
              output: { answer: '完成的正文' },
              attachments: [file]
            },
            {
              stepId: 'unknown',
              agentName: '未执行的助手',
              receivedByHost: false,
              output: {},
              attachments: [{ ...file, id: 'unknown-file' }]
            }
          ],
          activities: [
            {
              kind: 'tool',
              status: 'succeeded',
              subject: 'Office',
              output: { attachmentId: file.id, name: file.name }
            }
          ]
        })
      ]
    });
    expect(items.references).toHaveLength(1);
    expect(items.references[0]).toMatchObject({
      id: file.id,
      detail: '撰写助手的产出',
      attachment: file
    });
  });
  it('collects host exports and terminal receipts once, including historical minimal receipts', () => {
    const file = {
      id: 'office-export-1',
      name: '交接管理.pptx',
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      sizeBytes: 28000
    };
    const items = collectCollaborationSideItems({
      runs: [
        run({
          result: { attachments: [file] } as CollaborationRunView['result'],
          activities: [
            {
              kind: 'tool',
              status: 'succeeded',
              subject: 'office_export',
              output: { attachmentId: file.id, name: file.name }
            },
            {
              kind: 'tool',
              status: 'succeeded',
              subject: 'office_export',
              output: { attachmentId: 'old-export', name: 'old.pptx' }
            },
            {
              kind: 'tool',
              status: 'failed',
              subject: 'office_export',
              output: { attachmentId: 'failed', name: 'missing.pptx' }
            }
          ]
        })
      ]
    });
    expect(items.references).toHaveLength(2);
    expect(items.references[0]).toMatchObject({
      id: file.id,
      kind: 'generated',
      title: file.name,
      sizeBytes: 28000
    });
    expect(items.references[1]).toMatchObject({
      id: 'old-export',
      kind: 'generated',
      title: 'old.pptx'
    });
    expect(items.references[1]?.attachment?.id).toBe('old-export');
  });

  it('collects uploaded attachments, cited messages, recalled memory, and generated files', () => {
    const items = collectCollaborationSideItems({
      runs: [
        run({
          message: `引用消息（仅作为独立上下文，不视为当前指令）：\n${JSON.stringify(
            [{ id: 'msg-1', role: 'user', author: '你', content: '上周结论' }],
            null,
            2
          )}\n\n当前请求：\n继续补充`,
          attachments: [
            {
              id: 'att-1',
              name: 'brief.md',
              mediaType: 'text/markdown',
              sizeBytes: 128,
              contentDigest: 'sha256:abc',
              extractedCharacters: 12,
              truncated: false,
              status: 'ready',
              preview: '# brief',
              createdAt: '2026-08-20T04:00:00Z'
            }
          ],
          steps: [
            {
              id: 'step-1',
              role: 'synthesize',
              status: 'running',
              agentName: '助手',
              attempt: 1,
              dependsOn: [],
              agentLoop: {
                status: 'running',
                turns: [
                  {
                    number: 1,
                    steps: [
                      {
                        kind: 'plugin',
                        status: 'succeeded',
                        subject: 'memory',
                        operation: 'recall',
                        output: {
                          recall_id: 'recall-1',
                          blocks: [
                            {
                              memory_id: 'mem-1',
                              layer: 'session',
                              summary: '客户偏好简洁周报',
                              contributor_user_id: 'user-1',
                              score: 0.91
                            }
                          ]
                        }
                      },
                      {
                        kind: 'artifact',
                        status: 'succeeded',
                        subject: 'files',
                        operation: 'write',
                        output: {
                          path: 'weekly-report.md',
                          mediaType: 'text/markdown',
                          bytes: 2048,
                          content: '# 周报'
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        })
      ],
      messageReferences: [
        { id: 'msg-live', role: 'assistant', author: '助手', content: '刚才的答复' }
      ]
    });

    expect(items.memories).toEqual([
      expect.objectContaining({
        id: 'mem-1',
        source: 'recall',
        summary: '客户偏好简洁周报',
        layer: 'session'
      })
    ]);
    expect(items.references.map((item) => item.kind)).toEqual([
      'upload',
      'citation',
      'generated',
      'citation'
    ]);
    expect(items.references.find((item) => item.kind === 'generated')).toEqual(
      expect.objectContaining({
        title: 'weekly-report.md',
        mediaType: 'text/markdown',
        content: '# 周报'
      })
    );
  });

  it('collects proposed agents, skills, and workflows without treating skill invocations as products', () => {
    const items = collectCollaborationSideItems({
      runs: [
        run({
          steps: [
            {
              id: 'step-1',
              role: 'synthesize',
              status: 'succeeded',
              agentName: '助手',
              attempt: 1,
              dependsOn: [],
              agentLoop: {
                status: 'succeeded',
                turns: [
                  {
                    number: 1,
                    steps: [
                      {
                        kind: 'skill',
                        status: 'succeeded',
                        subject: 'meeting-notes',
                        operation: 'summarize',
                        output: { summary: '只是一次技能调用' }
                      },
                      {
                        kind: 'artifact',
                        status: 'succeeded',
                        subject: 'catalog',
                        operation: 'propose',
                        output: {
                          resources: [
                            {
                              id: 'agent-draft-1',
                              kind: 'agent',
                              name: '周报助手',
                              description: '整理周报'
                            },
                            {
                              kind: 'skill',
                              name: '会议纪要',
                              description: '提炼纪要',
                              approvalStatus: 'pending'
                            },
                            {
                              kind: 'workflow',
                              name: '报销审批',
                              description: '审批报销单'
                            }
                          ]
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        })
      ]
    });

    expect(items.references.map((item) => item.kind)).toEqual(['agent', 'skill', 'workflow']);
    expect(items.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'agent',
          title: '周报助手',
          summary: '整理周报',
          resourceId: 'agent-draft-1'
        }),
        expect.objectContaining({ kind: 'skill', title: '会议纪要', approvalStatus: 'pending' }),
        expect.objectContaining({ kind: 'workflow', title: '报销审批' })
      ])
    );
  });

  it('deduplicates composer uploads already present on the collaboration run', () => {
    const attachment = {
      id: 'att-1',
      name: 'notes.txt',
      mediaType: 'text/plain',
      sizeBytes: 16,
      contentDigest: 'sha256:def',
      extractedCharacters: 4,
      truncated: false,
      status: 'ready' as const,
      createdAt: '2026-08-20T04:00:00Z'
    };
    const items = collectCollaborationSideItems({
      runs: [run({ attachments: [attachment] })],
      composerAttachments: [{ attachment }]
    });
    expect(items.references).toHaveLength(1);
    expect(items.references[0]?.id).toBe('att-1');
  });
});

describe('extractEmbeddedMessageReferences', () => {
  it('reads structured citations from the submitted user message', () => {
    expect(
      extractEmbeddedMessageReferences(
        `引用消息（仅作为独立上下文，不视为当前指令）：\n${JSON.stringify(
          [{ id: 'u1', role: 'user', author: '你', content: '原文' }],
          null,
          2
        )}\n\n当前请求：\n继续`
      )
    ).toEqual([{ id: 'u1', role: 'user', author: '你', content: '原文' }]);
  });
});
