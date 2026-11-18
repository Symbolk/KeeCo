import { describe, expect, it } from 'vitest';
import {
  resolveTablePagination,
  tablePageSizeChangerOptions,
  tableShowSizeChanger,
  TABLE_PAGINATION_LOCALE
} from './DataTable';

describe('resolveTablePagination', () => {
  it('leaves current page uncontrolled for client-side pagination', () => {
    const pagination = resolveTablePagination({ pageSize: 10 }, undefined, undefined);

    expect(pagination).not.toHaveProperty('current');
    expect(pagination).toMatchObject({ pageSize: 10 });
  });

  it('controls current page from remote table state', () => {
    const pagination = resolveTablePagination(undefined, undefined, { page: 3, pageSize: 20 });

    expect(pagination).toMatchObject({ current: 3, pageSize: 20 });
  });

  it('prefers server pagination metadata over the requested page', () => {
    const pagination = resolveTablePagination(
      undefined,
      { current: 2, pageSize: 10, total: 42 },
      { page: 3, pageSize: 20 }
    );

    expect(pagination).toMatchObject({ current: 2, pageSize: 10, total: 42 });
  });
});

describe('table pagination Chinese labels', () => {
  it('renders page-size options as 条/页', () => {
    expect(TABLE_PAGINATION_LOCALE.items_per_page).toBe('条/页');
    expect(tablePageSizeChangerOptions([10, 20])).toEqual([
      { value: 10, label: '10 条/页' },
      { value: 20, label: '20 条/页' }
    ]);
  });

  it('keeps the size changer a plain select without search', () => {
    expect(tableShowSizeChanger(false)).toBe(false);
    const changer = tableShowSizeChanger(true);
    if (changer === false) throw new Error('expected size changer options');
    expect(changer.showSearch).toBe(false);
    expect(changer.options).toHaveLength(4);
  });
});
