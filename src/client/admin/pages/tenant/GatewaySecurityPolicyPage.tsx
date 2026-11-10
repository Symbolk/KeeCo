import { useManagementDraft, useManagementTabDraft } from '@keeco/shared/auth/managementDrafts';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Form,
  FormActions,
  Grid,
  Input,
  InputNumber,
  QueryState,
  Select
} from '@keeco/components/basic';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { ProPageContainer } from '@keeco/components/advanced';
import { useGatewaySecurityPolicy, useUpdateGatewaySecurityPolicy } from '@keeco/shared/hooks';
import type {
  GatewaySecurityPolicyView,
  UpdateGatewaySecurityPolicyRequest
} from '@keeco/shared/api';
import './GovernanceForms.css';

type Fields = Omit<GatewaySecurityPolicyView, 'tenantId'>;
type RuleField = 'dlpRules' | 'wafRules';
const enabledOptions = [
  { value: 'on', label: '启用' },
  { value: 'off', label: '停用' }
];
function Toggle({
  value,
  onChange,
  yes,
  no,
  id
}: {
  value?: boolean;
  onChange?: (next: boolean) => void;
  yes?: string;
  no?: string;
  id?: string;
}) {
  return (
    <Select
      id={id}
      value={value ? 'on' : 'off'}
      onChange={(next) => onChange?.(next === 'on')}
      options={
        yes && no
          ? [
              { value: 'on', label: yes },
              { value: 'off', label: no }
            ]
          : enabledOptions
      }
    />
  );
}

function RuleFields({ name, label }: { name: RuleField; label: string }) {
  return (
    <Form.List
      name={name}
      rules={[
        {
          validator: async (_, rules: unknown[]) => {
            if (!rules?.length) throw new Error('启用前请至少添加一条规则');
          }
        }
      ]}
    >
      {(fields, { add, remove }, { errors }) => (
        <div className="keeco-policy-rules">
          {fields.map(({ key, name: index }) => (
            <fieldset key={key}>
              <legend>
                {label}规则 {index + 1}
              </legend>
              <Form.Item
                label="规则名称"
                name={[index, 'name']}
                rules={[{ required: true, whitespace: true }]}
              >
                <Input maxLength={200} />
              </Form.Item>
              <Form.Item label="匹配方式" name={[index, 'kind']} rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'contains', label: '包含' },
                    { value: 'exact', label: '完全匹配' }
                  ]}
                />
              </Form.Item>
              <Form.Item label="匹配内容" name={[index, 'pattern']} rules={[{ required: true }]}>
                <Input maxLength={1000} />
              </Form.Item>
              <Button type="text" danger onClick={() => remove(index)}>
                移除规则
              </Button>
            </fieldset>
          ))}
          <Button onClick={() => add({ name: '', kind: 'contains', pattern: '' })}>
            添加{label}规则
          </Button>
          <Form.ErrorList errors={errors} />
        </div>
      )}
    </Form.List>
  );
}

export default function GatewaySecurityPolicyPage() {
  const query = useGatewaySecurityPolicy();
  const denied = query.error?.status === 401 || query.error?.status === 403;
  return (
    <QueryState
      isLoading={query.isLoading}
      error={!query.data || denied ? query.error : null}
      data={denied ? undefined : query.data}
      isEmpty={(value) => !value}
      onRetry={() => query.refetch()}
      emptyDescription="暂无安全策略数据"
      errorMessage="无法加载网关安全策略"
    >
      {(policy) => (
        <PolicyEditor
          key={policy.tenantId}
          policy={policy}
          refreshing={query.isFetching}
          readError={!!query.error}
          refresh={() => void query.refetch()}
        />
      )}
    </QueryState>
  );
}

