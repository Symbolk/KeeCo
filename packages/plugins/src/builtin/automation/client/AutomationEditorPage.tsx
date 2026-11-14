import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  Alert,
  Button,
  DatePicker,
  Form,
  Input,
  Select,
  Switch,
  TimePicker
} from '@keeco/components/basic';
import { FormActions, FormHelpText } from '@keeco/components/basic/FormLayout';
import { PrimaryActionButton } from '@keeco/components/basic/Controls';
import { Check } from 'lucide-react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSurfaceSignal } from '@keeco/shared/pluginUI/index';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
import { useAgentCatalog } from '@keeco/plugins/builtin/agents/client/hooks/catalog';
import { useSelfModels } from '@keeco/shared/hooks';
import {
  currentTimezone,
  defaultAutomationFrequency,
  normalizeClockTime,
  timezoneLabel,
  type AutomationFrequency,
  type AutomationSource,
  type AutomationTask,
  type AutomationTaskDraft,
  type FrequencyKind,
  type PermissionMode
} from './automationTaskModel';
import './AutomationPage.css';

dayjs.extend(utc);
dayjs.extend(timezone);

interface AutomationEditorPageProps {
  mode: 'create' | 'edit';
  task?: AutomationTask;
  initialValues?: Partial<AutomationTask>;
  pending?: boolean;
  locked?: boolean;
  submitError?: string;
  onRetry?: () => void | Promise<void>;
  onCancel: () => void;
  onSave: (task: AutomationTaskDraft) => void | Promise<void>;
}

function modelLabel(model: { displayName?: string; modelId?: string; providerName?: string }) {
  return model.displayName || model.modelId || model.providerName || '未命名模型';
}

/** Common IANA zones for the 时区 dropdown; the browser zone is always offered. */
const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Moscow',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Australia/Sydney',
  'Pacific/Auckland',
  'UTC'
];

function timezoneOptions() {
  const browser = currentTimezone();
  const zones = COMMON_TIMEZONES.includes(browser)
    ? COMMON_TIMEZONES
    : [browser, ...COMMON_TIMEZONES];
  return zones.map((zone) => ({ value: zone, label: timezoneLabel(zone) }));
}

const weekdayLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
/** Monday-first display order for the weekday chips. */
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0] as const;

