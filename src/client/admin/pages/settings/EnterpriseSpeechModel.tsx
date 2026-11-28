import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { Alert, Button, Form, Select, Typography } from '@keeco/components/basic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { localizedAssetField, type AssetText } from '@keeco/contracts';
import { apiQuery, apiUpdate } from '@keeco/shared/api/client';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';

interface Binding {
  modelId: string | null;
  options: { modelId: string; name: AssetText }[];
}
const path = '/api/v1/settings/enterprise-speech-model';

export function EnterpriseSpeechModel({
  tenantId,
  canManage
}: {
  tenantId: string;
  canManage: boolean;
}) {
  const { i18n } = useTranslation();
  const cache = useQueryClient();
  const key = ['enterprise-speech-model', tenantId];
  const [draft, setDraft] = useState<string>();
  const [saved, setSaved] = useState(false);
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiQuery<Binding>(path, { query: { tenantId } })
  });
  const mutation = useMutation({
    mutationFn: (modelId: string) =>
      apiUpdate<Binding>(path, { modelId: modelId || null }, { query: { tenantId } }),
    onSuccess: (data) => {
      cache.setQueryData(key, data);
      setDraft(undefined);
      setSaved(true);
    }
  });
  const data = query.data;
  const value = draft ?? data?.modelId ?? '';
  const changed = draft !== undefined && draft !== (data?.modelId ?? '');
  useManagementDraft(changed, mutation.isPending);
  const missing = Boolean(data?.modelId && !data.options.some((m) => m.modelId === data.modelId));
  return (
    <section className="settings-stack">
      <h2>成员录音模型</h2>
      {query.isError ? (
        <Alert
          type="error"
          title="无法读取成员录音模型"
          action={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      ) : (
        <Form layout="vertical" className="settings-form asr-fields">
          <Form.Item label="企业指定模型">
            <Select
              aria-label="企业指定模型"
              loading={query.isLoading}
              disabled={!data || !canManage || mutation.isPending}
              value={data ? value : undefined}
              onChange={(next: string) => {
                setDraft(next);
                setSaved(false);
                mutation.reset();
              }}
              options={[
                { value: '', label: '未绑定' },
                ...(missing
                  ? [{ value: data!.modelId!, label: '已绑定模型不可用', disabled: true }]
                  : []),
                ...(data?.options ?? []).map((m) => ({
                  value: m.modelId,
                  label: localizedAssetField(m, 'name', i18n.language)
                }))
              ]}
            />
          </Form.Item>
          {data && (
            <Typography.Text type="secondary">
              {data.options.length
                ? '成员须获得该模型的使用授权，并在录音时选择。'
                : '请先在模型管理中配置本企业的实时转写模型。'}
            </Typography.Text>
          )}
          {mutation.isError && (
            <Alert
              type="error"
              title="保存结果待核对"
              action={
                <Button
                  onClick={async () => {
                    if (!(await query.refetch()).error) mutation.reset();
                  }}
                >
                  重新读取
                </Button>
              }
            />
          )}
          {saved && (
            <StatusNotice as="span" tone="success" role="status">
              已保存
            </StatusNotice>
          )}
          <div>
            <Button
              type="primary"
              loading={mutation.isPending}
              disabled={!canManage || !changed || mutation.isError}
              onClick={() => mutation.mutate(value)}
            >
              保存绑定
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}
