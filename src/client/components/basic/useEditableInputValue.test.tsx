import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogBrowseControls } from './CatalogBrowseControls';

afterEach(cleanup);

function SearchBox({
  searchValue,
  onSearchChange
}: {
  searchValue: string;
  onSearchChange: (value: string) => void;
}) {
  return (
    <CatalogBrowseControls
      searchLabel="搜索企业插件"
      searchPlaceholder="搜索插件"
      searchValue={searchValue}
      onSearchChange={onSearchChange}
      filterLabel="来源"
      options={[{ value: 'all', label: '全部' }]}
      value="all"
      onFilterChange={() => undefined}
    />
  );
}

function input() {
  return screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索企业插件' });
}

describe('catalog search while a parent value lags', () => {
  it('keeps characters typed ahead of a late parent value', () => {
    const onSearchChange = vi.fn();
    const { rerender } = render(<SearchBox searchValue="" onSearchChange={onSearchChange} />);

    fireEvent.change(input(), { target: { value: 'f' } });
    fireEvent.change(input(), { target: { value: 'fe' } });
    rerender(<SearchBox searchValue="f" onSearchChange={onSearchChange} />);

    expect(input().value).toBe('fe');
    expect(onSearchChange).toHaveBeenLastCalledWith('fe');
  });

  it('commits a pinyin composition once and ignores the previous parent value', () => {
    const onSearchChange = vi.fn();
    const { rerender } = render(<SearchBox searchValue="" onSearchChange={onSearchChange} />);
    const field = input();

    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: 'f' } });
    fireEvent.change(field, { target: { value: "fei'shu" } });
    rerender(<SearchBox searchValue="" onSearchChange={onSearchChange} />);

    expect(onSearchChange).not.toHaveBeenCalled();
    expect(field.value).toBe("fei'shu");

    fireEvent.change(field, { target: { value: '飞书' } });
    fireEvent.compositionEnd(field);

    expect(field.value).toBe('飞书');
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith('飞书');

    rerender(<SearchBox searchValue="" onSearchChange={onSearchChange} />);
    expect(field.value).toBe('飞书');
  });

  it('still replaces the field when the parent navigates to another query', () => {
    const onSearchChange = vi.fn();
    const { rerender } = render(<SearchBox searchValue="" onSearchChange={onSearchChange} />);

    fireEvent.change(input(), { target: { value: 'fe' } });
    rerender(<SearchBox searchValue="fe" onSearchChange={onSearchChange} />);
    rerender(<SearchBox searchValue="" onSearchChange={onSearchChange} />);

    expect(input().value).toBe('');
  });
});
