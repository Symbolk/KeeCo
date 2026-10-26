/**
 * Pending approvals described in the user's terms.
 *
 * What is asserted: an approval names the action and the real target, lists
 * the concrete changes instead of raw parameters, explains the reason in the
 * terms of the mode that asked, and only actionable pending calls qualify.
 */

import { describe, expect, it } from 'vitest';
import { describeApproval, pendingApprovals } from './approvalPresentation';
import type { SessionItemView } from '../session/types';

const item = (itemId: string, payload: unknown, kind: SessionItemView['kind'] = 'call') =>
  ({
    itemId,
    sessionId: 's1',
    kind,
    parentItemId: null,
    revision: 1,
    throughCursor: 'cur-1',
    audience: 'members',
    payload
  }) as SessionItemView;

const digest = 'a'.repeat(64);

const officeEdit = (commands: unknown[], mode = 'on_demand') =>
  item('call:edit', {
    tool: 'session.office',
    status: 'intended',
    runId: 'run-1',
    callId: 'edit',
    approval: { status: 'pending', requestDigest: digest, mode },
    receipt: {
      parameters: { operation: 'transact', arguments: { documentId: 'doc-1', commands } }
    }
  });

const uploaded = item('call:upload', {
  tool: 'session.office',
  status: 'succeeded',
  receipt: { output: { documentId: 'doc-1', sourceName: '季度报告.docx' } }
});

