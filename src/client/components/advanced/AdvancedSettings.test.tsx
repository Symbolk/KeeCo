import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvancedSettings } from './AdvancedSettings';

const sections = [
  { id: 'appearance', label: '外观', keywords: ['主题', '语言'], content: <p>外观内容</p> },
  { id: 'conversation', label: '对话', keywords: ['模型'], content: <p>对话内容</p> },
  { id: 'about', label: '关于我们', content: <p>关于内容</p> }
];

describe('AdvancedSettings', () => {
  afterEach(() => {
    cleanup();
  });

  it('switches sections and keeps search available across hosts', () => {
    const onSectionChange = vi.fn();
    render(
      <AdvancedSettings
        title="设置"
        sections={sections}
        defaultSection="conversation"
        onSectionChange={onSectionChange}
      />
    );

    const panel = screen.getByRole('region', { name: '对话' });
    expect(within(panel).getByText('对话内容')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '外观' }));
    expect(onSectionChange).toHaveBeenCalledWith('appearance');
    expect(within(screen.getByRole('region', { name: '外观' })).getByText('外观内容')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), {
      target: { value: '模型' }
    });
    expect(screen.getByRole('button', { name: '对话' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '外观' })).toBeNull();
    expect(screen.queryByRole('button', { name: '关于我们' })).toBeNull();
  });

  it('moves between visible sections with the arrow keys', () => {
    render(<AdvancedSettings sections={sections} defaultSection="appearance" />);

    const nav = screen.getByRole('navigation', { name: '设置分类' });
    fireEvent.keyDown(nav, { key: 'ArrowDown' });
    expect(screen.getByRole('region', { name: '对话' })).toBeTruthy();
    fireEvent.keyDown(nav, { key: 'ArrowUp' });
    expect(screen.getByRole('region', { name: '外观' })).toBeTruthy();
  });

  it('shows an empty state when search matches nothing', () => {
    render(<AdvancedSettings sections={sections} emptyLabel="没有匹配的设置项" />);

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), {
      target: { value: '不存在的分区' }
    });
    expect(screen.getByText('没有匹配的设置项')).toBeTruthy();
  });

  it('exposes a close control only when a host provides onClose', () => {
    const onClose = vi.fn();
    const { rerender } = render(<AdvancedSettings sections={sections} />);
    expect(screen.queryByRole('button', { name: '关闭设置' })).toBeNull();

    rerender(<AdvancedSettings sections={sections} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('moves the category nav into a host instead of rendering a second sidebar', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(<AdvancedSettings sections={sections} navHost={host} />);

    const nav = within(host).getByRole('navigation', { name: '设置分类' });
    expect(within(nav).getByRole('button', { name: '外观' })).toBeTruthy();
    expect(screen.getByRole('region', { name: '外观' }).querySelector('nav')).toBeNull();
    expect(
      screen.getByRole('region', { name: '外观' }).closest('.keeco-advanced-settings-hosted-nav')
    ).toBeTruthy();
    host.remove();
  });
});
