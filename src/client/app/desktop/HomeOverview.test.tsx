import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HomeOverview } from './HomeOverview';

afterEach(cleanup);

function overview(draft = '', attachmentNames: string[] = []) {
  return (
    <MemoryRouter>
      <HomeOverview
        composer={<textarea aria-label="原有输入框" />}
        draft={draft}
        attachmentNames={attachmentNames}
        onStartIdea={onStartIdea}
        onChooseFiles={onChooseFiles}
      />
    </MemoryRouter>
  );
}
const onStartIdea = vi.fn();
const onChooseFiles = vi.fn();

describe('home start without duplicate conversation history', () => {
  it('keeps starting actions and the existing composer', () => {
    render(overview());
    expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /理清一个想法/ }));
    expect(onStartIdea).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /读懂一份资料/ }));
    expect(onChooseFiles).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: /也可以，只是聊聊/ }).getAttribute('href')).toBe(
      '/session/heart-to-heart'
    );
    expect(screen.getByRole('textbox', { name: '原有输入框' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: '接着上次' })).toBeNull();
    expect(screen.queryByText('正在同步最近的事…')).toBeNull();
  });

  it('updates draft and attachment hints without remounting the composer', () => {
    const { rerender } = render(overview());
    const input = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '还没写完的想法' } });
    rerender(overview('还没写完的想法', ['资料.txt']));
    expect(screen.getByText('接着写，把想法慢慢展开。')).toBeTruthy();
    expect(screen.getByText('已选 1 份资料，可以继续添加。')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '原有输入框' })).toBe(input);
    expect(input.value).toBe('还没写完的想法');
  });
});

it('shows the selected native agent without generic starter cards', () => {
  render(
    <MemoryRouter>
      <HomeOverview
        nativeAgentName="DeepSeek Harness"
        composer={<textarea aria-label="原有输入框" />}
        onStartIdea={onStartIdea}
        onChooseFiles={onChooseFiles}
      />
    </MemoryRouter>
  );
  expect(screen.getByRole('heading', { name: 'DeepSeek Harness' })).toBeTruthy();
  expect(screen.queryByText('从一个想法开始')).toBeNull();
  expect(screen.queryByRole('button', { name: /理清一个想法/ })).toBeNull();
  expect(screen.getByRole('textbox', { name: '原有输入框' })).toBeTruthy();
});
