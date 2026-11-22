import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  useInterfaceLanguage();
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['account-decision-preferences', authSubjectId(user)];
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
  if (query.isPending)
    return (
      <StatusNotice as="p" tone="loading" role="status">
        {interfaceCopy('正在读取决策设置…')}
      </StatusNotice>
    );
  if (query.isError)
    return (
      <Alert
        type="warning"
        title={interfaceCopy('决策设置暂不可用')}
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  return (
    <>
      {save.isError && <Alert type="error" title={interfaceCopy('未保存，请确认当前策略后重试')} />}

      {(
        [
          ['completion', interfaceCopy('任务完成')],
          ['recovery', interfaceCopy('失败恢复')]
        ] as const
      ).map(([point, label]) => (
        <AppearanceRow
          id={point === 'completion' ? 'settings-decisions' : undefined}
          title={label}
          description={
            point === 'completion'
              ? interfaceCopy('{{v0}}用于新任务，正在执行的任务保留原策略。', { v0: '' })
              : undefined
          }
          key={point}
        >
          <Select
            {...appearanceSelectProps}
            aria-label={interfaceCopy('{{v0}}策略', { v0: label })}
            value={query.data[point]}
            disabled={save.isPending}
            options={[
              { value: 'automatic', label: interfaceCopy('自动处理') },
              { value: 'human', label: interfaceCopy('由我决定') }
            ]}
            onChange={(value: 'automatic' | 'human') =>
              save.mutate({ ...query.data, [point]: value })
            }
          />
        </AppearanceRow>
      ))}

      {(save.isPending || save.isSuccess) && (
        <StatusNotice as="p" tone={save.isPending ? 'loading' : 'success'} role="status">
          {save.isPending ? interfaceCopy('正在保存…') : interfaceCopy('已保存')}
        </StatusNotice>
      )}
    </>
  );
}
