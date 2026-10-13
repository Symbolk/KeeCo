import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TreeRow } from './TreeRow';

afterEach(cleanup);
it('expands independently from selection and supports keyboard activation without nested buttons', () => {
  const select = vi.fn();
  const toggle = vi.fn();
  const { container, rerender } = render(
    <TreeRow expanded={false} onSelect={select} onToggle={toggle}>
      调用节点
    </TreeRow>
  );
  fireEvent.click(screen.getByRole('button', { name: '展开' }));
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  expect(container.querySelector('button button, button [role="button"]')).toBeNull();
  fireEvent.keyDown(screen.getByRole('treeitem'), { key: 'ArrowRight' });
  expect(toggle).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(screen.getByRole('treeitem'), { key: 'Enter' });
  expect(select).toHaveBeenCalledTimes(1);
  rerender(
    <TreeRow expanded selected onSelect={select} onToggle={toggle}>
      调用节点
    </TreeRow>
  );
  fireEvent.keyDown(screen.getByRole('treeitem'), { key: 'ArrowLeft' });
  expect(toggle).toHaveBeenCalledTimes(3);
  expect(screen.getByRole('treeitem').getAttribute('aria-selected')).toBe('true');
});