describe('describeApproval', () => {
  it('keeps a native file write fully reviewable and explains create versus replacement', () => {
    const content = 'first line\nsecond line\n'.repeat(100);
    const request = (expectedVersion: number) =>
      describeApproval(
        item('write', {
          tool: 'project.files.write',
          status: 'intended',
          runId: 'run',
          callId: 'write',
          approval: { status: 'pending', requestDigest: digest },
          receipt: { parameters: { path: 'notes.md', content, expectedVersion } }
        }),
        []
      );
    expect(request(0)).toMatchObject({
      fileContent: content,
      target: 'notes.md',
      changes: ['新建文件', '文件版本发生变化时，本次写入将被拒绝。']
    });
    expect(request(3)?.changes).toContain('替换文件内容');
    expect(request(3)?.changes.join(' ')).not.toContain('expectedVersion');
  });
  it('attributes an external file approval to its registered executor, not a payload label', () => {
    const request = describeApproval(
      item('external', {
        tool: 'external.codex.file.edit',
        status: 'intended',
        runId: 'run',
        callId: 'edit',
        approval: { status: 'pending', requestDigest: digest },
        receipt: {
          parameters: { provider: 'workbuddy', path: 'code.ts', before: 'old', after: 'new' }
        }
      }),
      []
    );
    expect(request?.action).toBe('Codex · 修改文件');
  });
  it('shows exact external file contents without flattening or truncating code', () => {
    const after = 'export const answer = 2;\n'.repeat(100);
    const approval = describeApproval(
      item('external-file', {
        tool: 'external.workbuddy.file.edit',
        status: 'intended',
        runId: 'run',
        callId: 'tool:file-call',
        approval: { callId: 'file-call', status: 'pending', requestDigest: digest },
        detail: JSON.stringify({
          parameters: JSON.stringify({
            provider: 'workbuddy',
            path: 'code.ts',
            before: 'old\n',
            after
          })
        })
      }),
      []
    );
    expect(approval).toMatchObject({
      action: 'WorkBuddy · 修改文件',
      target: 'code.ts',
      callId: 'file-call',
      fileChange: { before: 'old\n', after },
      changes: [],
      more: 0
    });
  });
  it('uses the approval request identity while retaining the tool ledger identity', () => {
    const native = item('native-call:run:tool:runtime-call', {
      tool: 'files.write',
      runId: 'run',
      callId: 'tool:runtime-call',
      status: 'intended',
      approval: {
        callId: 'runtime-call',
        status: 'pending',
        requestDigest: digest,
        mode: 'always_ask'
      },
      detail: JSON.stringify({ parameters: JSON.stringify({ path: 'notes.md' }) })
    });
    expect(describeApproval(native, [])).toMatchObject({
      callId: 'runtime-call',
      requestDigest: digest
    });
    expect((native.payload as Record<string, unknown>).callId).toBe('tool:runtime-call');
  });
  it('describes saving a new research report without exposing internal parameters', () => {
    const request = describeApproval(
      item('report', {
        tool: 'report.html',
        runId: 'run-1',
        callId: 'report',
        status: 'intended',
        approval: { status: 'pending', requestDigest: digest },
        receipt: {
          parameters: {
            title: '研发进展',
            date: '2026-10-12',
            scope: '两个发布页',
            summary: '有来源的总结',
            name: 'report.html',
            round: 2
          }
        }
      }),
      []
    );
    expect(request).toMatchObject({
      action: '保存研究报告',
      target: '研发进展',
      changes: ['报告日期：2026-10-12', '研究范围：两个发布页', '摘要：有来源的总结']
    });
    expect(request?.reason).toContain('新的 HTML 报告');
  });
  it('shows the exact schedule, scope and unattended permission being approved', () => {
    const request = describeApproval(
      item('schedule', {
        tool: 'automation.create',
        status: 'intended',
        runId: 'run-1',
        callId: 'schedule',
        approval: { status: 'pending', requestDigest: digest },
        receipt: {
          parameters: {
            task: {
              name: 'Agent 周报',
              prompt: '过去七天，无更新不填旧内容',
              schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timezone: 'Asia/Shanghai' },
              unattendedResearch: true,
              researchConsent: {
                sources: [{ url: 'https://example.org/paper', scope: 'page' }],
                htmlReports: true
              }
            }
          }
        }
      }),
      []
    );
    expect(request?.action).toBe('创建定时任务');
    expect(request?.changes.join('\n')).toContain('每周一 09:00 · Asia/Shanghai');
    expect(request?.changes.join('\n')).toContain('https://example.org/paper（仅此页面）');
    expect(request?.changes.join('\n')).toContain('范围变化须重新确认');
    expect(request?.more).toBe(0);
  });
  it('describes an Office edit by file, concrete change and the on-demand reason', () => {
    const edit = officeEdit([{ type: 'replaceAllText', find: '旧标题', replacement: '新标题' }]);
    const request = describeApproval(edit, [uploaded, edit]);
    expect(request).toMatchObject({
      runId: 'run-1',
      callId: 'edit',
      requestDigest: digest,
      action: '编辑文档',
      target: '季度报告.docx',
      mode: 'on_demand',
      changes: ['替换文字：“旧标题” → “新标题”'],
      more: 0
    });
    expect(request?.reason).toContain('将对「季度报告.docx」执行所列操作');
    expect(request?.reason).toContain('仅授权本次调用');
    expect(JSON.stringify(request)).not.toContain('doc-1');
  });

  it('caps the change list and counts the rest', () => {
    const commands = Array.from({ length: 6 }, (_, index) => ({
      type: 'insertParagraph',
      text: `第 ${index + 1} 段`
    }));
    const request = describeApproval(officeEdit(commands), [uploaded]);
    expect(request?.changes).toEqual([
      '插入段落：第 1 段',
      '插入段落：第 2 段',
      '插入段落：第 3 段',
      '插入段落：第 4 段'
    ]);
    expect(request?.more).toBe(2);
  });

  it('explains an internet call in terms of the always-ask choice', () => {
    const fetch = item('call:web', {
      tool: 'web.fetch',
      status: 'intended',
      runId: 'run-1',
      callId: 'web',
      approval: { status: 'pending', requestDigest: digest, mode: 'always_ask' },
      receipt: { parameters: { url: 'https://example.com/guide' } }
    });
    const request = describeApproval(fetch, [fetch]);
    expect(request?.action).toBe('阅读网页');
    expect(request?.changes).toEqual(['网址：https://example.com/guide']);
    expect(request?.reason).toContain('访问所列网址');
    expect(request?.reason).toContain('「请求批准」');
  });

  it('keeps a reason when an older approval did not record its mode', () => {
    const edit = item('call:old', {
      tool: 'exec_command',
      status: 'intended',
      runId: 'run-1',
      callId: 'old',
      approval: { status: 'pending', requestDigest: digest },
      receipt: { parameters: { command: 'ls -la' } }
    });
    const request = describeApproval(edit, [edit]);
    expect(request?.mode).toBeUndefined();
    expect(request?.target).toBe('ls -la');
    expect(request?.changes).toEqual([]);
    expect(request?.reason).toBe('将执行所列命令。仅授权本次调用，不会开启持续授权。');
  });
});

describe('pendingApprovals', () => {
  it('keeps only actionable pending calls', () => {
    const pending = officeEdit([]);
    const decided = item('call:done', {
      tool: 'web.fetch',
      status: 'intended',
      runId: 'run-1',
      callId: 'done',
      approval: { status: 'approved', requestDigest: digest }
    });
    const settled = item('call:settled', {
      tool: 'web.fetch',
      status: 'succeeded',
      runId: 'run-1',
      callId: 'settled',
      approval: { status: 'pending', requestDigest: digest }
    });
    const unidentified = item('call:bare', {
      tool: 'web.fetch',
      status: 'intended',
      approval: { status: 'pending', requestDigest: digest }
    });
    const question = item('q:1', { question: '?' }, 'question');
    expect(
      pendingApprovals([pending, decided, settled, unidentified, question]).map((r) => r.itemId)
    ).toEqual(['call:edit']);
  });
});
