import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Form, Space, Table } from '@keeco/components/basic';
import type { TableProps } from '@keeco/components/basic';
import type { SorterResult, TablePaginationConfig } from 'antd/es/table/interface';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { PaginationMeta, TableQueryParams } from '../../shared/api/types';
import { CopyableText } from '../basic/CopyableText';
import { UnifiedSearchInputActionContext } from '../basic/UnifiedSearchInput';
import './DataTable.css';

export interface RemoteTableState extends Required<Pick<TableQueryParams, 'page' | 'pageSize'>> {
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
}

interface UseRemoteTableStateOptions {
  defaultPageSize?: number;
  prefix?: string;
}

export interface DataTableProps<T extends object> extends Omit<TableProps<T>, 'pagination'> {
  pagination?: TableProps<T>['pagination'];
  paginationMeta?: PaginationMeta;
  tableState?: RemoteTableState;
  onTableStateChange?: (next: Partial<RemoteTableState>) => void;
  zebra?: boolean;
  fillViewport?: boolean;
}

export interface TableQueryFormProps<T extends object> {
  form: ReturnType<typeof Form.useForm<T>>[0];
  initialValues: T;
  children: ReactNode;
  onFinish: (values: T) => void;
  onReset: () => void;
}

const TABLE_PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
const TABLE_PAGINATION_PLACEMENT: TablePaginationConfig['placement'] = ['bottomEnd'];

/** rc-pagination / Ant Design Pagination locale keys (snake_case). */
export const TABLE_PAGINATION_LOCALE = {
  items_per_page: '条/页',
  jump_to: '跳至',
  jump_to_confirm: '确定',
  page: '页',
  prev_page: '上一页',
  next_page: '下一页',
  prev_5: '向前 5 页',
  next_5: '向后 5 页',
  prev_3: '向前 3 页',
  next_3: '向后 3 页'
} as const;

/** Page-size Select options with Chinese labels (avoids English “10 / page”). */
export function tablePageSizeChangerOptions(
  pageSizeOptions: number[] = TABLE_PAGE_SIZE_OPTIONS
): Array<{ value: number; label: string }> {
  return pageSizeOptions.map((value) => ({
    value,
    label: interfaceCopy('{{v0}} 条/页', { v0: value })
  }));
}

/** Page-size choices never need typing: keep the size changer a plain select.
 * Ant Design 6 defaults it to a searchable Select, which surfaces browser
 * autofill history over the four fixed options. */
export function tableShowSizeChanger(
  enabled: boolean,
  pageSizeOptions: number[] = TABLE_PAGE_SIZE_OPTIONS
): false | { showSearch: false; options: Array<{ value: number; label: string }> } {
  if (!enabled) return false;
  return { showSearch: false, options: tablePageSizeChangerOptions(pageSizeOptions) };
}

const TABLE_PAGE_SIZE_CHANGER = {
  showSearch: false,
  options: tablePageSizeChangerOptions()
};

export function useRemoteTableState({
  defaultPageSize = 10,
  prefix = ''
}: UseRemoteTableStateOptions = {}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [searchParams, setSearchParams] = useSearchParams();
  const key = (name: string) => (prefix ? `${prefix}_${name}` : name);
  const state = useMemo<RemoteTableState>(() => {
    const page = positiveInt(searchParams.get(key('page')), 1);
    const pageSize = positiveInt(searchParams.get(key('pageSize')), defaultPageSize);
    const search = searchParams.get(key('q'))?.trim() || undefined;
    const sort = searchParams.get(key('sort')) || undefined;
    const rawOrder = searchParams.get(key('order'));
    const order = rawOrder === 'asc' || rawOrder === 'desc' ? rawOrder : undefined;
    return { page, pageSize: pageSize, search, sort, order };
  }, [defaultPageSize, prefix, searchParams]);

  const setState = (patch: Partial<RemoteTableState>) => {
    const next = new URLSearchParams(searchParams);
    const merged = { ...state, ...patch };
    setNumberParam(next, key('page'), merged.page, 1);
    setNumberParam(next, key('pageSize'), merged.pageSize, defaultPageSize);
    setStringParam(next, key('q'), merged.search);
    setStringParam(next, key('sort'), merged.sort);
    setStringParam(next, key('order'), merged.order);
    setSearchParams(next, { replace: true });
  };

  return [state, setState] as const;
}

