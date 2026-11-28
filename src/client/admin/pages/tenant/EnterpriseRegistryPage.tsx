import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  ConfirmActionButton,
  CopyableText,
  Form,
  Modal
} from '@keeco/components/basic';
import { formatFullDateTime } from '@keeco/shared/domain';
import { AuthContext } from '../../../shared/auth/AuthContext';
import { ManagementScopeContext } from '../../../shared/auth/ManagementScopeContext';
import { ApiError } from '../../../shared/api/errors';
import DeviceConsolePage from './DeviceConsolePage';
import './EnterpriseRegistryPage.css';

export interface RegistryRow {
  id: string;
  name: string | null;
  displayId: string;
  tenantName: string;
  tenantId: string;
  tenantKind: string;
  createdAt: string;
}

interface Discovery {
  rows: RegistryRow[];
  manageableTenantId: string | null;
}
interface Notice {
  type: 'success' | 'warning';
  text: string;
}
interface RegistryProps<Fields extends object> {
  kind: 'endpoints' | 'devices';
  list: () => Promise<Discovery>;
  register: (values: Fields, tenantId: string) => Promise<string>;
  revoke: (row: RegistryRow) => Promise<Notice>;
  children: ReactNode;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const shortId = (id: string) => (id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-4) : id);
export const trimRegistryField = (value: unknown) =>
  typeof value === 'string' ? value.trim() : value;

export function EnterpriseRegistryPage<Fields extends object>(props: RegistryProps<Fields>) {
  const tenantId = useContext(ManagementScopeContext)?.tenantId;
  const user = useContext(AuthContext)?.user;
  return (
    <RegistryContent
      key={JSON.stringify([tenantId, user?.accountId, user?.id])}
      {...props}
      tenantId={tenantId}
    />
  );
}