export function AutomationEditorPage({
  mode,
  task: initialTask,
  initialValues = {},
  pending: externalPending = false,
  locked = false,
  submitError,
  onRetry,
  onCancel,
  onSave
}: AutomationEditorPageProps) {
  // Keep the reviewed definition paired with the form until it is reopened.
  const [task] = useState(initialTask);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const pending = externalPending || saving;
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { TextArea } = Input;
  const agentsQuery = useAgentCatalog();
  const modelsQuery = useSelfModels();
  const source: AutomationSource = task?.source ?? initialValues.source ?? 'manual';
  const [name, setName] = useState(task?.name ?? initialValues.name ?? '');
  const [prompt, setPrompt] = useState(task?.prompt ?? initialValues.prompt ?? '');
  const [agentId, setAgentId] = useState(task?.agentId ?? initialValues.agentId);
  const [modelId, setModelId] = useState(task?.modelId ?? initialValues.modelId ?? 'auto');
  const [permission, setPermission] = useState<PermissionMode>(
    task?.permission ?? initialValues.permission ?? '请求批准'
  );
  const [frequency, setFrequency] = useState<AutomationFrequency>(
    task?.frequency ?? initialValues.frequency ?? defaultAutomationFrequency()
  );
  const [notifyOnCompletion, setNotifyOnCompletion] = useState(
    task?.notifyOnCompletion ?? initialValues.notifyOnCompletion ?? true
  );
  const [enabled, setEnabled] = useState(task?.enabled ?? initialValues.enabled ?? true);
  const [error, setError] = useState('');
  const lastTimedFrequency = useRef<AutomationFrequency>(
    frequency.kind === 'change' ? defaultAutomationFrequency() : frequency
  );

  const lastMemoryFrequency = useRef<AutomationFrequency | undefined>(
    frequency.kind === 'change' ? frequency : undefined
  );

  const agentOptions = (agentsQuery.data ?? [])
    .filter((agent) => (agent.tenantStatus ?? agent.status) === 'enabled')
    .map((agent) => ({ value: agent.id, label: agent.name }));
  const modelOptions = [
    { value: 'auto', label: interfaceCopy('沿用智能体模型') },
    ...(modelsQuery.data ?? [])
      .filter((model) => model.modelId === modelId && modelId !== 'auto')
      .map((model) => ({
        value: model.modelId,
        label: modelLabel(model)
      }))
  ];

  const selectedAgentId =
    agentId ||
    (mode === 'create' && enabled && agentOptions.length === 1
      ? agentOptions[0]!.value
      : undefined);

  function setFrequencyKind(kind: FrequencyKind) {
    setFrequency((current) => ({
      ...current,
      kind,
      ...(kind === 'weekly' && !current.weekdays ? { weekdays: [1] } : {}),
      runAt: kind === 'once' ? current.runAt : undefined
    }));
    setError('');
  }

  async function save(event?: React.FormEvent) {
    event?.preventDefault();
    if (pending || savingRef.current) return;
    if (locked && onRetry) {
      savingRef.current = true;
      setSaving(true);
      try {
        await onRetry();
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }
    if (!name.trim()) return setError('请输入自动化名称');
    if (!prompt.trim()) return setError('请输入任务内容');
    if (
      frequency.kind === 'once' &&
      (!frequency.runAt || !dayjs(frequency.runAt).isAfter(dayjs()))
    ) {
      return setError('单次执行时间必须晚于当前时间');
    }

    if (frequency.kind === 'change' && !frequency.resource) return setError('请选择要关注的记忆');
    if (
      frequency.kind !== 'once' &&
      frequency.kind !== 'change' &&
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(frequency.time)
    ) {
      return setError('请选择执行时间');
    }
    if (frequency.kind === 'weekly' && !frequency.weekdays?.length)
      return setError('请选择执行星期');
    try {
      new Intl.DateTimeFormat('zh-CN', {
        timeZone: frequency.timezone || currentTimezone()
      }).format();
    } catch {
      return setError('请选择有效时区');
    }
    if (enabled && !selectedAgentId?.trim()) return setError('启用前请选择执行智能体');
    savingRef.current = true;
    setSaving(true);
    try {
      await onSave({
        ...(task ? { id: task.id, definitionDigest: task.definitionDigest } : {}),
        patchFields: task
          ? Object.entries({
              name: name.trim() !== task.name,
              prompt: prompt.trim() !== task.prompt,
              agentId: selectedAgentId !== task.agentId,
              modelId: modelId !== task.modelId,
              permission: permission !== task.permission,
              schedule: JSON.stringify(frequency) !== JSON.stringify(task.frequency),
              notifyOnCompletion: notifyOnCompletion !== task.notifyOnCompletion,
              enabled: enabled !== task.enabled
            })
              .filter(([, changed]) => changed)
              .map(([field]) => field)
          : undefined,

        name: name.trim(),
        prompt: prompt.trim(),
        agentId: selectedAgentId,
        agentName: (agentsQuery.data ?? []).find((agent) => agent.id === selectedAgentId)?.name,
        modelId,
        permission,
        frequency: { ...frequency, timezone: frequency.timezone || currentTimezone() },
        notifyOnCompletion,
        enabled,
        source
      });
    } catch {
      setError('保存未完成，请重试。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="automation-editor-page" onSubmit={(event) => void save(event)} noValidate>
      {error || submitError ? (
        <div className="automation-form-error" role="alert">
          {interfaceCopy(error || submitError || '')}
        </div>
      ) : null}

      <Form
        component="div"
        layout="vertical"
        className="automation-editor-form"
        disabled={pending || locked}
      >
        <Form.Item label={interfaceCopy('任务名称')} htmlFor="automation-name" required>
          <Input
            id="automation-name"
            aria-label={interfaceCopy('任务名称')}
            value={name}
            maxLength={200}
            placeholder={interfaceCopy('例如：每日工作简报')}
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </Form.Item>

        <Form.Item label={interfaceCopy('任务内容')} htmlFor="automation-prompt" required>
          <TextArea
            id="automation-prompt"
            aria-label={interfaceCopy('任务内容')}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
              setError('');
            }}
            placeholder={interfaceCopy('描述希望智能体完成的任务')}
            autoSize={{ minRows: 2, maxRows: 12 }}
          />
        </Form.Item>

        <section className="automation-schedule">
          <span id="automation-trigger-label" className="automation-form-label">
            {interfaceCopy('触发条件')}
          </span>
          <div
            className="automation-trigger-mode"
            role="group"
            aria-labelledby="automation-trigger-label"
          >
            <Button
              aria-pressed={frequency.kind !== 'change'}
              icon={frequency.kind !== 'change' && <Check size={14} />}
              onClick={() => {
                if (frequency.kind === 'change') {
                  lastMemoryFrequency.current = frequency;
                  setFrequency({ ...lastTimedFrequency.current, timezone: frequency.timezone });
                }
                setError('');
              }}
            >
              {interfaceCopy('按时间')}
            </Button>
            <Button
              aria-pressed={frequency.kind === 'change'}
              icon={frequency.kind === 'change' && <Check size={14} />}
              onClick={() => {
                if (frequency.kind === 'change') return;
                lastTimedFrequency.current = frequency;
                setFrequency({
                  ...frequency,
                  ...lastMemoryFrequency.current,
                  kind: 'change',
                  source: 'memory.document@1',
                  timezone: frequency.timezone
                });
                setError('');
              }}
            >
              {interfaceCopy('记忆变化时')}
            </Button>
          </div>
          <div className="automation-schedule-row">
            {frequency.kind !== 'change' && (
              <Select
                aria-label={interfaceCopy('重复频率')}
                value={frequency.kind}
                onChange={setFrequencyKind}
                options={(['daily', 'weekly', 'monthly', 'once'] as const).map((value, i) => ({
                  value,
                  label: interfaceCopy(['每天', '每周', '每月', '单次'][i]!)
                }))}
              />
            )}
            <FrequencyEditor frequency={frequency} onFrequencyChange={setFrequency} />
            {frequency.kind !== 'change' && frequency.kind !== 'once' && (
              <TimePicker
                aria-label={interfaceCopy('执行时间')}
                format="HH:mm"
                minuteStep={5}
                value={timeValueOf(frequency)}
                onChange={(value) =>
                  setFrequency({ ...frequency, time: value?.format('HH:mm') ?? '' })
                }
              />
            )}
          </div>
          {frequency.kind !== 'change' ? (
            <Select
              className="automation-timezone"
              aria-label={interfaceCopy('时区')}
              variant="borderless"
              showSearch
              optionFilterProp="label"
              value={frequency.timezone || currentTimezone()}
              options={timezoneOptions()}
              onChange={(value) => setFrequency({ ...frequency, timezone: value })}
            />
          ) : (
            <FormHelpText>
              {interfaceCopy(
                '应用运行时检查变化；离线期间的多次修改合并处理。执行仍受所选权限限制。'
              )}
            </FormHelpText>
          )}
        </section>
        {agentsQuery.isError && (
          <Alert
            type="error"
            title={interfaceCopy('智能体列表加载失败')}
            action={
              <Button onClick={() => void agentsQuery.refetch()}>{interfaceCopy('重试')}</Button>
            }
          />
        )}
        <div className="automation-editor-grid">
          <Form.Item
            label={interfaceCopy('执行智能体')}
            required={enabled}
            extra={
              !agentsQuery.isLoading && !agentsQuery.isError && !agentOptions.length
                ? interfaceCopy('可以先保存为暂停任务，添加智能体后再启用。')
                : undefined
            }
          >
            <Select
              aria-label={interfaceCopy('执行智能体')}
              allowClear
              showSearch
              optionFilterProp="label"
              value={selectedAgentId}
              loading={agentsQuery.isLoading}
              placeholder={interfaceCopy(
                !agentsQuery.isLoading && !agentOptions.length ? '暂无可用智能体' : '选择执行智能体'
              )}
              options={agentOptions}
              onChange={(value) => {
                setAgentId(value);
                setError('');
              }}
            />
          </Form.Item>
          <Form.Item label={interfaceCopy('访问权限')}>
            <Select
              aria-label={interfaceCopy('访问权限')}
              value={permission}
              options={[
                ...(task?.permission === '限定来源研究'
                  ? [{ value: '限定来源研究', label: interfaceCopy('仅已确认来源与站内报告') }]
                  : []),
                { value: '请求批准', label: interfaceCopy('执行前请求批准') },
                { value: '帮我批准', label: interfaceCopy('按默认规则批准') },
                { value: '完全访问', label: interfaceCopy('完全访问权限') }
              ]}
              onChange={setPermission}
            />
          </Form.Item>
        </div>
        <div className="automation-switch-setting">
          <label htmlFor="automation-notify">{interfaceCopy('完成后通知')}</label>
          <Switch
            id="automation-notify"
            aria-label={interfaceCopy('完成后通知')}
            checked={notifyOnCompletion}
            onChange={setNotifyOnCompletion}
          />
        </div>
        <Disclosure className="automation-advanced" open={!enabled || undefined}>
          <Disclosure.Summary>{interfaceCopy('更多设置')}</Disclosure.Summary>
          <div className="automation-switch-setting">
            <label htmlFor="automation-enabled">
              {interfaceCopy(mode === 'create' ? '创建后启用' : '启用')}
            </label>
            <Switch
              id="automation-enabled"
              checked={enabled}
              onChange={setEnabled}
              aria-label={interfaceCopy(mode === 'create' ? '创建后启用' : '启用')}
            />
          </div>
          <Form.Item label={interfaceCopy('模型')}>
            <Select
              aria-label={interfaceCopy('模型')}
              value={modelId}
              loading={modelsQuery.isLoading}
              options={modelOptions}
              onChange={setModelId}
            />
          </Form.Item>
        </Disclosure>
        <FormActions>
          <Button htmlType="button" disabled={pending} onClick={onCancel}>
            {interfaceCopy('取消')}
          </Button>
          <PrimaryActionButton htmlType="submit" loading={pending}>
            {interfaceCopy(mode === 'edit' ? '保存修改' : '创建任务')}
          </PrimaryActionButton>
        </FormActions>
      </Form>
    </form>
  );
}

function timeValueOf(frequency: AutomationFrequency) {
  const [hour, minute] = normalizeClockTime(frequency.time).split(':').map(Number);
  return frequency.time ? dayjs().hour(hour).minute(minute).second(0).millisecond(0) : undefined;
}

function FrequencyEditor({
  frequency,
  onFrequencyChange
}: {
  frequency: AutomationFrequency;
  onFrequencyChange: (frequency: AutomationFrequency) => void;
}) {
  const lifetime = useSurfaceSignal();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: ({ signal }) =>
      scopedMemoryApi.scopes({ signal: lifetime ? AbortSignal.any([signal, lifetime]) : signal }),
    enabled: frequency.kind === 'change'
  });
  if (frequency.kind === 'change')
    return (
      <div className="automation-frequency-editor">
        <Select
          aria-label={interfaceCopy('关注的记忆')}
          placeholder={interfaceCopy('选择记忆')}
          style={{ width: '100%', minWidth: 0 }}
          value={frequency.resource}
          loading={scopes.isLoading}
          options={(scopes.data ?? []).map(({ kind, id, label }) => ({
            value: JSON.stringify({ kind, id }),
            label
          }))}
          onChange={(resource: string) =>
            onFrequencyChange({ ...frequency, source: 'memory.document@1', resource })
          }
        />
        {scopes.isError && (
          <div role="alert">
            {interfaceCopy('记忆范围读取失败')}{' '}
            <Button onClick={() => void scopes.refetch()}>{interfaceCopy('重试')}</Button>
          </div>
        )}
      </div>
    );
  if (frequency.kind === 'once') {
    let zone = frequency.timezone || currentTimezone();
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone }).format();
    } catch {
      zone = currentTimezone();
    }
    return (
      <div className="automation-frequency-editor">
        <DatePicker
          id="automation-run-at"
          aria-label={interfaceCopy('执行日期与时间')}
          showTime
          format="YYYY-MM-DD HH:mm"
          placeholder={interfaceCopy('选择执行日期与时间')}
          value={
            frequency.runAt
              ? dayjs(dayjs.utc(frequency.runAt).tz(zone).format('YYYY-MM-DDTHH:mm:ss'))
              : undefined
          }
          onChange={(value) =>
            onFrequencyChange({
              ...frequency,
              runAt: value
                ? dayjs.tz(value.format('YYYY-MM-DD HH:mm:ss'), zone).toISOString()
                : undefined,
              time: value?.format('HH:mm') ?? ''
            })
          }
        />
      </div>
    );
  }

  if (frequency.kind === 'monthly') {
    return (
      <div className="automation-frequency-editor">
        <Select
          aria-label={interfaceCopy('每月执行日')}
          value={frequency.dayOfMonth ?? 1}
          options={Array.from({ length: 31 }, (_, index) => ({
            value: index + 1,
            label: interfaceCopy('每月 {{v0}} 日', { v0: index + 1 })
          }))}
          onChange={(value) => onFrequencyChange({ ...frequency, dayOfMonth: value })}
        />
      </div>
    );
  }

  const weekdays = frequency.weekdays ?? (frequency.kind === 'daily' ? weekdayOrder.slice() : []);
  const isWorkweek = weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5);
  if (frequency.kind === 'daily' && (isWorkweek || weekdays.length === 7)) {
    return (
      <Select
        aria-label={interfaceCopy('执行星期')}
        value={isWorkweek ? 'workweek' : 'daily'}
        options={[
          { value: 'workweek', label: interfaceCopy('工作日') },
          { value: 'daily', label: interfaceCopy('每天') },
          { value: 'custom', label: interfaceCopy('自定义') }
        ]}
        onChange={(value) =>
          onFrequencyChange({
            ...frequency,
            kind: value === 'custom' ? 'weekly' : 'daily',
            weekdays: value === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]
          })
        }
      />
    );
  }
  return (
    <Select
      mode="multiple"
      aria-label={interfaceCopy('执行星期')}
      maxTagCount={1}
      className="automation-weekdays"
      value={weekdays}
      options={weekdayOrder.map((day) => ({
        value: day,
        label: interfaceCopy(weekdayLabels[day])
      }))}
      onChange={(days) => onFrequencyChange({ ...frequency, weekdays: days })}
    />
  );
}
