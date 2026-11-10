import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import {
  Alert,
  App,
  Button,
  CopyButton,
  Form,
  Grid,
  Input,
  Modal,
  Pagination,
  ProductStatus,
  Spin,
  Table,
  Tag,
  type TableColumnsType
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { tableShowSizeChanger } from '@keeco/components/advanced/DataTable';
import { ApiError, type LoginHost } from '@keeco/shared/api';
import { useCreateLoginHost, useLoginHosts } from '@keeco/shared/hooks';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoginHostBasicDrawer } from './LoginHostBasicDrawer';
import { LoginHostOAuthDrawer } from './LoginHostOAuthDrawer';
import './LoginHostsPage.css';

interface CreateHostForm {
  hostname: string;
  displayName: string;
}

// Store the same ASCII host that a browser sends in its Host header, including IDNs.
function canonicalHostname(input: string): string | undefined {
  const value = input.trim().toLowerCase();
  const ipv6 = /^\[[a-f0-9:.]+\]$/.test(value);
  if (!ipv6 && !/^[\p{L}\p{M}\p{N}.-]+$/u.test(value)) return;
  try {
    const hostname = new URL(`http://${value}`).hostname;
    if (ipv6) return hostname;
    if (/^\d+(?:\.\d+){3}$/.test(hostname) && hostname !== value) return;
    if (
      hostname.length <= 253 &&
      hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      return hostname;
  } catch {
    return;
  }
}

export default function LoginHostsPage() {
  const { t } = useTranslation();
  const query = useLoginHosts();
  if (query.error?.status === 401 || query.error?.status === 403) {
    return (
      <ProPageContainer surface="admin" className="login-hosts-page">
        <Alert
          type="error"
          showIcon
          title={t('loginHostsPage.deniedTitle')}
          action={<Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>}
        />
      </ProPageContainer>
    );
  }
  return <LoginHostsDirectory query={query} />;
}

function LoginHostsDirectory({ query }: { query: ReturnType<typeof useLoginHosts> }) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const createFormId = useId();
  const [createForm] = Form.useForm<CreateHostForm>();
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [basicHost, setBasicHost] = useState<LoginHost | null>(null);
  const [oauthHost, setOAuthHost] = useState<LoginHost | null>(null);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const screens = Grid.useBreakpoint();
  const create = useCreateLoginHost();
  const pageDraft = useManagementFormDraft(createOpen, create.isPending);
  const creating = useRef(false);
  const sortedHosts = useMemo(
    () =>
      [...(query.data?.items ?? [])].sort(
        (left, right) =>
          Number(right.isDefault) - Number(left.isDefault) ||
          left.hostname.localeCompare(right.hostname)
      ),
    [query.data?.items]
  );
  const page = Math.min(current, Math.max(1, Math.ceil(sortedHosts.length / pageSize)));
  const visibleHosts = sortedHosts.slice((page - 1) * pageSize, page * pageSize);
  const duplicateMessage = t('loginHostsPage.duplicate');
  const hostHint = t('loginHostsPage.hostnameHelp');
  const emptyState = (
    <ProductStatus
      domain="load"
      value="empty"
      layout="section"
      title={t('loginHostsPage.emptyTitle')}
      description={t('loginHostsPage.emptyDescription')}
    />
  );

  const createHost = async (values: CreateHostForm) => {
    const hostname = canonicalHostname(values.hostname);
    if (!hostname || creating.current) return;
    creating.current = true;
    setCreateError('');
    try {
      const host = await create.mutateAsync({
        hostname,
        displayName: values.displayName.trim(),
        isDefault: sortedHosts.length === 0,
        passwordEnabled: true,
        emailOtpEnabled: false,
        feishuEnabled: false,
        dingtalkEnabled: false,
        wecomEnabled: false,
        smtpHost: '',
        smtpPort: 587,
        smtpUsername: '',
        smtpFromAddress: '',
        smtpFromName: '',
        smtpUseTls: true
      });
      setCreateOpen(false);
      // Land the list on the page that will hold the new record once refetched.
      const index = [...sortedHosts, host]
        .sort(
          (left, right) =>
            Number(right.isDefault) - Number(left.isDefault) ||
            left.hostname.localeCompare(right.hostname)
        )
        .findIndex((item) => item.id === host.id);
      if (index >= 0) setCurrent(Math.floor(index / pageSize) + 1);
      setBasicHost(host);
      message.success(t('loginHostsPage.createSuccess'));
    } catch (reason) {
      if (reason instanceof ApiError && reason.isConflict) {
        createForm.setFields([{ name: 'hostname', errors: [duplicateMessage] }]);
        createForm.focusField('hostname');
      } else {
        setCreateError(
          reason instanceof ApiError ? reason.message : t('loginHostsPage.createError')
        );
      }
    } finally {
      creating.current = false;
    }
  };

  function hostName(host: LoginHost) {
    return (
      <div className="login-hosts-cell">
        <strong>{host.displayName}</strong>
        {host.isDefault && <Tag color="blue">{t('loginHostsPage.defaultHost')}</Tag>}
      </div>
    );
  }
  function domain(host: LoginHost) {
    return (
      <div className="login-hosts-cell">
        <span>{host.hostname}</span>
        <CopyButton
          value={host.hostname}
          color="primary"
          onCopyError={() => message.error(t('loginHostDetailPage.channelCallbackCopyFailed'))}
        />
      </div>
    );
  }
  function methods(host: LoginHost) {
    const labels = [
      host.passwordEnabled && t('loginHostsPage.methodPassword'),
      host.emailOtpEnabled && t('loginHostsPage.methodEmailOtp'),
      host.feishuEnabled && t('loginHostsPage.methodFeishu'),
      host.dingtalkEnabled && t('loginHostsPage.methodDingtalk'),
      host.wecomEnabled && t('loginHostsPage.methodWecom')
    ].filter((label): label is string => typeof label === 'string');
    return labels.length
      ? new Intl.ListFormat(i18n.language, { type: 'unit' }).format(labels)
      : t('loginHostsPage.noMethods');
  }
  function actions(host: LoginHost) {
    return (
      <div className="login-hosts-cell">
        <Button color="primary" onClick={() => setBasicHost(host)}>
          {t('loginHostsPage.basicInfoAction')}
        </Button>
        <Button color="primary" onClick={() => setOAuthHost(host)}>
          {t('loginHostsPage.oauthAction')}
        </Button>
      </div>
    );
  }
  const methodTitle = t('loginHostsPage.enabledMethods');
  const columns: TableColumnsType<LoginHost> = [
    {
      title: t('loginHostsPage.displayName'),
      key: 'name',
      width: '23%',
      render: (_, host) => hostName(host)
    },
    {
      title: t('loginHostsPage.hostname'),
      key: 'hostname',
      width: '28%',
      render: (_, host) => domain(host)
    },
    { title: methodTitle, key: 'methods', width: '28%', render: (_, host) => methods(host) },
    { title: interfaceCopy('操作'), key: 'actions', render: (_, host) => actions(host) }
  ];

  return (
    <ProPageContainer surface="admin" className="login-hosts-page">
      <div className="login-hosts-section">
        <header className="login-hosts-header">
          <h2>{t('loginHostsPage.listTitle')}</h2>
          <div className="login-hosts-cell">
            <Button
              color="primary"
              loading={query.isFetching && !query.isLoading}
              onClick={() => void query.refetch()}
            >
              {interfaceCopy('刷新')}
            </Button>
            <Button
              type="primary"
              disabled={query.isLoading || (!query.data && query.isError)}
              onClick={() => {
                setCreateError('');
                setCreateOpen(true);
              }}
            >
              {t('loginHostsPage.create')}
            </Button>
          </div>
        </header>
        {query.isError && (
          <Alert
            type="error"
            showIcon
            title={t('loginHostsPage.loadError')}
            description={t('loginHostsPage.loadErrorDescription')}
            action={<Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>}
          />
        )}
        {(query.data || !query.isError) && (
          <>
            {screens.md ? (
              <Table<LoginHost>
                rowKey="id"
                columns={columns}
                size="small"
                dataSource={visibleHosts}
                rowClassName="login-hosts-row"
                loading={query.isLoading}
                pagination={false}
                tableLayout="fixed"
                locale={{ emptyText: emptyState }}
              />
            ) : (
              <Spin spinning={query.isLoading}>
                {visibleHosts.map((host) => (
                  <article key={host.id} className="login-hosts-mobile-row">
                    {hostName(host)}
                    {domain(host)}
                    <div>
                      {methodTitle} · {methods(host)}
                    </div>
                    {actions(host)}
                  </article>
                ))}
                {!visibleHosts.length && !query.isLoading && emptyState}
              </Spin>
            )}
            <footer className="login-hosts-pagination">
              <span>{t('loginHostsPage.hostCount', { count: sortedHosts.length })}</span>
              <Pagination
                current={page}
                pageSize={pageSize}
                total={sortedHosts.length}
                showSizeChanger={tableShowSizeChanger(Boolean(screens.md))}
                simple={screens.md ? false : { readOnly: true }}
                onChange={(next, size) => {
                  setCurrent(size === pageSize ? next : 1);
                  setPageSize(size);
                }}
              />
            </footer>
          </>
        )}
      </div>
      <Modal
        title={t('loginHostsPage.create')}
        open={createOpen}
        overlaySize="compact"
        destroyOnHidden
        okText={t('loginHostsPage.createContinue')}
        cancelText={t('loginHostDetailPage.cancel')}
        confirmLoading={create.isPending}
        okButtonProps={{ form: createFormId, htmlType: 'submit' }}
        onCancel={() => {
          if (!creating.current) setCreateOpen(false);
        }}
      >
        <Form<CreateHostForm>
          onValuesChange={pageDraft.changed}
          id={createFormId}
          form={createForm}
          layout="vertical"
          clearOnDestroy
          disabled={create.isPending}
          onFinish={createHost}
        >
          <Form.Item
            name="hostname"
            label={t('loginHostsPage.hostname')}
            extra={hostHint}
            rules={[
              { required: true, whitespace: true, message: t('loginHostsPage.hostnameRequired') },
              {
                validator: async (_, value: string | undefined) => {
                  if (!value?.trim()) return;
                  const hostname = canonicalHostname(value);
                  if (!hostname) throw new Error(t('loginHostsPage.invalidHost'));
                  if (sortedHosts.some((item) => item.hostname.toLowerCase() === hostname))
                    throw new Error(duplicateMessage);
                }
              }
            ]}
          >
            <Input
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t('loginHostsPage.hostnamePlaceholder')}
            />
          </Form.Item>
          <Form.Item
            name="displayName"
            label={t('loginHostsPage.displayName')}
            rules={[
              { required: true, whitespace: true, message: t('loginHostsPage.displayNameRequired') }
            ]}
          >
            <Input placeholder={t('loginHostsPage.displayNamePlaceholder')} />
          </Form.Item>
          <p className="login-hosts-hint">{t('loginHostsPage.createDefault')}</p>
          {createError && <Alert type="error" showIcon title={createError} />}
        </Form>
      </Modal>
      <LoginHostBasicDrawer
        host={basicHost}
        currentDefaultHostname={sortedHosts.find((item) => item.isDefault)?.hostname}
        onClose={() => setBasicHost(null)}
      />
      <LoginHostOAuthDrawer host={oauthHost} onClose={() => setOAuthHost(null)} />
    </ProPageContainer>
  );
}
