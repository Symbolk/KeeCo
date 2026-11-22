import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { copyTextToClipboard as copyText } from '@keeco/components/basic';
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Tag
} from '@keeco/components/basic';
import type { ColumnsType } from '@keeco/components/basic/types';
import { Copy, KeyRound, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  type CreateGatewayAPIKeyRequest,
  type GatewayAPIKeyPurpose,
  type GatewayAPIKeyView
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useCreateGatewayAPIKey,
  useDeleteGatewayAPIKey,
  useGatewayAPIKeys
} from '@keeco/shared/hooks';
import { DataTable } from '@keeco/components/advanced';
import { maskSensitiveKey } from '../components/sensitiveKey';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';

interface CreatedGatewayKeySecret {
  id: string;
  token: string;
}

interface CreateKeyFormValues {
  name: string;
  purpose: GatewayAPIKeyPurpose;
}

const PURPOSE_OPTIONS: Array<{
  value: GatewayAPIKeyPurpose;
  label: string;
}> = [
  {
    value: 'coding_agent',
    get label() {
      return interfaceCopy('接入 Coding 工具');
    }
  },
  {
    value: 'general',
    label: 'API'
  }
];

function purposeLabel(purpose: GatewayAPIKeyPurpose): string {
  return PURPOSE_OPTIONS.find((item) => item.value === purpose)?.label ?? purpose;
}

