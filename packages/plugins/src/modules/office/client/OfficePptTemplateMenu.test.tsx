import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficePptTemplateMenu } from './OfficePptInsertMenus';

afterEach(cleanup);

it('inserts a slide from the chosen template layout', async () => {
  const insert = vi.fn();
  render(
    <OfficePptTemplateMenu
      items={[
        { id: 'cover', label: '封面' },
        { id: 'bullets', label: '标题与要点' }
      ]}
      onInsert={insert}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '模板页面' }));
  const gallery = await screen.findByRole('group', { name: '版式' });
  fireEvent.click(within(gallery).getByRole('button', { name: '从模板新建 标题与要点' }));
  expect(insert).toHaveBeenCalledWith('bullets');
});

it('states that a deck with no layouts has nothing to insert', async () => {
  const insert = vi.fn();
  render(<OfficePptTemplateMenu items={[]} onInsert={insert} />);
  fireEvent.click(screen.getByRole('button', { name: '模板页面' }));
  expect(await screen.findByText('这份演示文稿没有可用版式')).toBeTruthy();
  expect(insert).not.toHaveBeenCalled();
});

it('disables the trigger when no layout can be inserted', () => {
  render(<OfficePptTemplateMenu items={[{ id: 'cover', label: '封面' }]} />);
  expect((screen.getByRole('button', { name: '模板页面' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