function RegistryContent<Fields extends object>({
  kind,
  list,
  register,
  revoke,
  children,
  tenantId
}: RegistryProps<Fields> & { tenantId: string | undefined }) {
  const devices = kind === 'devices';
  const title = devices ? '共享设备' : '企业端点';
  const noun = devices ? '设备' : '端点';
  const registration = '注册' + noun;
  const [data, setData] = useState<Discovery | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [writeError, setWriteError] = useState('');
  const pageDraft = useManagementFormDraft(open, submitting);
  const formId = useId();
  const sequence = useRef(0);
  const saving = useRef(false);

  const refresh = useCallback(async () => {
    const stamp = ++sequence.current;
    setLoading(true);
    try {
      const result = await list();
      if (stamp === sequence.current) {
        setData(result);
        setLoadError('');
      }
    } catch (error) {
      if (stamp === sequence.current) {
        setLoadError(messageOf(error));
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          setData(null);
          setNotice(null);
          setOpen(false);
        }
      }
    } finally {
      if (stamp === sequence.current) setLoading(false);
    }
  }, [list]);

  useEffect(() => {
    void refresh();
    return () => {
      sequence.current++;
    };
  }, [refresh]);
  const canManage = Boolean(
    tenantId && data?.manageableTenantId === tenantId && !loadError && !loading
  );

  async function submit(values: Fields) {
    if (!canManage || !tenantId || saving.current) return;
    saving.current = true;
    setSubmitting(true);
    setWriteError('');
    try {
      const text = await register(values, tenantId);
      setNotice({ type: 'success', text });
      setOpen(false);
      await refresh();
    } catch (error) {
      setWriteError(messageOf(error));
    } finally {
      saving.current = false;
      setSubmitting(false);
    }
  }

  const headings = devices
    ? ['设备标注', '节点 ID', '所属企业', '注册时间', '操作']
    : ['引用名称', '所属企业', '端点 ID', '注册时间', '操作'];
  const rows = data?.rows ?? [];
  const duplicateNode = devices && new Set(rows.map((row) => row.displayId)).size < rows.length;

  return (
    <DeviceConsolePage
      title={title}
      active={kind}
      loading={loading}
      onRefresh={() => void refresh()}
      actions={
        canManage && (
          <Button
            type="primary"
            onClick={() => {
              setNotice(null);
              setWriteError('');
              setOpen(true);
            }}
          >
            {registration}
          </Button>
        )
      }
    >
      {loadError && (
        <Alert
          type="error"
          showIcon
          title={'无法加载' + title}
          description={data ? '当前显示上次读取的记录。' + loadError : loadError}
          action={
            <Button type="link" loading={loading} onClick={() => void refresh()}>
              重试
            </Button>
          }
        />
      )}
      {notice && <Alert type={notice.type} showIcon title={notice.text} />}
      {!devices && <p className="keeco-registry-note">可用来源 · 已加入企业的有效授权</p>}
      {data ? (
        <table className="keeco-registry-table" aria-label={title} aria-busy={loading}>
          <thead>
            <tr>
              {headings.map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = (
                <CopyableText value={row.displayId}>{shortId(row.displayId)}</CopyableText>
              );
              const company = (
                <span
                  title={
                    row.tenantKind === 'team'
                      ? '团队'
                      : row.tenantKind === 'organization'
                        ? '组织'
                        : row.tenantKind
                  }
                >
                  {row.tenantName || row.tenantId}
                </span>
              );
              const time = formatFullDateTime(row.createdAt);
              const revokeName = row.name || shortId(row.displayId);
              const action =
                canManage && row.tenantId === tenantId ? (
                  <ConfirmActionButton
                    inline
                    describeError={messageOf}
                    color="default"
                    size="small"
                    confirmTitle={'撤销' + noun + ' ' + revokeName + '？'}
                    confirmContent={
                      devices
                        ? '撤销后，成员不能再通过这项企业授权使用节点。节点配对、个人资源和其他企业授权保留。'
                        : '撤销后，成员不能再通过这项企业授权打开端点，已打开的资源将清理。节点配对及个人资源保留。'
                    }
                    onConfirm={async () => {
                      const result = await revoke(row);
                      setNotice(result);
                      await refresh();
                    }}
                  >
                    撤销
                  </ConfirmActionButton>
                ) : (
                  <StatusNotice as="span" tone={loading || loadError ? 'info' : 'warning'}>
                    {loading || loadError ? '待验证' : '无管理权限'}
                  </StatusNotice>
                );
              const cells = [
                row.name || '—',
                devices ? id : company,
                devices ? company : id,
                <time dateTime={row.createdAt} title={time}>
                  {time.replace(/^\d{4}[-/]/, '')}
                </time>,
                action
              ];
              return (
                <tr key={row.id}>
                  {cells.map((cell, i) => (
                    <td key={headings[i]}>
                      <span className="keeco-registry-cell-label" aria-hidden>
                        {headings[i]}
                      </span>
                      {cell}
                    </td>
                  ))}
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5}>你的企业尚无生效的{devices ? '共享设备' : '浏览器端点'}</td>
              </tr>
            )}
          </tbody>
        </table>
      ) : loading ? (
        <ContentState busy title="正在加载" />
      ) : null}
      {devices && rows.length > 0 && (
        <p className="keeco-registry-note">
          {duplicateNode
            ? rows.length === 2
              ? '同一节点有两项企业授权；'
              : '同一节点有多项企业授权；'
            : ''}
          节点是否在线需以运行状态为准。
        </p>
      )}
      <Modal
        open={open}
        overlaySize="form"
        title={registration}
        okText="注册"
        cancelText="取消"
        confirmLoading={submitting}
        destroyOnHidden
        okButtonProps={{ htmlType: 'submit', form: formId, disabled: !canManage }}
        cancelButtonProps={{ disabled: submitting }}
        closable={!submitting}
        keyboard={!submitting}
        mask={{ closable: !submitting }}
        onCancel={() => {
          if (!saving.current) setOpen(false);
        }}
      >
        <Form<Fields>
          onValuesChange={pageDraft.changed}
          id={formId}
          layout="vertical"
          clearOnDestroy
          disabled={submitting}
          requiredMark={false}
          onFinish={submit}
        >
          {children}
          {writeError && <Alert type="error" showIcon title={writeError} />}
        </Form>
      </Modal>
    </DeviceConsolePage>
  );
}
