import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { VariableSelector } from './WorkflowFields';

const { tree } = vi.hoisted(() => ({ tree: vi.fn() }));
vi.mock('@flowgram.ai/form-materials', () => ({
  PromptEditor: () => null,
  JsonCodeEditor: () => null,
  useVariableTree: tree
}));
afterEach(cleanup);
const variables = [
  {
    key: 'start',
    value: 'start',
    label: '开始',
    isRoot: true,
    disabled: true,
    children: [
      {
        key: 'start.question',
        value: 'start.question',
        keyPath: ['start', 'question'],
        label: '问题',
        rootMeta: { title: '开始' }
      }
    ]
  }
];

it('uses an Ant tree picker while preserving schema filters and reference paths', () => {
  tree.mockReturnValue(variables);
  const onChange = vi.fn();
  const { container } = render(
    <VariableSelector
      onChange={onChange}
      includeSchema={{ type: 'string' }}
      config={{ placeholder: '选择输入变量' }}
    />
  );
  expect(tree).toHaveBeenLastCalledWith({
    includeSchema: { type: 'string' },
    excludeSchema: undefined
  });
  expect(container.querySelector('select')).toBeNull();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '选择输入变量' }));
  fireEvent.click(document.querySelector('.ant-select-tree-switcher')!);
  fireEvent.click(screen.getByText('问题'));
  expect(onChange).toHaveBeenCalledWith(['start', 'question']);
});

it('keeps missing references visible, and allows clearing them without inventing a path', () => {
  tree.mockReturnValue(variables);
  const onChange = vi.fn();
  const { container } = render(
    <VariableSelector value={['missing', 'field']} onChange={onChange} />
  );
  expect(screen.getByText('变量已不存在')).toBeTruthy();
  expect(container.querySelector('.ant-select-status-warning')).toBeTruthy();
  fireEvent.click(container.querySelector('.ant-select-clear')!);
  expect(onChange).toHaveBeenCalledWith(undefined);
});

it('disables read-only references', () => {
  tree.mockReturnValue(variables);
  render(<VariableSelector value={['start', 'question']} onChange={vi.fn()} readonly />);
  expect((screen.getByRole('combobox') as HTMLInputElement).disabled).toBe(true);
});
