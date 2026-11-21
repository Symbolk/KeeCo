import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  AskHumanHelpCard,
  AskHumanHelpNestedReply,
  collectedHumanInputResult,
  formatAskHumanHelpReply,
  isAskHumanHelpReply,
  parseAskHumanHelpReply,
  type AskHumanHelpSchema
} from './AskHumanHelpCard';

const schema: AskHumanHelpSchema = {
  version: '1',
  id: 'ppt',
  title: 'PPT制作需求确认',
  description: '请补充以下信息',
  fields: [
    {
      id: 'topic',
      type: 'short_text',
      label: 'PPT主题',
      description: '说明主题内容',
      required: true
    },
    {
      id: 'audience',
      type: 'single_select',
      label: '面向人群',
      options: [{ value: 'team', label: '班组成员' }],
      required: true
    },
    { id: 'notes', type: 'long_text', label: '补充说明' }
  ]
};

describe('compact information collection', () => {
  it('restores structured field values, option labels and multiline content without parsing reply text', () => {
    const result = collectedHumanInputResult(
      `请补充信息。\n\`\`\`ask-human-help\n${JSON.stringify(schema)}\n\`\`\``,
      {
        version: '1',
        schemaId: schema.id,
        answers: {
          topic: { unavailable: true },
          audience: { value: 'team', note: '侧重实践' },
          notes: { value: '第一段\n第二段\n- 保留用户原始内容' }
        }
      }
    );
    expect(result?.items).toEqual([
      { label: 'PPT主题', value: '暂不清楚，无法提供这一项' },
      { label: '面向人群', value: '班组成员：侧重实践' },
      { label: '补充说明', value: '第一段\n第二段\n- 保留用户原始内容' }
    ]);
  });

  it('accepts an explicit unknown answer without fabricating a required field', () => {
    const submit = vi.fn();
    const single = { ...schema, fields: [schema.fields[0]!] };
    render(<AskHumanHelpCard schema={single} onSubmit={submit} />);
    const finish = screen.getByRole('button', { name: '提交并继续' });
    expect((finish as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '暂不清楚' }));
    expect(screen.getByRole('status').textContent).toContain('暂不清楚，无法提供这一项');
    expect((finish as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(finish);
    expect(submit).toHaveBeenCalledWith(
      expect.stringContaining('PPT主题：暂不清楚，无法提供这一项')
    );
  });

  it('lets a supplied answer replace an earlier unknown choice', () => {
    const submit = vi.fn();
    render(
      <AskHumanHelpCard schema={{ ...schema, fields: [schema.fields[0]!] }} onSubmit={submit} />
    );
    fireEvent.click(screen.getByRole('button', { name: '暂不清楚' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'PPT主题' }), {
      target: { value: 'Agent Memory' }
    });
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '提交并继续' }));
    expect(submit).toHaveBeenCalledWith(expect.stringContaining('PPT主题：Agent Memory'));
  });
  it('reveals unanswered fields one by one with a single-line blank', () => {
    const submit = vi.fn();
    const { container } = render(<AskHumanHelpCard schema={schema} onSubmit={submit} />);
    const card = screen.getByRole('region', { name: 'PPT制作需求确认' });
    const title = screen.getByRole('heading', { level: 3, name: 'PPT制作需求确认' });
    const intro = screen.getByText('请补充以下信息');
    expect(container.querySelectorAll('.ask-human-help-item')).toHaveLength(1);
    expect(screen.queryByRole('textbox', { name: '面向人群' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '补充说明' })).toBeNull();
    expect(screen.queryByRole('button', { name: '上一步' })).toBeNull();
    const topic = screen.getByRole('textbox', { name: 'PPT主题' });
    expect(Boolean(title.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    );
    expect(Boolean(intro.compareDocumentPosition(topic) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    );
    expect(
      Boolean(
        topic.compareDocumentPosition(screen.getByRole('button', { name: '下一步' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(topic.tagName).toBe('INPUT');
    expect(topic.className).toContain('ask-human-help-blank');
    expect(topic.getAttribute('aria-required')).toBe('true');
    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.change(topic, { target: { value: '排班培训' } });
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));

    expect(screen.getByRole('heading', { level: 3, name: 'PPT制作需求确认' })).toBeTruthy();
    expect(
      Boolean(
        screen
          .getByText('请补充以下信息')
          .compareDocumentPosition(screen.getByRole('radio', { name: '班组成员' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(within(card).getByText('排班培训')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'PPT主题' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '班组成员' }));
    fireEvent.click(screen.getByRole('button', { name: '上一步' }));
    expect((screen.getByRole('textbox', { name: 'PPT主题' }) as HTMLInputElement).value).toBe(
      '排班培训'
    );
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect((screen.getByRole('radio', { name: '班组成员' }) as HTMLInputElement).checked).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));

    const notes = screen.getByRole('textbox', { name: '补充说明' });
    expect(notes.tagName).toBe('INPUT');
    fireEvent.click(screen.getByRole('button', { name: '提交并继续' }));
    expect(submit).toHaveBeenCalledWith(
      '我已完成“PPT制作需求确认”的补充：\n- PPT主题：排班培训\n- 面向人群：班组成员'
    );
    expect(container.querySelector('.ask-human-help-card')).toBeNull();
  });

  it('lets the last option collect optional free text without blocking submit', () => {
    const submit = vi.fn();
    render(
      <AskHumanHelpCard
        schema={{
          version: '1',
          id: 'paper-source',
          title: '请确认论文信息来源',
          fields: [
            {
              id: 'source',
              type: 'single_select',
              label: '您希望如何提供论文信息？',
              required: true,
              options: [
                { value: 'paste', label: '我自己去搜索后粘贴文本' },
                { value: 'known', label: '请基于您已知的代表性论文直接生成（无需实时链接）' },
                { value: 'file', label: '提供本地文件/URL让我读取' }
              ]
            }
          ]
        }}
        onSubmit={submit}
      />
    );

    const last = screen.getByRole('radio', { name: '提供本地文件/URL让我读取' });
    fireEvent.click(last);
    const note = screen.getByRole('textbox', { name: '提供本地文件/URL让我读取的补充说明' });
    const confirm = screen.getByRole('button', { name: '提交并继续' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.change(note, { target: { value: 'https://example.com/paper.pdf' } });
    fireEvent.click(confirm);
    expect(submit).toHaveBeenCalledWith(
      '我已完成“请确认论文信息来源”的补充：\n- 您希望如何提供论文信息？：提供本地文件/URL让我读取：https://example.com/paper.pdf'
    );
  });

  it('hides historical forms instead of leaving a disabled card in the transcript', () => {
    const { container } = render(<AskHumanHelpCard schema={schema} />);
    expect(container.querySelector('.ask-human-help-card')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'PPT主题' })).toBeNull();
  });
});

describe('ask-human-help replies', () => {
  it('round-trips submitted answers into a collapsible collection card', () => {
    const content = formatAskHumanHelpReply('周报信息收集', [
      '- 本周主要完成：方案评审',
      '- 下周计划：落地试点'
    ]);
    expect(isAskHumanHelpReply(content)).toBe(true);
    expect(parseAskHumanHelpReply(content)).toEqual({
      title: '周报信息收集',
      items: [
        { label: '本周主要完成', value: '方案评审' },
        { label: '下周计划', value: '落地试点' }
      ]
    });
    render(<AskHumanHelpNestedReply content={content} />);
    const reply = screen.getByRole('complementary', { name: '你的补充' });
    const header = screen.getByRole('button', { name: '周报信息收集，信息收集' });
    expect(screen.getByRole('heading', { level: 3, name: '周报信息收集' })).toBeTruthy();
    expect(within(reply).getByText('信息收集')).toBeTruthy();
    expect(reply.textContent).toContain('本周主要完成');
    expect(reply.textContent).toContain('方案评审');
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(within(reply).queryByText('方案评审')).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(within(reply).getByText('方案评审')).toBeTruthy();
    expect(isAskHumanHelpReply('请继续补充负责人')).toBe(false);
  });
});