function PolicyEditor({
  policy,
  refreshing,
  readError,
  refresh
}: {
  policy: GatewaySecurityPolicyView;
  refreshing: boolean;
  readError: boolean;
  refresh: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<Fields>();
  const tabDraft = useManagementTabDraft<{
    baseline: GatewaySecurityPolicyView;
    changes: UpdateGatewaySecurityPolicyRequest;
  }>();
  const [changes, setChanges] = useState<UpdateGatewaySecurityPolicyRequest>(
    () => tabDraft.read()?.changes ?? {}
  );
  const [error, setError] = useState('');
  const [baseline, setBaseline] = useState(() => tabDraft.read()?.baseline ?? policy);
  const update = useUpdateGatewaySecurityPolicy();
  const dirty = Object.keys(changes).length > 0;
  useManagementDraft(dirty && update.isPending, update.isPending);
  const dlp = Form.useWatch('dlpEnabled', form);
  const waf = Form.useWatch('wafEnabled', form);
  const previousResult = useRef(policy);
  useEffect(() => {
    if (dirty || previousResult.current === policy) return;
    previousResult.current = policy;
    form.setFieldsValue(policy);
    setBaseline(policy);
  }, [dirty, form, policy]);
  const changed = (values: Fields) => {
    const patch: UpdateGatewaySecurityPolicyRequest = {};
    for (const field of Object.keys(values) as (keyof Fields)[]) {
      if (JSON.stringify(values[field]) !== JSON.stringify(baseline[field]))
        Object.assign(patch, { [field]: values[field] });
    }
    tabDraft.write(Object.keys(patch).length ? { baseline, changes: patch } : undefined);
    setChanges(patch);
    setError('');
  };
  const save = async () => {
    if (!dirty || update.isPending) return;
    try {
      await form.validateFields();
      const result = await update.mutateAsync(changes);
      setBaseline(result);
      form.setFieldsValue(result);
      tabDraft.write(undefined);
      setChanges({});
      message.success('网关安全策略已保存');
    } catch (cause) {
      if (cause && typeof cause === 'object' && 'errorFields' in cause) return;
      setError(cause instanceof Error ? cause.message : '保存失败，请重试');
    }
  };
  const screens = Grid.useBreakpoint();
  const saveButton = (
    <Button type="primary" disabled={!dirty} loading={update.isPending} onClick={() => void save()}>
      保存策略
    </Button>
  );
  return (
    <ProPageContainer surface="admin">
      <PageHeader
        title="网关安全策略"
        actions={
          <>
            <Button
              type="link"
              loading={refreshing}
              disabled={dirty || update.isPending}
              onClick={refresh}
            >
              刷新
            </Button>
            {screens.md && saveButton}
          </>
        }
      />
      {readError && <Alert showIcon type="warning" title="刷新失败，保留上次读取的策略" />}
      {error && <Alert showIcon type="error" title={error} />}
      <Form
        form={form}
        requiredMark={false}
        layout="vertical"
        initialValues={{ ...baseline, ...changes }}
        disabled={update.isPending}
        onValuesChange={(_, all: Fields) => changed(all)}
        className="keeco-policy-form"
      >
        <section>
          <h2>请求规则</h2>
          <Form.Item label="系统提示词" name="systemPrompt" extra="将前置注入到推理请求。">
            <Input.TextArea rows={6} maxLength={65536} />
          </Form.Item>
          <Form.Item label="允许工具调用" name="allowTools">
            <Toggle yes="允许" no="禁止" />
          </Form.Item>
          <Form.Item
            label="最大请求体（字节）"
            name="maxBodyBytes"
            rules={[{ required: true, type: 'integer', min: 0, max: 134217728 }]}
            extra="0 使用平台默认上限 128 MiB（134,217,728 字节）。模型上下文仍受 Token 上限约束。"
          >
            <InputNumber className="keeco-policy-number" min={0} max={134217728} precision={0} />
          </Form.Item>
        </section>
        <section>
          <h2>内容检查</h2>
          <Form.Item label="DLP 扫描" name="dlpEnabled">
            <Toggle />
          </Form.Item>
          {dlp && <RuleFields name="dlpRules" label="DLP" />}
          <Form.Item label="WAF 语义拦截" name="wafEnabled">
            <Toggle />
          </Form.Item>
          {waf && <RuleFields name="wafRules" label="WAF" />}
          <h2>客户端证书</h2>
          <Form.Item
            label="要求客户端 mTLS"
            name="clientMtlsRequired"
            extra="启用后，除 Bearer 凭证外，还必须提供已注册的客户端证书。"
          >
            <Toggle yes="要求" no="不要求" />
          </Form.Item>
        </section>
      </Form>
      {!screens.md && <FormActions>{saveButton}</FormActions>}
    </ProPageContainer>
  );
}
