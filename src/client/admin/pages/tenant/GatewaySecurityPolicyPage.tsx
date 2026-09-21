import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Space,
  Switch,
  Typography
} from 'antd';
import { Save, ShieldCheck } from 'lucide-react';
import { useEffect } from 'react';
import { useGatewaySecurityPolicy, useUpdateGatewaySecurityPolicy } from '@tlaic/shared/hooks';
import { QueryState } from '@tlaic/shared/ui';

const { Text, Paragraph } = Typography;

interface SecurityPolicyForm {
  systemPrompt: string;
  allowTools: boolean;
  dlpEnabled: boolean;
  wafEnabled: boolean;
  maxBodyBytes: number;
  clientMtlsRequired: boolean;
}

export default function GatewaySecurityPolicyPage() {
  const { message } = App.useApp();
  const policyQuery = useGatewaySecurityPolicy();
  const updatePolicy = useUpdateGatewaySecurityPolicy();
  const [form] = Form.useForm<SecurityPolicyForm>();

  useEffect(() => {
    const policy = policyQuery.data;
    if (!policy) {
      return;
    }
    form.setFieldsValue({
      systemPrompt: policy.systemPrompt ?? '',
      allowTools: policy.allowTools,
      dlpEnabled: policy.dlpEnabled,
      wafEnabled: policy.wafEnabled,
      maxBodyBytes: policy.maxBodyBytes || 0,
      clientMtlsRequired: policy.clientMtlsRequired
    });
  }, [form, policyQuery.data]);

  const handleSave = async () => {
    const values = await form.validateFields();
    try {
      await updatePolicy.mutateAsync({
        systemPrompt: values.systemPrompt,
        allowTools: values.allowTools,
        dlpEnabled: values.dlpEnabled,
        wafEnabled: values.wafEnabled,
        maxBodyBytes: values.maxBodyBytes,
        clientMtlsRequired: values.clientMtlsRequired
      });
      message.success('网关安全策略已保存');
    } catch (err) {
      message.error((err as Error).message || '保存失败');
    }
  };

  return (
    <main className="tenant-data-page admin-ui-page">
      <Card
        className="panel admin-ui-card admin-data-card"
        title={
          <Space>
            <ShieldCheck size={18} />
            <span>网关安全策略</span>
          </Space>
        }
        extra={
          <Button
            type="primary"
            icon={<Save size={16} />}
            loading={updatePolicy.isPending}
            onClick={handleSave}
          >
            保存
          </Button>
        }
      >
        <QueryState
          isLoading={policyQuery.isLoading}
          error={policyQuery.error}
          data={policyQuery.data}
          isEmpty={(d) => !d}
          onRetry={() => policyQuery.refetch()}
          emptyDescription="暂无安全策略数据"
          errorMessage="无法加载网关安全策略"
        >
          {() => (
            <>
              <Alert
                type="info"
                showIcon
                title="策略在推理流水线中生效：参数校验之后、治理授权之前。OAuth 客户端与 mTLS 证书可通过 API 管理。"
                style={{ marginBottom: 16 }}
              />
              <Form form={form} layout="vertical" initialValues={{ allowTools: true }}>
                <Form.Item
                  label="系统提示词"
                  name="systemPrompt"
                  extra="将前置注入到每次推理请求。"
                >
                  <Input.TextArea
                    rows={4}
                    placeholder="例如：你是企业合规助手，不得泄露内部信息。"
                  />
                </Form.Item>
                <Form.Item label="允许工具调用" name="allowTools" valuePropName="checked">
                  <Switch />
                </Form.Item>
                <Form.Item label="启用 DLP 扫描" name="dlpEnabled" valuePropName="checked">
                  <Switch />
                </Form.Item>
                <Form.Item label="启用 WAF 语义拦截" name="wafEnabled" valuePropName="checked">
                  <Switch />
                </Form.Item>
                <Form.Item
                  label="最大请求体（字节）"
                  name="maxBodyBytes"
                  extra="0 表示使用平台默认上限。"
                >
                  <InputNumber min={0} step={1024} style={{ width: 240 }} />
                </Form.Item>
                <Form.Item
                  label="要求客户端 mTLS"
                  name="clientMtlsRequired"
                  valuePropName="checked"
                  extra="开启后，除 Bearer 凭证外还必须提供已注册的客户端证书。"
                >
                  <Switch />
                </Form.Item>
              </Form>
              <Paragraph type="secondary">
                <Text type="secondary">
                  自定义 DLP/WAF 规则当前通过 API 配置；本页聚焦常用开关与系统提示。
                </Text>
              </Paragraph>
            </>
          )}
        </QueryState>
      </Card>
    </main>
  );
}
