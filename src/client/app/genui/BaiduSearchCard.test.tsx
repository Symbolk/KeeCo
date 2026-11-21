import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SearchSurface } from '@keeco/plugins/interactions/client';
afterEach(cleanup);
it('renders editable search text and submits only wd to a fixed Baidu origin', () => {
  const { container } = render(
    <SearchSurface engine="baidu" query={'<script>alert(1)</script> & 百度'} />
  );
  const input = screen.getByRole('searchbox', { name: '搜索内容' });
  expect((input as HTMLInputElement).value).toContain('<script>');
  expect(container.querySelector('script')).toBeNull();
  const form = container.querySelector('form')!;
  expect(form.action).toBe('https://www.baidu.com/s');
  expect(form.method).toBe('get');
  expect(form.target).toBe('_blank');
  expect(form.getAttribute('rel')).toBe('noopener noreferrer');
  expect([...new FormData(form).keys()]).toEqual(['wd']);
  fireEvent.change(input, { target: { value: '中文 & a=b' } });
  expect(new FormData(form).get('wd')).toBe('中文 & a=b');
  fireEvent.change(input, { target: { value: '   ' } });
  expect((screen.getByRole('button', { name: '百度一下' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
