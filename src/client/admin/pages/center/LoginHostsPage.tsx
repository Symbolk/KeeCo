import { App, Button, Space, Tag } from '@keeco/components/basic';
import { ModalForm, ProFormText, type ProColumns } from '@ant-design/pro-components';
import { Globe2, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LoginHost } from '@keeco/shared/api';
import { useCreateLoginHost, useLoginHosts } from '@keeco/shared/hooks';
import { TableActionGroup, useResponsiveModalWidth } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProTable } from '@keeco/components/advanced';
import { LoginHostBasicDrawer } from './LoginHostBasicDrawer';
import { LoginHostOAuthDrawer } from './LoginHostOAuthDrawer';

interface CreateHostForm {
  hostname: string;
  displayName: string;
}

export default function LoginHostsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const createModalWidth = useResponsiveModalWidth('min(92vw, 520px)');
  const [createOpen, setCreateOpen] = useState(false);
  const [basicHost, setBasicHost] = useState<LoginHost | null>(null);
  const [oauthHost, setOAuthHost] = useState<LoginHost | null>(null);
  const query = useLoginHosts();
  const create = useCreateLoginHost();

  const sortedHosts = useMemo(
    () =>
      [...(query.data?.items ?? [])].sort((left, right) => {
        if (left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
        return left.hostname.localeCompare(right.hostname);
      }),
    [query.data?.items]
  );

  const createHost = async (values: CreateHostForm) => {
    const host = await create.mutateAsync({
      hostname: values.hostname.trim(),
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
    message.success(t('loginHostsPage.createSuccess'));
    setCreateOpen(false);
    // Continue in the basic-info drawer to configure login methods and SMTP.
    setBasicHost(host);
    return true;
  };

  const columns: ProColumns<LoginHost>[] = [
    {
      title: t('loginHostsPage.displayName'),
      dataIndex: 'displayName',
      key: 'displayName',
      search: false,
      render: (_dom, host) => (
        <Space>
          <Globe2 size={16} aria-hidden />
          <span>{host.displayName}</span>
          {host.isDefault ? <Tag color="blue">{t('loginHostsPage.defaultHost')}</Tag> : null}
        </Space>
      )
    },
    {
      title: t('loginHostsPage.hostname'),
      dataIndex: 'hostname',
      key: 'hostname',
      search: false,
      copyable: true
    },
    {
      title: t('loginHostDetailPage.methodsTitle'),
      key: 'methods',
      search: false,
      render: (_dom, host) => {
        const methods = hostMethods(host, t);
        if (methods.length === 0) {
          return <Tag>{t('loginHostsPage.noMethods')}</Tag>;
        }
        return (
          <Space wrap size={[8, 8]}>
            {methods.map((method) => (
              <Tag key={method}>{method}</Tag>
            ))}
          </Space>
        );
      }
    },
    {
      title: '操作',
      key: 'action',
      search: false,
      fixed: 'right',
      render: (_dom, host) => (
        <TableActionGroup
          maxVisible={2}
          actions={[
            {
              key: 'basic',
              label: t('loginHostsPage.basicInfoAction'),
              type: 'text',
              onClick: () => setBasicHost(host)
            },
            {
              key: 'oauth',
              label: t('loginHostsPage.oauthAction'),
              type: 'text',
              onClick: () => setOAuthHost(host)
            }
          ]}
        />
      )
    }
  ];

  return (
    <ProPageContainer surface="admin" className="login-hosts-page">
      <DataProTable<LoginHost>
        rowKey="id"
        className="login-hosts-table"
        columns={columns}
        dataSource={query.error ? [] : sortedHosts}
        loading={query.isLoading}
        listTitle={t('loginHostsPage.title')}
        total={sortedHosts.length}
        totalUnit="个"
        search={false}
        columnsStateKey="center-login-hosts-protable-v1"
        loadError={
          query.error
            ? {
                message: t('loginHostsPage.loadError'),
                onRetry: () => {
                  void query.refetch();
                }
              }
            : null
        }
        options={{
          reload: () => {
            void query.refetch();
          }
        }}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            icon={<Plus size={14} aria-hidden />}
            onClick={() => setCreateOpen(true)}
          >
            {t('loginHostsPage.create')}
          </Button>
        ]}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: t('loginHostsPage.emptyDescription') }}
      />

      <ModalForm<CreateHostForm>
        title={t('loginHostsPage.createTitle')}
        open={createOpen}
        modalProps={{
          destroyOnHidden: true,
          width: createModalWidth,
          onCancel: () => setCreateOpen(false)
        }}
        layout="vertical"
        requiredMark="optional"
        submitTimeout={4000}
        onFinish={async (values) => {
          try {
            return await createHost(values);
          } catch {
            message.error(t('loginHostsPage.createError'));
            return false;
          }
        }}
      >
        <ProFormText
          name="hostname"
          label={t('loginHostsPage.hostname')}
          placeholder={t('loginHostsPage.hostnamePlaceholder')}
          rules={[{ required: true, message: t('loginHostsPage.hostnameRequired') }]}
          fieldProps={{ autoComplete: 'off' }}
        />
        <ProFormText
          name="displayName"
          label={t('loginHostsPage.displayName')}
          placeholder={t('loginHostsPage.displayNamePlaceholder')}
          rules={[{ required: true, message: t('loginHostsPage.displayNameRequired') }]}
        />
      </ModalForm>

      <LoginHostBasicDrawer host={basicHost} onClose={() => setBasicHost(null)} />
      <LoginHostOAuthDrawer host={oauthHost} onClose={() => setOAuthHost(null)} />
    </ProPageContainer>
  );
}

function hostMethods(host: LoginHost, t: ReturnType<typeof useTranslation>['t']): string[] {
  return [
    host.passwordEnabled ? t('loginHostsPage.methodPassword') : null,
    host.emailOtpEnabled ? t('loginHostsPage.methodEmailOtp') : null,
    host.feishuEnabled ? t('loginHostsPage.methodFeishu') : null,
    host.dingtalkEnabled ? t('loginHostsPage.methodDingtalk') : null,
    host.wecomEnabled ? t('loginHostsPage.methodWecom') : null
  ].filter((value): value is string => Boolean(value));
}
