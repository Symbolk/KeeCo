import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Form, Input, Modal, Select, Skeleton } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { hasPermission, useAuth } from '@keeco/shared/auth';
import { useCreateTenant, useTenants } from '@keeco/shared/hooks';
import type { TenantDTO } from '@keeco/shared/api';
import { buildCenterNavigation, type AdminNavigationItemDefinition } from '../../navigation';
import { rebaseAdminHref, withRouteQuery } from '../../routing';
import ManagementAccessEmptyPage from '../ManagementAccessEmptyPage';
import { TenantRecordDetails } from './TenantRecordDetails';
import { TenantDraftGuard } from './TenantDraftGuard';
import { PlatformHomeStatus } from './PlatformHomeStatus';
import './CenterLandingPage.css';

const FILTER_KEY = 'keeco.platform-home.filters';
const SCROLL_KEY = 'keeco.platform-home.scroll';
const PREVIEW_LIMIT = 8;

type StatusFilter = 'all' | TenantDTO['status'];

interface StoredFilters {
  keyword: string;
  status: StatusFilter;
}

export default function CenterLandingPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const detailId = searchParams.get('detail');
  const detailTrigger = useRef<HTMLAnchorElement | null>(null);
  const roles = user?.roles ?? [];
  const canManageTenants = hasPermission(roles, 'tenant.manage');
  const accessible = buildCenterNavigation().filter(
    (item) =>
      !item.requiredAnyPermissions ||
      item.requiredAnyPermissions.some((perm) => hasPermission(roles, perm))
  );
  const tenantsQuery = useTenants({ enabled: canManageTenants });
  const createTenant = useCreateTenant();
  const submittingTenant = useRef(false);
  const filterKey = `${FILTER_KEY}:${user?.accountId || ''}`;
  const scrollKey = `${SCROLL_KEY}:${user?.accountId || ''}`;
  const [filters, setFilters] = useState<StoredFilters>(() => readFilters(filterKey));
  const [loadedFilterKey, setLoadedFilterKey] = useState(filterKey);
  if (loadedFilterKey !== filterKey) {
    setLoadedFilterKey(filterKey);
    setFilters(readFilters(filterKey));
  }
  const [createOpen, setCreateOpen] = useState(false);
  const [createDirty, setCreateDirty] = useState(false);
  const [closingDraft, setClosingDraft] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createForm] = Form.useForm<{ name: string }>();
  const rootRef = useRef<HTMLDivElement>(null);
  const accessDenied = tenantsQuery.error?.status === 403 || tenantsQuery.error?.status === 401;
  const listReady = canManageTenants && !accessDenied && tenantsQuery.data != null;
  const href = (to: string) => rebaseAdminHref(to, location.pathname);

  useLayoutEffect(() => {
    if (!detailId && detailTrigger.current) {
      const target = detailTrigger.current.isConnected
        ? detailTrigger.current
        : rootRef.current?.querySelector<HTMLInputElement>('.platform-home-search input');
      target?.focus({ preventScroll: true });
      detailTrigger.current = null;
    }
  }, [detailId]);

  function closeDetail() {
    if (location.state?.platformHomeDetail === detailId) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.delete('detail');
    setSearchParams(next, { replace: true });
  }

  useEffect(() => {
    try {
      sessionStorage.setItem(filterKey, JSON.stringify(filters));
    } catch {
      /* Optional UI persistence. */
    }
  }, [filters, filterKey]);

  useLayoutEffect(() => {
    if (!listReady) return;
    const scroller = rootRef.current?.closest('.console-page-scroll');
    if (!(scroller instanceof HTMLElement)) return;
    let saved = 0;
    try {
      saved = Number(sessionStorage.getItem(scrollKey));
    } catch {
      /* Optional UI persistence. */
    }
    scroller.scrollTop = Number.isFinite(saved) ? Math.max(0, saved) : 0;
    const rememberPosition = () => {
      try {
        sessionStorage.setItem(scrollKey, String(scroller.scrollTop));
      } catch {
        /* Optional UI persistence. */
      }
    };
    scroller.addEventListener('scroll', rememberPosition, { passive: true });
    return () => scroller.removeEventListener('scroll', rememberPosition);
  }, [scrollKey, listReady]);

  const tenants = useMemo(() => {
    const rows = [...(tenantsQuery.data ?? [])].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt)
    );
    const keyword = filters.keyword.trim().toLowerCase();
    return rows.filter((tenant) => {
      if (filters.status !== 'all' && tenant.status !== filters.status) return false;
      return !keyword || tenant.name.toLowerCase().includes(keyword);
    });
  }, [filters.keyword, filters.status, tenantsQuery.data]);
  const filtered = filters.keyword.trim() !== '' || filters.status !== 'all';
  const matchingQuery = new URLSearchParams();
  if (filters.keyword.trim()) matchingQuery.set('q', filters.keyword.trim());
  if (filters.status !== 'all') matchingQuery.set('status', filters.status);
  const directoryHref = href(
    '/center/workspaces' + (matchingQuery.size ? '?' + matchingQuery.toString() : '')
  );
  const preview = tenants.slice(0, filtered ? 20 : PREVIEW_LIMIT);

  if (canManageTenants && accessDenied) {
    return (
      <StatusNotice as="div" tone="warning" className="platform-home-state" role="alert">
        无权读取企业列表<Button onClick={() => void tenantsQuery.refetch()}>重试</Button>
        <Link to="/">返回应用</Link>
      </StatusNotice>
    );
  }
  if (!canManageTenants) {
    const entry = accessible.find((item) => item.to !== '/center');
    return entry ? <Navigate to={href(entry.to)} replace /> : <ManagementAccessEmptyPage />;
  }

  const modelSpecs = accessible.find((item) => item.key === 'model-specs');
  const loginHosts = accessible.find((item) => item.key === 'login-hosts');
  const branding = accessible.find((item) => item.key === 'branding');
  const workspaces = accessible.find((item) => item.key === 'tenants');

  async function submitCreate() {
    if (submittingTenant.current) return;
    submittingTenant.current = true;
    try {
      const values = await createForm.validateFields();
      setCreateError('');
      const created = await createTenant.mutateAsync({ name: values.name.trim() });
      setFilters({ keyword: created.name, status: 'all' });
      setCreateOpen(false);
      createForm.resetFields();
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      setCreateError(error instanceof Error && error.message ? error.message : '创建失败');
    } finally {
      submittingTenant.current = false;
    }
  }

  return (
    <ProPageContainer surface="admin">
      <div ref={rootRef} className="platform-home">
        <section className="platform-home-enterprises" aria-busy={tenantsQuery.isLoading}>
          <div className="platform-home-heading">
            <h2>企业</h2>
            {workspaces && (
              <Link className="platform-home-text-action" to={href(workspaces.to)}>
                全部企业
              </Link>
            )}
          </div>
          <div className="platform-home-filters">
            <UnifiedSearchInput
              allowClear
              className="platform-home-search"
              aria-label="搜索企业名称"
              placeholder="搜索企业名称"
              value={filters.keyword}
              onChange={(keyword) => setFilters((current) => ({ ...current, keyword }))}
            />
            <Select
              className="platform-home-status"
              aria-label="企业状态"
              value={filters.status}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'active', label: '正常' },
                { value: 'suspended', label: '已停用' }
              ]}
              onChange={(status: StatusFilter) => setFilters((current) => ({ ...current, status }))}
            />
            <Button
              className="platform-home-create"
              type="primary"
              disabled={createTenant.isPending}
              onClick={() => {
                setCreateError('');
                setCreateDirty(false);
                setClosingDraft(false);
                setCreateOpen(true);
              }}
            >
              创建企业
            </Button>
          </div>
          {tenantsQuery.isLoading ? (
            <div role="status" aria-label="正在加载企业">
              <Skeleton active title={false} paragraph={{ rows: 3 }} />
            </div>
          ) : tenantsQuery.error && !tenantsQuery.data ? (
            <StatusNotice as="div" tone="error" className="platform-home-state" role="alert">
              <p>{tenantsQuery.error.message || '企业列表加载失败'}</p>
              <Button type="default" onClick={() => void tenantsQuery.refetch()}>
                重试
              </Button>
            </StatusNotice>
          ) : preview.length === 0 ? (
            <StatusNotice as="p" tone="neutral" className="platform-home-state" role="status">
              {filtered ? '没有匹配的企业' : '暂无企业'}
              {filtered && (
                <Button onClick={() => setFilters({ keyword: '', status: 'all' })}>清除筛选</Button>
              )}
            </StatusNotice>
          ) : (
            <div className="platform-home-table">
              <div className="platform-home-row platform-home-row-head">
                <span>企业名称</span>
                <span>状态</span>
                <span>成员</span>
                <span>创建日期</span>
                <span />
              </div>
              {preview.map((tenant) => (
                <Link
                  key={tenant.id}
                  className="platform-home-row"
                  to={withRouteQuery(location.pathname + location.search, { detail: tenant.id })}
                  state={{ platformHomeDetail: tenant.id }}
                  onClick={(event) => {
                    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                      detailTrigger.current = event.currentTarget;
                    }
                  }}
                >
                  <span>{tenant.name}</span>
                  <span className={tenant.status === 'active' ? 'is-active' : 'is-suspended'}>
                    {tenant.status === 'active' ? '正常' : '已停用'}
                  </span>
                  <span title={tenant.memberCount == null ? '成员数量暂不可用' : undefined}>
                    <span className="platform-home-field-label">成员 </span>
                    {tenant.memberCount ?? '—'}
                  </span>
                  <span>
                    <span className="platform-home-field-label">创建于 </span>
                    {formatCreatedAt(tenant.createdAt)}
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </Link>
              ))}
            </div>
          )}
          {tenantsQuery.error && tenantsQuery.data && (
            <StatusNotice as="div" tone="error" className="platform-home-state" role="alert">
              刷新失败，当前显示上次结果。
              <Button onClick={() => void tenantsQuery.refetch()}>重试</Button>
            </StatusNotice>
          )}
          {tenants.length > preview.length && (
            <Link className="platform-home-text-action" to={directoryHref}>
              {filtered ? '查看全部匹配企业' : '查看全部企业'}（{tenants.length}）
            </Link>
          )}
        </section>

        <div className="platform-home-links">
          {modelSpecs && (
            <section>
              <h2>AI 资源供给</h2>
              <PlatformHomeLink item={modelSpecs} to={href(modelSpecs.to)} />
            </section>
          )}
          {(loginHosts || branding) && (
            <section>
              <h2>平台设置</h2>
              {[loginHosts, branding]
                .filter((item) => item != null)
                .map((item) => (
                  <PlatformHomeLink key={item.key} item={item} to={href(item.to)} />
                ))}
            </section>
          )}
        </div>

        <PlatformHomeStatus />
      </div>

      {detailId && <TenantRecordDetails key={detailId} id={detailId} onClose={closeDetail} />}
      <Modal
        title="创建企业"
        open={createOpen}
        destroyOnHidden
        overlaySize="standard"
        okText="创建企业"
        cancelText="取消"
        confirmLoading={createTenant.isPending}
        onCancel={() => {
          if (createTenant.isPending) return;
          if (createDirty) setClosingDraft(true);
          else setCreateOpen(false);
        }}
        onOk={() => void submitCreate()}
      >
        <Form
          form={createForm}
          layout="vertical"
          clearOnDestroy
          onValuesChange={(_, values) => setCreateDirty(Boolean(values.name))}
        >
          <Form.Item
            label="企业名称"
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入企业名称' }]}
          >
            <Input maxLength={80} showCount />
          </Form.Item>
        </Form>
        {createError && (
          <StatusNotice as="p" tone="error" role="alert">
            {createError}
          </StatusNotice>
        )}
      </Modal>
      {createOpen && createDirty && (
        <TenantDraftGuard
          closing={closingDraft}
          saving={createTenant.isPending}
          onStay={() => setClosingDraft(false)}
          onDiscard={() => setCreateOpen(false)}
        />
      )}
    </ProPageContainer>
  );
}

function PlatformHomeLink({
  item,
  to
}: {
  item: Pick<AdminNavigationItemDefinition, 'icon' | 'fallbackLabel'>;
  to: string;
}) {
  const Icon = item.icon;
  return (
    <Link to={to}>
      <Icon size={18} />
      <span>{item.fallbackLabel}</span>
      <ChevronRight size={16} aria-hidden />
    </Link>
  );
}

function readFilters(key: string): StoredFilters {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return { keyword: '', status: 'all' };
    const parsed = JSON.parse(raw) as Partial<StoredFilters>;
    const status =
      parsed.status === 'active' || parsed.status === 'suspended' ? parsed.status : 'all';
    return { keyword: typeof parsed.keyword === 'string' ? parsed.keyword : '', status };
  } catch {
    return { keyword: '', status: 'all' };
  }
}

function formatCreatedAt(value: string) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  if (match) return match[1];
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().slice(0, 10);
}
