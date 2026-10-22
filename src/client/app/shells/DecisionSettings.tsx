import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Select } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api';
import type { HumanDecisionPreferences } from '@keeco/contracts';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { useAuth } from '@keeco/shared/auth';

const path = '/api/v1/account/decision-preferences';
export function DecisionSettings() {
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['account-decision-preferences', user?.accountId];
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(user),
    queryFn: ({ signal }) => apiGet<HumanDecisionPreferences>(path, { signal }),
    retry: false
  });
  const save = useMutation({
    mutationFn: (value: HumanDecisionPreferences) =>
      apiCommand<HumanDecisionPreferences>(path, value),
    onSuccess: (value) => client.setQueryData(key, value),
    onError: () => void query.refetch()
  });
  if (!user) return null;
  if (query.isPending) return <p role="status">正在读取决策设置…</p>;
  if (query.isError)
    return (
      <Alert
        type="warning"
        title="决策设置暂不可用"
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            重试
          </Button>
        }
      />
    );
  return (
    <>
      {save.isError && <Alert type="error" title="未保存，请确认当前策略后重试" />}

      {(
        [
          ['completion', '任务完成', '判断是否交付，或继续执行。'],
          ['recovery', '失败恢复', '决定重试、调整方案或结束任务。']
        ] as const
      ).map(([point, label, detail]) => (
        <AppearanceRow
          id={point === 'completion' ? 'settings-decisions' : undefined}
          title={label}
          description={`${detail}用于新任务，正在执行的任务保留原策略。`}
          key={point}
        >
          <Select
            {...appearanceSelectProps}
            aria-label={`${label}策略`}
            value={query.data[point]}
            disabled={save.isPending}
            options={[
              { value: 'automatic', label: '自动处理' },
              { value: 'human', label: '由我决定' }
            ]}
            onChange={(value: 'automatic' | 'human') =>
              save.mutate({ ...query.data, [point]: value })
            }
          />
        </AppearanceRow>
      ))}

      {(save.isPending || save.isSuccess) && (
        <p role="status">{save.isPending ? '正在保存…' : '已保存'}</p>
      )}
    </>
  );
}
