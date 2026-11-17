/**
 * 统一 Session — RunTree approval affordance (US10; D1 drill gap).
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 * What is asserted: a pending approval is a state on the call row (等待确认)
 * and never a control here — the decision lives in the card above the
 * composer; a decided approval renders its state, a policy waiver renders
 * nothing; a plain call renders none of this.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as OfficePreview from '@keeco/plugins/builtin/office/client/OfficePreview';
import RunTree, { CallActivity } from './RunTree';
import type { SessionItemView } from './types';
import toolRowCss from '@keeco/components/advanced/conversation/dsh/ToolRow.module.css';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows the recorded project-relative path and actual lines in a conversation row', () => {
  render(
    <RunTree
      executionRelation
      item={callItem({
        tool: 'project.files.read',
        status: 'succeeded',
        activity: {
          version: 1,
          action: 'fileRead',
          identity: 'project.files.read',
          source: 'call',
          target: 'test/acceptance.js'
        },
        receipt: {
          parameters: { path: 'test/acceptance.js', lines: { start: 188, count: 50 } },
          output: { isError: false, value: { lineRange: { start: 188, end: 190 } } }
        }
      })}
    />
  );
  expect(screen.getByText('test/acceptance.js:188–190')).toBeTruthy();
});
it.each([
  {
    value: {
      status: 'failed',
      observation: { path: '/contacts' },
      checks: [{ header: 'Contact', matched: false }]
    },
    status: '未满足预期',
    summary: '未找到表头“Contact”',
    tone: toolRowCss.errorSummary
  },
  {
    value: { status: 'needs_input', reason: 'resource_busy' },
    status: '需要输入或核实',
    summary: '标签页正在被控制。交还后先核对原页，再继续试跑。',
    tone: toolRowCss.stoppedSummary
  }
])(
  'shows $status on the collapsed trial row after transport success',
  ({ value, status, summary, tone }) => {
    render(
      <RunTree
        executionRelation
        item={callItem({
          tool: 'klein.trial',
          status: 'succeeded',
          toolDisplay: { provider: 'Klein', operation: '试跑网页产物' },
          detail: JSON.stringify({ output: JSON.stringify({ isError: false, value, content: [] }) })
        })}
      />
    );
    const row = screen.getByRole('button', { name: new RegExp(status) });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(row.textContent).toContain(summary);
    expect(row.textContent).not.toContain('已完成');
    expect(screen.getByText(status).closest('.' + tone)).toBeTruthy();
    expect(screen.getByText(summary).closest('.' + tone)).toBeTruthy();
  }
);
it('leads with the action and keeps the internal provider in expanded details', () => {
  render(
    <RunTree
      executionRelation
      item={callItem({
        tool: 'project.files.list',
        status: 'succeeded',
        toolDisplay: { provider: '项目文件与执行环境', operation: '浏览项目文件' }
      })}
    />
  );
  expect(screen.queryByText('项目文件与执行环境')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /浏览项目文件/ }));
  expect(screen.getByLabelText('工具来源').textContent).toContain('项目文件与执行环境');
  expect(screen.getByLabelText('调用工具').textContent).toContain('project.files.list');
});
it('presents the actual discovery operation without relabeling a completed call as preparation', () => {
  render(
    <RunTree
      executionRelation
      item={callItem({
        tool: 'agent.capabilities',
        status: 'succeeded',
        toolDisplay: { provider: '会话与任务协作', operation: '发现可用工具' }
      })}
    />
  );
  expect(screen.queryByText('会话与任务协作')).toBeNull();
  expect(screen.queryByText('准备执行')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /发现可用工具/ }));
  expect(screen.getByLabelText('调用工具').textContent).toContain('agent.capabilities');
});
it.each([
  [
    'application_call_declaration_required',
    '内部执行授权校验未通过，此操作尚未执行。请复制问题信息供排查。'
  ],
  ['project_session_required', '当前会话未关联项目，无法访问项目文件。请先关联已有项目。']
])('explains %s on the collapsed failed action', (reason, message) => {
  render(
    <RunTree
      executionRelation
      item={callItem({
        tool: 'project.files.list',
        status: 'failed',
        detail: JSON.stringify({ reason })
      })}
    />
  );
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByText('工具调用未完成，请检查操作后重试。')).toBeNull();
});

it('shows the pinned skill snapshot with an honest activation stage', () => {
  render(
    <RunTree
      item={callItem({
        title: '载入技能 文档核验',
        status: 'succeeded',
        activity: {
          version: 1,
          action: 'skillLoad',
          identity: '载入技能 文档核验',
          source: 'skill',
          name: '文档核验',
          skillSnapshot: {
            skillId: 'skill',
            revisionId: 'pinned-revision',
            digest: 'a'.repeat(64),
            characters: 18,
            placement: 'reference',
            stage: 'registered'
          }
        },
        detail: JSON.stringify({ adoption: 'prompt_context', name: '文档核验' })
      })}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '已加载技能：文档核验' }));
  expect(screen.getByLabelText('技能生效快照')).toBeTruthy();
  expect(screen.getByText('pinned-revision')).toBeTruthy();
  expect(screen.getByText('已载入运行上下文')).toBeTruthy();
  expect(screen.getByText('参考资料（不授予权限）')).toBeTruthy();
  expect(screen.queryByText('已进入模型输入')).toBeNull();
});

const callItem = (payload: unknown): SessionItemView => ({
  itemId: 'call:c1',
  sessionId: 's1',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cur-1',
  audience: 'members',
  payload
});

const pendingPayload = {
  tool: 'session.question',
  status: 'intended',
  runId: 'run-1',
  callId: 'call:c1',
  approval: { status: 'pending', requestDigest: 'a'.repeat(64) }
};

it('shows the actual file tool and failure before expansion, with its callable name in details', () => {
  render(
    <RunTree
      item={callItem({
        tool: 'project.files.read',
        status: 'failed',
        detail: JSON.stringify({
          parameters: JSON.stringify({ path: 'README.md' }),
          output: JSON.stringify({
            isError: true,
            error: { message: '本地文件不存在。' },
            content: []
          })
        })
      })}
    />
  );
  const row = screen.getByRole('button', { name: '读取项目文件 · README.md · 执行失败' });
  expect(screen.getByText('本地文件不存在。')).toBeTruthy();
  fireEvent.click(row);
  expect(screen.getByLabelText('调用工具').textContent).toContain('project.files.read');
  expect(screen.getByRole('region', { name: '执行输出' }).textContent).not.toContain('isError');
});

describe('RunTree approval affordance', () => {
  it('shows the Office export failure inline and keeps the version with the expanded recovery message', () => {
    const published = '内容核验暂未完成，草稿已保存。可对同一文档重试导出；不要重新创建文档。';
    const explanation = '内容核验暂未完成，草稿已保存。请在同一文档上重试导出。';
    render(
      <RunTree
        executionRelation
        item={callItem({
          tool: 'office.export',
          status: 'failed',
          receipt: { parameters: { arguments: { baseVersion: 20 } }, error: published }
        })}
      />
    );
    const row = screen.getByRole('button', { name: /^导出文档/ });
    expect(row.textContent).toContain(explanation);
    expect(screen.queryByText('基于版本')).toBeNull();
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(row.textContent).toContain('执行失败');
    expect(screen.getAllByText(explanation)).toHaveLength(1);
    expect(screen.getByText('基于版本').nextElementSibling?.textContent).toBe('20');
  });
  it('opens a native Office result with the document identity from its actual receipt', () => {
    const openOfficePreview = vi.fn();
    const existing = OfficePreview.useOfficePreview;
    vi.spyOn(OfficePreview, 'useOfficePreview').mockImplementation(() => ({
      ...existing(),
      officeWorkspaceAvailable: true,
      openOfficePreview
    }));
    const documentId = '01a151f6-5bb2-71f7-b355-2b64da0f55ed';
    render(
      <RunTree
        item={callItem({
          tool: 'office.create',
          status: 'succeeded',
          receipt: {
            output: {
              isError: false,
              content: [],
              value: {
                documentId,
                sourceName: '验收矩阵.docx',
                version: 1
              }
            }
          }
        })}
      />
    );
    fireEvent.click(screen.getByRole('link', { name: '验收矩阵.docx' }));
    expect(openOfficePreview).toHaveBeenCalledExactlyOnceWith({
      documentId,
      name: '验收矩阵.docx'
    });
    expect(screen.queryByText(documentId)).toBeNull();
  });
  it('keeps enterprise marks on actual tools without duplicating them on the generic model step', () => {
    const { rerender } = render(
      <RunTree
        item={callItem({ tool: 'model.generate', status: 'failed', enterpriseProvided: true })}
      />
    );
    expect(screen.queryByRole('img', { name: '企业资源' })).toBeNull();
    rerender(
      <RunTree
        item={callItem({ tool: 'web.search', status: 'succeeded', enterpriseProvided: true })}
      />
    );
    expect(screen.getByRole('img', { name: '企业资源' })).toBeTruthy();
  });
  it('opens only a report confirmed by a succeeded report tool receipt', () => {
    const id = '01a12aeb-24bb-714e-bd14-44d8b520e74a';
    const item = callItem({
      tool: 'report.html',
      status: 'succeeded',
      receipt: { output: { saved: true, artifactId: id, title: '行业报告' } }
    });
    const { rerender } = render(<RunTree item={item} />);
    expect(screen.getByRole('link', { name: '行业报告' }).getAttribute('href')).toBe(
      `/api/v1/reports/${id}/preview`
    );
    expect(screen.getByRole('link', { name: '下载 HTML' }).getAttribute('href')).toBe(
      `/api/v1/reports/${id}/download`
    );
    rerender(<RunTree item={callItem({ ...(item.payload as object), status: 'failed' })} />);
    expect(screen.queryByRole('link', { name: '行业报告' })).toBeNull();
  });
  it('names the exact Office approval target using a successful receipt from the same session', () => {
    const item = callItem({
      ...pendingPayload,
      tool: 'plugin.keeco-office',
      receipt: {
        parameters: {
          operation: 'transact',
          arguments: { documentId: 'target-private', commands: [] }
        }
      }
    });
    const receipt = (documentId: string, sourceName: string) =>
      callItem({
        tool: 'session.office',
        status: 'succeeded',
        receipt: { output: { documentId, sourceName } }
      });
    const actual = receipt('target-private', '实际演示.pptx');
    const misleading = [
      receipt('another-private', '其他表格.xlsx'),
      { ...receipt('target-private', '其他会话.docx'), sessionId: 'other-session' },
      callItem({
        tool: 'session.office',
        status: 'failed',
        receipt: {
          output: { documentId: 'target-private', sourceName: '失败文件.docx' }
        }
      }),
      callItem({
        tool: 'model.generate',
        status: 'succeeded',
        receipt: {
          output: { documentId: 'target-private', sourceName: '模型声称的文件.docx' }
        }
      })
    ];
    const before = JSON.stringify(item);
    const { rerender } = render(<RunTree item={item} descendants={[actual, ...misleading]} />);
    expect(
      screen.getByRole('button', { name: '编辑文档 · 实际演示.pptx · 等待确认' })
    ).toBeTruthy();
    expect(screen.queryByText(/target-private|another-private/)).toBeNull();
    expect(JSON.stringify(item)).toBe(before);
    rerender(<RunTree item={item} descendants={misleading} />);
    expect(screen.getByRole('button', { name: '编辑文档 · 等待确认' })).toBeTruthy();
    expect(screen.queryByText(/其他表格|其他会话|失败文件|模型声称/)).toBeNull();
  });
  it('shows confirmed skill context without inventing a tool execution or result', () => {
    render(
      <RunTree
        item={callItem({
          lastEventType: 'skill.applied',
          status: 'succeeded',
          detail: JSON.stringify({
            adoption: 'prompt_context',
            skillId: 'private-skill',
            revisionId: 'private-revision'
          }),
          activity: {
            version: 1,
            action: 'skillLoad',
            identity: 'private-skill',
            source: 'skill',
            name: '代码审查',
            description: '检查实际源码'
          }
        })}
      />
    );
    expect(screen.getByText('已加载技能：代码审查')).toBeTruthy();
    expect(screen.queryByText('相关流程：检查实际源码')).toBeNull();
    expect(screen.queryByText('技能说明')).toBeNull();
    const toggle = screen.getByRole('button', { name: '已加载技能：代码审查' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('相关流程：检查实际源码')).toBeTruthy();
    fireEvent.keyDown(toggle, { key: 'Enter' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('结果')).toBeNull();
    expect(screen.queryByText(/private-skill|private-revision|已完成/)).toBeNull();
  });
  it('shows a skill read as plain attribution without its instruction body', () => {
    const item = callItem({
      tool: 'skill.read',
      status: 'succeeded',
      receipt: {
        skillName: '代码审查',
        parameters: { path: 'references/review.md' },
        output: { text: '私有技能正文' }
      }
    });
    const before = JSON.stringify(item);
    render(<RunTree item={item} />);
    expect(screen.getByText('已读取技能：代码审查；文件：references/review.md')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('私有技能正文')).toBeNull();
    expect(JSON.stringify(item)).toBe(before);
  });
  it('does not show execution binding or graph sealing as tool calls', () => {
    const { rerender } = render(
      <RunTree
        item={callItem({
          lastEventType: 'plugin.applied',
          status: 'succeeded',
          title: '载入插件 private'
        })}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <RunTree
        item={callItem({
          lastEventType: 'graph.sealed',
          status: 'succeeded',
          title: '执行图已封存'
        })}
      />
    );
    expect(screen.queryByText(/准备工作流|执行图已封存/)).toBeNull();
  });
  it('previews actual A2UI content on request without exposing its protocol IDs or enabling controls', async () => {
    const jsonl = [
      {
        version: 'v0.9',
        createSurface: {
          surfaceId: 'private-surface',
          catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json'
        }
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'private-surface',
          components: [{ id: 'root', component: 'Text', text: '模型请求展示的实际文字' }]
        }
      }
    ]
      .map((message) => JSON.stringify(message))
      .join('\n');
    const { container } = render(
      <RunTree
        item={callItem({
          ...pendingPayload,
          tool: 'session.surface.publish',
          receipt: {
            parameters: { components: [{ component: 'a2ui', jsonl }], toolCallId: 'private-call' }
          }
        })}
      />
    );
    expect(screen.queryByRole('region', { name: '界面内容预览' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /展示交互内容 · 等待确认/ }));
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(
      screen.getByRole('region', { name: '界面内容预览' }).querySelector('[inert]')
    ).toBeTruthy();
    function renderedText(root: ParentNode): string {
      return (
        (root.textContent ?? '') +
        Array.from(root.querySelectorAll('*'))
          .map((element) => (element.shadowRoot ? renderedText(element.shadowRoot) : ''))
          .join('')
      );
    }
    await waitFor(() => expect(renderedText(container)).toContain('模型请求展示的实际文字'));
    expect(container.textContent).not.toMatch(/private-surface|private-call|catalogId/);
    expect(screen.queryByRole('button', { name: '批准' })).toBeNull();
  });
  it('does not offer approval for a canceled call with an older pending approval fact', () => {
    render(<RunTree item={callItem({ ...pendingPayload, status: 'canceled' })} />);
    fireEvent.click(screen.getByRole('button', { name: /已取消/ }));
    expect(screen.queryByRole('button', { name: '批准' })).toBeNull();
    expect(screen.queryByRole('button', { name: '拒绝' })).toBeNull();
  });
  it('keeps model wire schemas out of the business input view and does not invent a null result', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'model.generate',
          status: 'failed',
          receipt: {
            parameters: JSON.stringify({ round: 0, tools: [{ description: 'internal schema' }] }),
            output: 'null',
            error: 'HTTP 400'
          }
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /生成回复/ }));
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(screen.getByRole('region', { name: '输入' }).textContent).toContain('生成轮次');
    expect(screen.getByRole('region', { name: '输入' }).textContent).not.toContain(
      'internal schema'
    );
    expect(screen.queryByRole('region', { name: '结果' })).toBeNull();
    expect(screen.getByRole('region', { name: '错误' }).textContent).toContain('HTTP 400');
  });

  it('marks a nested pending approval as waiting without offering a decision in the tree', () => {
    const parent = callItem({ tool: 'parent', status: 'running' });
    const child = {
      ...callItem(pendingPayload),
      itemId: 'nested-call',
      parentItemId: parent.itemId
    };
    render(<CallActivity items={[parent]} descendants={[parent, child]} />);
    expect(screen.getByRole('region', { name: '执行过程' }).textContent).toContain('等待确认');
    expect(screen.queryByRole('button', { name: '批准' })).toBeNull();
  });

  it('expands tool records independently while a pending call stays marked', () => {
    const first = {
      ...callItem({
        tool: 'first',
        title: '检查数据',
        status: 'succeeded',
        receipt: { output: 'first result' }
      }),
      itemId: 'first'
    };
    const second = {
      ...callItem({
        tool: 'second',
        title: '整理结果',
        status: 'succeeded',
        receipt: { output: 'second result' }
      }),
      itemId: 'second'
    };
    const pending = { ...callItem(pendingPayload), itemId: 'pending' };
    render(
      <CallActivity items={[first, second, pending]} descendants={[first, second, pending]} />
    );
    fireEvent.click(screen.getByRole('button', { name: '检查数据 · 已完成' }));
    expect(screen.getByRole('region', { name: '结果' }).textContent).toContain('first result');
    fireEvent.click(screen.getByRole('button', { name: '整理结果 · 已完成' }));
    expect(screen.getAllByRole('region', { name: '结果' })).toHaveLength(2);
    expect(
      screen.getAllByRole('region', { name: '结果' }).map((region) => region.textContent)
    ).toEqual(expect.arrayContaining(['first result', 'second result']));
    expect(screen.getByRole('button', { name: /询问用户 · 等待确认/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '整理结果 · 已完成' }));
    expect(screen.getAllByRole('region', { name: '结果' })).toHaveLength(1);
  });

  it('supports keyboard disclosure and displays failure summaries before expansion', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'custom.failed',
          status: 'failed',
          receipt: { error: 'Permission denied\nDetail' }
        })}
      />
    );
    const row = screen.getByRole('button', { name: '使用工具 · custom.failed · 执行失败' });
    expect(row.getAttribute('title')).toContain('Permission denied');
    expect(screen.queryByRole('region', { name: '错误' })).toBeNull();
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(screen.getByRole('region', { name: '错误' }).textContent).toContain('Detail');
    fireEvent.keyDown(row, { key: ' ' });
    expect(screen.queryByRole('region', { name: '错误' })).toBeNull();
  });

  it('shows the complete retained result after expanding the summary', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'many.lines',
          status: 'succeeded',
          receipt: { output: 'one\ntwo\nthree\nfour\nfive' }
        })}
      />
    );
    expect(screen.queryByRole('region', { name: '结果' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '使用工具 · many.lines · 已完成' }));
    expect(screen.getByRole('region', { name: '结果' }).textContent).toContain(
      'one\ntwo\nthree\nfour\nfive'
    );
  });

  it('keeps model replies in the message stream while retaining their inspection data', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'model.generate',
          status: 'succeeded',
          receipt: { output: 'Answer already appears as a message', truncated: true }
        })}
      />
    );
    expect(screen.queryByText('Answer already appears as a message')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '生成回复 · 已完成' }));
    expect(screen.getByRole('region', { name: '结果' }).textContent).toContain(
      'Answer already appears as a message'
    );
    expect(screen.getByText(/已保存记录可能不完整/)).toBeTruthy();
  });

  it('shows the operation and business result while keeping the full receipt separate', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'plugin.native-private-installation-id',
          status: 'succeeded',
          approval: { status: 'approved' },
          detail: JSON.stringify({
            plugin: { installationId: 'private-installation-id' },
            parameters: { operation: 'text.normalize', arguments: { text: '  hello   session  ' } },
            output: { text: 'hello session' },
            attempts: 1
          })
        })}
      />
    );
    expect(screen.queryByText(/private-installation-id/)).toBeNull();
    expect(screen.getByRole('button', { name: /已完成/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /规范化文本/ }));
    expect(screen.getByRole('region', { name: '输入' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(screen.getByRole('region', { name: '输入' }).textContent).toContain('hello   session');
    expect(screen.getByRole('region', { name: '结果' }).textContent).toContain('hello session');
    expect(screen.queryByRole('button', { name: '查看调用记录' })).toBeNull();
    expect(screen.queryByText(/private-installation-id/)).toBeNull();
  });

  it('shows Office file facts without IDs or hashes when the operation is expanded', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'plugin.keeco-office',
          status: 'succeeded',
          receipt: {
            parameters: {
              operation: 'create',
              arguments: { title: '周报', documentId: 'office-private-id' }
            },
            output: {
              sourceName: '周报.docx',
              format: 'docx',
              version: 1,
              documentId: 'office-private-id',
              digest: 'sha256:private-hash',
              metadata: { blocks: [{ blockId: 'internal-block', text: '文档中实际保存的正文' }] }
            }
          }
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '创建文档 · 周报.docx · 已完成' }));
    expect(screen.getByRole('region', { name: '文档信息' }).textContent).toContain('周报.docx');
    expect(screen.getByRole('region', { name: '文档内容' }).textContent).toContain(
      '文档中实际保存的正文'
    );
    expect(
      screen.queryByText(/plugin\.keeco-office|office-private-id|sha256:|private-hash/)
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(screen.queryByText(/office-private-id|sha256:/)).toBeNull();
    const input = screen.getByRole('region', { name: '输入' });
    expect(input.textContent).toContain('文档名称');
    expect(input.textContent).toContain('周报');
    expect(screen.queryByRole('button', { name: '查看调用记录' })).toBeNull();
    expect(screen.queryByText(/office-private-id|internal-block/)).toBeNull();
  });

  it('does not offer empty details for calls whose only arguments are storage identities', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'plugin.keeco-office',
          status: 'succeeded',
          receipt: {
            parameters: { operation: 'inspect', arguments: { documentId: 'private-document' } },
            output: { documentId: 'private-document', digest: 'private-digest' }
          }
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '查看文档 · 已完成' }));
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(screen.queryByText(/private-document|private-digest/)).toBeNull();
  });

  it('keeps a pending call folded and explains that confirmation is required', () => {
    render(
      <RunTree
        item={callItem({
          ...pendingPayload,
          tool: 'plugin.native-installation',
          receipt: {
            parameters: { operation: 'text.normalize', arguments: { text: 'Review this input' } },
            output: null
          }
        })}
      />
    );
    expect(screen.queryByRole('region', { name: '输入' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /等待确认/ }));
    expect(screen.getByText('等待确认后继续执行')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /调用详情/ })).toBeNull();
    expect(screen.getByRole('region', { name: '输入' }).textContent).toContain('Review this input');
    expect(screen.queryByText('已完成')).toBeNull();
  });

  it('preserves a false result and gives the settled status precedence over an old start event', () => {
    render(
      <RunTree
        item={callItem({
          tool: 'custom.check',
          status: 'succeeded',
          lastEventType: 'call.started',
          receipt: { output: false }
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /使用工具/ }));
    expect(screen.getByRole('region', { name: '结果' }).textContent).toContain('false');
    expect(screen.getByRole('button', { name: /已完成/ })).toBeTruthy();
  });

  it('never renders decision controls in the tree, pending or decided', () => {
    const { rerender } = render(<RunTree item={callItem(pendingPayload)} />);
    expect(screen.queryByText('批准')).toBeNull();
    rerender(
      <RunTree
        item={callItem({
          ...pendingPayload,
          approval: { status: 'approved', requestDigest: 'a'.repeat(64), decidedBy: 'user-1' }
        })}
      />
    );
    expect(screen.queryByText('批准')).toBeNull();
    expect(screen.getByLabelText('授权结果').textContent).toContain('已允许');
  });

  it('shows no approval badge when a policy waived the approval', () => {
    render(
      <RunTree
        item={callItem({
          ...pendingPayload,
          status: 'succeeded',
          approval: {
            status: 'approved',
            requestDigest: 'a'.repeat(64),
            decidedBy: 'policy:session-owned'
          }
        })}
      />
    );
    expect(screen.queryByLabelText('授权结果')).toBeNull();
    expect(screen.getByRole('button', { name: '询问用户 · 已完成' })).toBeTruthy();
  });

  it('renders a rejected approval as a state, not a control', () => {
    render(
      <RunTree
        item={callItem({
          ...pendingPayload,
          approval: { status: 'rejected', requestDigest: 'a'.repeat(64) }
        })}
      />
    );
    expect(screen.queryByText('批准')).toBeNull();
    expect(screen.getByText('已拒绝')).toBeTruthy();
  });
});

describe('RunTree baselines', () => {
  const delegation = (id: string, waitFor: string[] = []): SessionItemView => ({
    ...callItem({
      delegationId: id,
      title: `子任务 ${id}`,
      status: 'running',
      sourceInputSeq: 1,
      detail: JSON.stringify({ kind: 'task', waitFor })
    }),
    itemId: `delegation:${id}`
  });
  const step = (id: string, parent: string): SessionItemView => ({
    ...callItem({ tool: 'web.search', status: 'succeeded', runId: `child-${parent}` }),
    itemId: `call:${id}`,
    parentItemId: `delegation:${parent}`
  });
  it('continues a single sub-task’s steps on the same baseline', () => {
    const items = [delegation('a'), step('s1', 'a')];
    render(<CallActivity items={[items[0]!]} descendants={items} />);
    const steps = screen.getByLabelText('子任务调用');
    expect(steps.hasAttribute('data-branch')).toBe(false);
  });
  it('branches only sub-tasks that run in parallel', () => {
    const items = [delegation('a'), delegation('b'), step('s1', 'a'), step('s2', 'b')];
    render(<CallActivity items={items.slice(0, 2)} descendants={items} />);
    const branches = screen.getAllByLabelText('子任务调用');
    expect(branches).toHaveLength(2);
    expect(branches.every((branch) => branch.hasAttribute('data-branch'))).toBe(true);
  });
  it('keeps dependent sub-tasks in sequence', () => {
    const items = [delegation('a'), delegation('b', ['a']), step('s1', 'a'), step('s2', 'b')];
    render(<CallActivity items={items.slice(0, 2)} descendants={items} />);
    expect(
      screen.getAllByLabelText('子任务调用').some((branch) => branch.hasAttribute('data-branch'))
    ).toBe(false);
  });
});

describe('compact execution cards and file links', () => {
  it('opens the recorded file content without expanding the execution card', () => {
    const text = 'export const ready = true;\n'.repeat(100) + '// END';
    render(
      <RunTree
        item={callItem({
          tool: 'files.read',
          status: 'succeeded',
          receipt: {
            parameters: { path: 'src/main.ts', workdir: '/workspace/project' },
            output: { text }
          }
        })}
      />
    );
    const link = screen.getByRole('link', { name: 'main.ts' });
    expect(link.getAttribute('title')).toBe('/workspace/project/src/main.ts');
    expect(link.closest('button')).toBeNull();
    fireEvent.click(link);
    expect(screen.getByRole('dialog').textContent).toContain(text);
    expect(screen.queryByRole('region', { name: '执行输出' })).toBeNull();
    expect(screen.getByRole('button', { name: /读取文件/ }).getAttribute('aria-expanded')).toBe(
      'false'
    );
  });

  it('keeps the exact command and complete stdout and stderr in a card without extra buttons', () => {
    const command = 'printf "one\\ntwo\\n"';
    const stdout = 'line\n'.repeat(200) + 'END';
    render(
      <RunTree
        item={callItem({
          tool: 'exec_command',
          status: 'failed',
          receipt: {
            parameters: { cmd: command },
            output: { stdout, stderr: 'permission denied', exitCode: 1 }
          }
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /运行命令/ }));
    expect(screen.getByRole('region', { name: '输入' }).querySelector('pre')?.textContent).toBe(
      command
    );
    const output = screen.getByRole('region', { name: '执行输出' });
    expect(output.textContent).toContain(stdout);
    expect(output.textContent).toContain('permission denied');
    expect(output.querySelector('button')).toBeNull();
    expect(output.tabIndex).toBe(0);
    expect(screen.queryByRole('button', { name: /调用详情|展开全文|复制|换行/ })).toBeNull();
  });
});

it('shows the actual application declaration destination in the existing tool call row', () => {
  render(
    <RunTree
      item={callItem({
        tool: 'agenda.events.read',
        status: 'succeeded',
        detail: JSON.stringify({
          applicationDeclaration: {
            id: 'declaration-reference',
            capability: 'agenda.events.read',
            destination: '本机个人日程'
          }
        })
      })}
    />
  );
  expect(screen.queryByText('已申报 · 本机个人日程')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('已申报 · 本机个人日程')).toBeTruthy();
  expect(screen.queryByText('declaration-reference')).toBeNull();
});