export function DataTable<T extends object>({
  pagination,
  paginationMeta,
  tableState,
  onTableStateChange,
  zebra = true,
  fillViewport,
  className,
  columns,
  rowClassName,
  onChange,
  scroll,
  locale,
  size = 'middle',
  sticky = true,
  ...props
}: DataTableProps<T>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const shouldFillViewport = fillViewport ?? false;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rowCount = Array.isArray(props.dataSource) ? props.dataSource.length : 0;
  const viewportBodyHeight = useViewportTableBodyHeight(wrapperRef, shouldFillViewport, rowCount);
  const mergedColumns = useMemo(() => normalizeColumns(columns), [columns]);
  const mergedScroll = useMemo<TableProps<T>['scroll']>(() => {
    if (scroll?.y || !shouldFillViewport || !viewportBodyHeight) return scroll;
    return { ...scroll, y: viewportBodyHeight };
  }, [scroll, shouldFillViewport, viewportBodyHeight]);
  const shellStyle = useMemo<CSSProperties | undefined>(() => {
    if (!shouldFillViewport || !viewportBodyHeight) return undefined;
    return { '--app-table-body-height': `${viewportBodyHeight}px` } as CSSProperties;
  }, [shouldFillViewport, viewportBodyHeight]);
  const mergedSticky = sticky === true ? { offsetHeader: 0 } : sticky;
  const paginationConfig = pagination && typeof pagination === 'object' ? pagination : undefined;
  const mergedShowSizeChanger =
    paginationConfig?.showSizeChanger === false
      ? false
      : {
          ...TABLE_PAGE_SIZE_CHANGER,
          ...(typeof paginationConfig?.showSizeChanger === 'object'
            ? paginationConfig.showSizeChanger
            : {})
        };
  const mergedPagination =
    pagination === false
      ? false
      : {
          placement: TABLE_PAGINATION_PLACEMENT,
          hideOnSinglePage: true,
          responsive: true,
          showLessItems: true,
          showTitle: false,
          ...paginationConfig,
          ...resolveTablePagination(paginationConfig, paginationMeta, tableState),
          locale: { ...TABLE_PAGINATION_LOCALE, ...paginationConfig?.locale },
          showSizeChanger: mergedShowSizeChanger,
          pageSizeOptions: paginationConfig?.pageSizeOptions ?? TABLE_PAGE_SIZE_OPTIONS,
          showTotal: (total: number, range: [number, number]) =>
            `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`,
          ...(paginationConfig?.showTotal ? { showTotal: paginationConfig.showTotal } : {})
        };

  return (
    <div
      ref={wrapperRef}
      style={shellStyle}
      className={['app-data-table-shell', shouldFillViewport ? 'app-data-table-shell-fill' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <Table<T>
        {...props}
        size={size}
        sticky={mergedSticky}
        tableLayout={props.tableLayout ?? 'fixed'}
        scroll={mergedScroll}
        columns={mergedColumns}
        locale={{ emptyText: '暂无数据', ...locale }}
        className={['app-data-table', zebra ? 'app-data-table-zebra' : '', className]
          .filter(Boolean)
          .join(' ')}
        pagination={mergedPagination}
        rowClassName={(record, index) =>
          [
            typeof rowClassName === 'function' ? rowClassName(record, index, 0) : rowClassName,
            index % 2 === 1 ? 'app-data-table-row-alt' : ''
          ]
            .filter(Boolean)
            .join(' ')
        }
        onChange={(nextPagination, filters, sorter, extra) => {
          onChange?.(nextPagination, filters, sorter, extra);
          if (!onTableStateChange) return;
          const normalizedSorter = normalizeSorter(sorter);
          onTableStateChange({
            page: nextPagination.current ?? tableState?.page ?? 1,
            pageSize: nextPagination.pageSize ?? tableState?.pageSize ?? 10,
            sort: normalizedSorter.sort,
            order: normalizedSorter.order
          });
        }}
      />
    </div>
  );
}

export function resolveTablePagination(
  paginationConfig?: TablePaginationConfig,
  paginationMeta?: PaginationMeta,
  tableState?: Pick<RemoteTableState, 'page' | 'pageSize'>
): TablePaginationConfig {
  const current = paginationMeta?.current ?? tableState?.page ?? paginationConfig?.current;
  const pageSize =
    paginationMeta?.pageSize ?? tableState?.pageSize ?? paginationConfig?.pageSize ?? 10;
  const total = paginationMeta?.total ?? paginationConfig?.total;
  return {
    ...paginationConfig,
    ...(current === undefined ? {} : { current }),
    pageSize,
    ...(total === undefined ? {} : { total })
  };
}

export function TableQueryForm<T extends object>({
  form,
  initialValues,
  children,
  onFinish,
  onReset
}: TableQueryFormProps<T>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const handleReset = () => {
    form.resetFields();
    onReset();
  };

  return (
    <Form<T>
      form={form}
      layout="vertical"
      className="app-table-query-form"
      initialValues={initialValues}
      onFinish={onFinish}
    >
      <div className="app-table-query-grid">
        <UnifiedSearchInputActionContext.Provider value={false}>
          {children}
        </UnifiedSearchInputActionContext.Provider>
        <Form.Item className="app-table-query-actions">
          <Space>
            <Button variant="outlined" color="primary" htmlType="submit">
              {interfaceCopy('查询')}
            </Button>
            <Button onClick={handleReset}>{interfaceCopy('重置')}</Button>
          </Space>
        </Form.Item>
      </div>
    </Form>
  );
}

function normalizeSorter<T extends object>(sorter: SorterResult<T> | SorterResult<T>[]) {
  const active = Array.isArray(sorter) ? sorter.find((item) => item.order) : sorter;
  const field = active?.field;
  const sort =
    typeof active?.columnKey === 'string'
      ? active.columnKey
      : typeof field === 'string'
        ? field
        : undefined;
  const order =
    active?.order === 'ascend' ? 'asc' : active?.order === 'descend' ? 'desc' : undefined;
  return { sort, order } as const;
}

type DataTableColumn<T extends object> = NonNullable<TableProps<T>['columns']>[number];

function normalizeColumns<T extends object>(
  columns: TableProps<T>['columns']
): TableProps<T>['columns'] {
  if (!columns) return columns;
  return columns.map((column) => normalizeColumn(column));
}

function normalizeColumn<T extends object>(column: DataTableColumn<T>): DataTableColumn<T> {
  const children = (column as { children?: DataTableColumn<T>[] }).children;
  if (children) {
    return {
      ...column,
      children: children.map((child) => normalizeColumn(child))
    } as DataTableColumn<T>;
  }

  if (isCopyableIdentityColumn(column)) {
    return {
      ...column,
      render:
        column.render ??
        ((value: unknown) =>
          typeof value === 'string' || typeof value === 'number' ? (
            <CopyableText value={value} />
          ) : (
            '-'
          ))
    } as DataTableColumn<T>;
  }

  if (!isActionColumn(column)) return column;

  return {
    ...column,
    align: 'right',
    width: column.width ?? 180,
    className: ['app-data-table-action-column', column.className].filter(Boolean).join(' ')
  };
}

function isActionColumn<T extends object>(column: DataTableColumn<T>) {
  const title = typeof column.title === 'string' ? column.title.trim().toLowerCase() : '';
  const key = typeof column.key === 'string' ? column.key.trim().toLowerCase() : '';
  const dataIndex = dataIndexText((column as { dataIndex?: unknown }).dataIndex);
  return (
    title === '操作' || title === 'actions' || key.includes('action') || dataIndex === 'actions'
  );
}

function isCopyableIdentityColumn<T extends object>(column: DataTableColumn<T>) {
  if ((column as { render?: unknown }).render) return false;
  const title = typeof column.title === 'string' ? column.title.trim().toLowerCase() : '';
  const dataIndex = dataIndexText((column as { dataIndex?: unknown }).dataIndex);
  if (!dataIndex) return false;
  const segments = dataIndex.split('.');
  const key = (segments[segments.length - 1] ?? dataIndex).toLowerCase();
  return (
    key === 'id' ||
    key.endsWith('_id') ||
    key.endsWith('-id') ||
    key === 'email' ||
    key.endsWith('_email') ||
    title === 'id' ||
    title.includes(' id') ||
    title.includes('id ') ||
    title.includes('邮箱') ||
    title.includes('email')
  );
}

function dataIndexText(dataIndex: unknown) {
  if (typeof dataIndex === 'string' || typeof dataIndex === 'number') return String(dataIndex);
  if (Array.isArray(dataIndex)) return dataIndex.map(String).join('.').toLowerCase();
  return '';
}

function useViewportTableBodyHeight<TElement extends HTMLElement>(
  ref: RefObject<TElement | null>,
  enabled: boolean,
  rowCount: number
) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [height, setHeight] = useState<number>();
  const updateHeight = useCallback(() => {
    if (!enabled || typeof window === 'undefined') {
      setHeight(undefined);
      return;
    }
    const element = ref.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const tableHeaderReserve = 48;
    const tableScrollbarReserve = scrollBarReserve(element);
    const paginationReserve = 56;
    const viewportBottomGap = 18;
    const stableTop = Math.max(rect.top, 120);
    const next = Math.max(
      220,
      Math.floor(
        window.innerHeight -
          stableTop -
          tableHeaderReserve -
          tableScrollbarReserve -
          paginationReserve -
          viewportBottomGap
      )
    );
    setHeight((current) => (current && Math.abs(current - next) < 2 ? current : next));
  }, [enabled, ref]);

  useLayoutEffect(() => {
    updateHeight();
  }, [rowCount, updateHeight]);

  useLayoutEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    const element = ref.current;
    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && element) {
      resizeObserver = new ResizeObserver(updateHeight);
      resizeObserver.observe(element);
    }
    window.addEventListener('resize', updateHeight);
    const frame = window.requestAnimationFrame(updateHeight);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', updateHeight);
      resizeObserver?.disconnect();
    };
  }, [enabled, ref, updateHeight]);

  return height;
}

function scrollBarReserve(element: HTMLElement) {
  const tableBody = element.querySelector<HTMLElement>('.ant-table-body');
  if (!tableBody) return 0;
  return tableBody.scrollWidth > tableBody.clientWidth ? 16 : 0;
}

function positiveInt(raw: string | null, fallback: number) {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function setNumberParam(
  params: URLSearchParams,
  key: string,
  value: number | undefined,
  fallback: number
) {
  if (!value || value === fallback) {
    params.delete(key);
    return;
  }
  params.set(key, String(value));
}

function setStringParam(params: URLSearchParams, key: string, value?: string) {
  const next = value?.trim();
  if (!next) {
    params.delete(key);
    return;
  }
  params.set(key, next);
}
