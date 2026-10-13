import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Form, Select } from './index';

afterEach(cleanup);
it('keeps labels scoped to each form when a filter and dialog share field names', () => {
  render(
    <>
      <Form>
        <Form.Item name="type" label="筛选类型">
          <Select options={[]} />
        </Form.Item>
      </Form>
      <Form>
        <Form.Item name="type" label="编辑类型">
          <Select options={[]} />
        </Form.Item>
      </Form>
    </>
  );
  const filter = screen.getByRole('combobox', { name: '筛选类型' });
  const editor = screen.getByRole('combobox', { name: '编辑类型' });
  expect(filter.id).toBeTruthy();
  expect(editor.id).not.toBe(filter.id);
});
it('preserves explicit form names for integrations', () => {
  render(
    <Form name="integration">
      <Form.Item name="type" label="类型">
        <Select options={[]} />
      </Form.Item>
    </Form>
  );
  expect(screen.getByRole('combobox', { name: '类型' }).id).toBe('integration_type');
});
