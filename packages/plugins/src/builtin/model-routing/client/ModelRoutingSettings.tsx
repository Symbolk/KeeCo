import { ModelLabel } from '@keeco/components/basic/ModelLabel';
import { useSurfaceSignal } from '@keeco/shared/pluginUI';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Select } from '@keeco/components/basic';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import {
  modelRoutingSettingsSchema,
  type ModelRoutingSettings as Settings
} from '@keeco/contracts';
import { apiQuery, apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';

interface View {
  settings: Settings;
  models: { value: string; label: string; disabled: boolean }[];
  recent: {
    mode: string;
    selected: { key: string; reason: string };
    applied: { key: string };
    createdAt: string;
  }[];
}
export function ModelRoutingSettings({
  accountId,
  models
}: {
  accountId?: string;
  models: {
    value: string;
    label: string;
    disabled?: boolean;
    modelOrigin?: import('@keeco/contracts').ModelOrigin;
    enterpriseProvided?: boolean;
  }[];
}) {
  const signal = useSurfaceSignal();
  const key = ['model-routing', accountId];
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(accountId),
    queryFn: () => apiQuery<View>('/api/self/v1/models/routing', { signal })
  });
  const [draft, setDraft] = useState<Settings>();
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (input: Settings) =>
      apiCommand<View>('/api/self/v1/models/routing', modelRoutingSettingsSchema.parse(input), {
        signal
      }),
    onSuccess: (view) => {
      if (signal?.aborted) return;
      client.setQueryData(key, view);
      setDraft(undefined);
      setSaved(true);
    }
  });
  const current = draft ?? query.data?.settings;
  const update = (patch: Partial<Settings>) => {
    if (current) {
      setDraft({ ...current, ...patch });
      setSaved(false);
    }
  };
  const candidates = (query.data?.models ?? models).map((model) => ({
    ...model,
    modelOrigin: models.find((item) => item.value === model.value)?.modelOrigin
  }));
  const label = (id: string) => candidates.find((m) => m.value === id)?.label ?? id;
  const reasons: Record<string, string> = {
    cost: '预计费用较低',
    'cost-unknown': '费用未知，保留原模型',
    'cache-retained': '保留缓存收益',
    retained: '未达到节省阈值',
    default: '沿用默认模型',
    explicit: '按明确选择',
    role: '按任务角色',
    policy: '按路由策略'
  };
  return (
    <section aria-label={interfaceCopy('模型路由')}>
      <h2 className="app-settings-subheading">{interfaceCopy('模型路由')}</h2>
      {query.isError ? (
        <p role="alert">
          {interfaceCopy('模型路由读取失败')}{' '}
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        </p>
      ) : !current ? (
        <p role="status">{interfaceCopy('加载中')}</p>
      ) : (
        <>
          <AppearanceRow title={interfaceCopy('自动路由')}>
            <Select
              {...appearanceSelectProps}
              aria-label={interfaceCopy('自动路由')}
              disabled={save.isPending}
              value={current.mode}
              onChange={(mode: Settings['mode']) => update({ mode })}
              options={[
                { value: 'off', label: interfaceCopy('关闭') },
                { value: 'observe', label: interfaceCopy('仅观察') },
                { value: 'auto', label: interfaceCopy('自动') }
              ]}
            />
          </AppearanceRow>
          <AppearanceRow
            title={interfaceCopy('候选模型')}
            description={interfaceCopy('仅在所选模型与默认模型之间选择；会话指定模型优先。')}
          >
            <Select
              {...appearanceSelectProps}
              mode="multiple"
              aria-label={interfaceCopy('候选模型')}
              disabled={save.isPending}
              value={current.candidates}
              options={candidates.filter((m) => m.value !== 'auto')}
              onChange={(candidates: string[]) => update({ candidates })}
            />
          </AppearanceRow>
          {current.mode === 'observe' ? (
            <p>{interfaceCopy('仅记录建议，仍使用默认模型。')}</p>
          ) : null}
          {save.isError ? (
            <p role="alert">{interfaceCopy('保存失败，设置或授权可能已变化。草稿已保留。')}</p>
          ) : null}
          <Button
            type="text"
            disabled={
              !draft || save.isPending || (current.mode !== 'off' && !current.candidates.length)
            }
            onClick={() => save.mutate(current)}
          >
            {interfaceCopy('保存')}
          </Button>
          {saved ? <span role="status">{interfaceCopy('已保存')}</span> : null}
          {draft ? (
            <Button
              type="text"
              disabled={save.isPending}
              onClick={() => {
                setDraft(undefined);
                save.reset();
                void query.refetch();
              }}
            >
              {interfaceCopy('放弃修改并刷新')}
            </Button>
          ) : null}
        </>
      )}
      {query.data?.recent.length ? (
        <>
          <h2 className="app-settings-subheading">{interfaceCopy('最近路由')}</h2>
          <ul>
            {query.data.recent.map((r, i) => (
              <li key={`${r.createdAt}:${i}`}>
                <time dateTime={r.createdAt}>
                  {new Date(r.createdAt).toLocaleString(interfaceLocale(), {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </time>{' '}
                · {label(r.applied.key)}
                {r.mode === 'observe' ? ` · ${interfaceCopy('建议')} ${label(r.selected.key)}` : ''}
                {' · '}
                {interfaceCopy(reasons[r.selected.reason] ?? '按路由策略')}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