export default function ProfileAPIKeysSection() {
  const settings = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const apiKeysQuery = useGatewayAPIKeys(undefined, { retry: false });
  const createAPIKey = useCreateGatewayAPIKey();
  const deleteAPIKey = useDeleteGatewayAPIKey();
  const [replacing, setReplacing] = useState<GatewayAPIKeyView>();
  const [createOpen, setCreateOpen] = useState(false);
  const creating = useRef(false);
  const [createError, setCreateError] = useState('');
  const [createdSecret, setCreatedSecret] = useState<CreatedGatewayKeySecret | null>(null);
  const [createForm] = Form.useForm<CreateKeyFormValues>();

  const apiKeys = useMemo(
    () => (apiKeysQuery.data ?? []).filter((key) => key.status === 'active'),
    [apiKeysQuery.data]
  );

  async function handleCreate(values: CreateKeyFormValues) {
    if (creating.current) return;
    creating.current = true;
    setCreateError('');
    const body: CreateGatewayAPIKeyRequest = {
      name: values.name.trim(),
      purpose: values.purpose
    };
    try {
      const created = await createAPIKey.mutateAsync(body);
      setCreatedSecret({ id: created.id, token: created.token });
      createForm.resetFields();
      setCreateOpen(false);
    } catch (err) {
      setCreateError((err as Error).message || 'API Key 创建失败');
    } finally {
      creating.current = false;
    }
  }

  async function copySecret(token: string) {
    const copied = await copyText(token);
    if (copied) {
      void message.success('API Key 已复制');
      return;
    }
    void message.error('复制失败，请手动复制');
  }

  async function copyGatewayKey(key: GatewayAPIKeyView) {
    const token = key.token?.trim();
    if (!token) {
      setReplacing(key);
      setCreateError('');
      createForm.setFieldsValue({ name: `${key.name}（新密钥）`, purpose: key.purpose });
      setCreateOpen(true);
      return;
    }
    await copySecret(token);
  }

  async function handleDelete(id: string) {
    try {
      await deleteAPIKey.mutateAsync(id);
      setCreatedSecret((current) => (current?.id === id ? null : current));
      void message.success('API Key 已删除');
    } catch (err) {
      void message.error((err as Error).message || 'API Key 删除失败');
      throw err;
    }
  }

  const columns: ColumnsType<GatewayAPIKeyView> = [
    {
      title: interfaceCopy('名称'),
      dataIndex: 'name',
      render: (name: string) => <strong>{name}</strong>
    },
    {
      title: interfaceCopy('用途'),
      dataIndex: 'purpose',
      width: 160,
      render: (purpose: GatewayAPIKeyPurpose) => <Tag>{purposeLabel(purpose)}</Tag>
    },
    {
      title: 'Key',
      width: 320,
      render: (_, record) => (
        <span className="profile-api-key-cell">
          <code>{maskSensitiveKey(record.token || record.tokenPreview)}</code>
          <Button
            aria-label={`${record.token ? '复制' : '创建替代密钥'} ${record.name}`}
            icon={<Copy size={14} />}
            onClick={() => void copyGatewayKey(record)}
          >
            {record.token ? interfaceCopy('复制') : interfaceCopy('创建替代密钥')}
          </Button>
          {!record.token ? (
            <StatusNotice as="span" tone="warning">
              {interfaceCopy('原密钥仍可使用，无法显示完整值')}
            </StatusNotice>
          ) : null}
        </span>
      )
    },
    {
      title: interfaceCopy('创建时间'),
      render: (_, record) => formatFullDateTime(record.createdAt)
    },
    {
      title: interfaceCopy('最后使用'),
      render: (_, record) =>
        record.lastUsedAt ? formatFullDateTime(record.lastUsedAt) : '尚未使用'
    },
    {
      title: interfaceCopy('操作'),
      align: 'right',
      render: (_, record) => (
        <Popconfirm
          title={interfaceCopy('删除 API Key')}
          description={`确认删除 ${record.name}？删除后使用该 Key 的调用会立即失效，此操作不可恢复。`}
          okText={interfaceCopy('确认删除')}
          cancelText={interfaceCopy('取消')}
          okType="danger"
          onConfirm={() => handleDelete(record.id)}
        >
          <Button danger loading={deleteAPIKey.isPending && deleteAPIKey.variables === record.id}>
            {interfaceCopy('删除')}
          </Button>
        </Popconfirm>
      )
    }
  ];

  return (
    <section className="profile-single-page profile-api-keys-page" aria-label="API Keys">
      <div className="profile-section-intro">
        {!settings && (
          <div>
            <h1>API Keys</h1>
          </div>
        )}
        <div className="profile-section-intro-aside">
          <Button
            type="primary"
            icon={<Plus size={14} />}
            loading={createAPIKey.isPending}
            onClick={() => {
              createForm.resetFields();
              setCreateError('');
              setReplacing(undefined);
              setCreateOpen(true);
            }}
          >
            {interfaceCopy('新建 API Key')}
          </Button>
        </div>
      </div>

      <div className="profile-panel profile-api-keys-panel">
        <div className="profile-api-keys-panel-head">
          <span className="profile-api-keys-panel-title">
            <KeyRound size={16} aria-hidden />
            {interfaceCopy('我的密钥')}
          </span>
        </div>

        {apiKeysQuery.error ? (
          <Alert
            type="error"
            title={interfaceCopy('API Key 加载失败')}
            action={
              <Button loading={apiKeysQuery.isFetching} onClick={() => void apiKeysQuery.refetch()}>
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : null}
        {(!apiKeysQuery.error || apiKeys.length > 0) && (
          <DataTable<GatewayAPIKeyView>
            rowKey="id"
            columns={columns}
            dataSource={apiKeys}
            loading={apiKeysQuery.isLoading || apiKeysQuery.isFetching || deleteAPIKey.isPending}
            pagination={false}
            scroll={{ x: 'max-content' }}
            locale={{ emptyText: '暂无 API Key' }}
          />
        )}
      </div>

      {createdSecret ? (
        <Alert
          showIcon
          closable={{ onClose: () => setCreatedSecret(null) }}
          type="success"
          className="profile-api-key-created"
          title={interfaceCopy('API Key 已创建')}
          description={
            <div className="profile-api-key-created-body">
              {replacing ? (
                <p>
                  {interfaceCopy('新密钥已创建。更新客户端后，可在列表中停用原密钥「{{v0}}」。', {
                    v0: replacing.name
                  })}
                </p>
              ) : null}
              <Input.TextArea
                readOnly
                value={createdSecret.token}
                autoSize={{ minRows: 3, maxRows: 5 }}
                aria-label={interfaceCopy('新创建的 API Key')}
              />
              <Button
                type="text"
                icon={<Copy size={14} />}
                onClick={() => void copySecret(createdSecret.token)}
              >
                {interfaceCopy('复制 API Key')}
              </Button>
            </div>
          }
        />
      ) : null}

      <Modal
        overlaySize="standard"
        title={replacing ? interfaceCopy('创建替代密钥') : interfaceCopy('新建 API Key')}
        open={createOpen}
        okText={interfaceCopy('创建')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={createAPIKey.isPending}
        destroyOnHidden
        onCancel={() => {
          if (creating.current || createAPIKey.isPending) return;
          createForm.resetFields();
          setCreateOpen(false);
        }}
        onOk={() => void createForm.submit()}
      >
        {createError ? <Alert type="error" title={createError} /> : null}
        <Form<CreateKeyFormValues>
          form={createForm}
          layout="vertical"
          initialValues={{ purpose: undefined }}
          onFinish={handleCreate}
          disabled={createAPIKey.isPending}
        >
          <Form.Item
            name="name"
            label={interfaceCopy('名称')}
            rules={[{ required: true, whitespace: true, message: '请输入名称' }]}
          >
            <Input
              autoComplete="off"
              placeholder={interfaceCopy('例如 Codex 本地开发 / 业务服务调用')}
            />
          </Form.Item>
          <Form.Item
            name="purpose"
            label={interfaceCopy('用途')}
            rules={[{ required: true, message: '请选择用途' }]}
          >
            <Radio.Group className="profile-api-key-purpose-group">
              {PURPOSE_OPTIONS.map((option) => (
                <Radio key={option.value} value={option.value}>
                  <span className="profile-api-key-purpose-option">
                    <strong>{option.label}</strong>
                  </span>
                </Radio>
              ))}
            </Radio.Group>
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}
