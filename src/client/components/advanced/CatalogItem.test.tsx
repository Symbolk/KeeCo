import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogItem } from './CatalogItem';

afterEach(cleanup);

describe('catalog row navigation', () => {
  it.each(['Enter', ' '])('opens the focused row with %j', (key) => {
    const onOpen = vi.fn();
    render(
      <CatalogItem
        item={{ title: '文档助手', description: '', source: '技能', icon: null }}
        onOpen={onOpen}
      />
    );
    fireEvent.keyDown(screen.getByRole('link', { name: '查看文档助手' }), { key });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each(['Enter', ' '])('keeps %j on a secondary action from opening the row', (key) => {
    const onOpen = vi.fn();
    const onEdit = vi.fn();
    render(
      <CatalogItem
        item={{ title: '文档助手', description: '', source: '智能体', icon: null }}
        onOpen={onOpen}
        actions={<button onClick={onEdit}>编辑</button>}
      />
    );
    const edit = screen.getByRole('button', { name: '编辑' });
    fireEvent.keyDown(edit, { key });
    fireEvent.click(edit);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
