import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  Alert,
  Button,
  DatePicker,
  Form,
  Input,
  Radio,
  Select,
  Switch,
  TimePicker,
  Typography
} from '@keeco/components/basic';
import { FormActions, FormHelpText, FormSection } from '@keeco/components/basic/FormLayout';
import { PrimaryActionButton } from '@keeco/components/basic/Controls';
import { Bot, ShieldCheck, Sparkles } from 'lucide-react';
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

const { Text } = Typography;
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

/**
 * 2026-11 自动化设计 02「创建自动化·按时间」: the create/edit flow as a full
 * page (top-right 取消, bottom-right 取消/创建任务) instead of the legacy modal.
 * Validation, idempotent submission and conflict reloading are carried over
 * unchanged from the modal implementation.
 */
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
      ...(kind === 'change' ? { source: 'memory.document@1' } : {}),
      runAt: kind === 'once' ? current.runAt : undefined
    }));
    setError('');
  }

  function toggleWeekday(day: number) {
    setFrequency((current) => {
      const weekdays = current.weekdays ?? [];
      const next = weekdays.includes(day)
        ? weekdays.filter((value) => value !== day)
        : [...weekdays, day].sort((left, right) => left - right);
      return { ...current, weekdays: next };
    });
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
    if (!prompt.trim()) return setError('请输入任务描述');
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
          {error || submitError}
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
            maxLength={100}
            placeholder={interfaceCopy('例如：每日工作简报')}
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </Form.Item>

        <Form.Item label={interfaceCopy('任务描述')} htmlFor="automation-prompt" required>
          <TextArea
            id="automation-prompt"
            aria-label={interfaceCopy('任务描述')}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
              setError('');
            }}
            placeholder={interfaceCopy('描述要定时完成的任务…')}
            autoSize={{ minRows: 5, maxRows: 12 }}
          />
        </Form.Item>

        {agentsQuery.isError && (
          <Alert
            type="error"
            title={interfaceCopy('智能体列表加载失败')}
            action={
              <Button onClick={() => void agentsQuery.refetch()}>{interfaceCopy('重试')}</Button>
            }
          />
        )}
        {!agentsQuery.isLoading && !agentsQuery.isError && !agentOptions.length && (
          <Alert
            type="info"
            title={interfaceCopy('暂无可用智能体')}
            description={interfaceCopy('可以先保存为暂停任务，添加智能体后再启用。')}
          />
        )}

        <Form.Item label={interfaceCopy('触发条件')} required>
          <Radio.Group
            className="tm-option-switch"
            value={frequency.kind}
            onChange={(event) => setFrequencyKind(event.target.value)}
            optionType="button"
            buttonStyle="solid"
          >
            <Radio.Button value="daily">{interfaceCopy('每天')}</Radio.Button>
            <Radio.Button value="weekly">{interfaceCopy('每周')}</Radio.Button>
            <Radio.Button value="monthly">{interfaceCopy('每月')}</Radio.Button>
            <Radio.Button value="once">{interfaceCopy('单次')}</Radio.Button>
            <Radio.Button value="change">{interfaceCopy('记忆变化时')}</Radio.Button>
          </Radio.Group>
        </Form.Item>
        <FrequencyEditor
          frequency={frequency}
          onFrequencyChange={setFrequency}
          onToggleWeekday={toggleWeekday}
        />
        {frequency.kind !== 'change' ? (
          <div className="automation-schedule-row">
            {frequency.kind !== 'once' ? (
              <Form.Item label={interfaceCopy('执行时间')} required>
                <TimePicker
                  id="automation-run-time"
                  aria-label={interfaceCopy('执行时间')}
                  format="HH:mm"
                  minuteStep={5}
                  value={timeValueOf(frequency)}
                  onChange={(value) =>
                    setFrequency({
                      ...frequency,
                      time: value?.format('HH:mm') ?? '09:00'
                    })
                  }
                />
              </Form.Item>
            ) : null}
            <Form.Item label={interfaceCopy('时区')}>
              <Select
                aria-label={interfaceCopy('时区')}
                showSearch
                optionFilterProp="label"
                value={frequency.timezone || currentTimezone()}
                options={timezoneOptions()}
                onChange={(value) => setFrequency({ ...frequency, timezone: value })}
              />
            </Form.Item>
          </div>
        ) : (
          <FormHelpText>
            {interfaceCopy(
              '应用运行时检查变化；离线期间的多次修改合并处理。执行仍受所选权限限制。'
            )}
          </FormHelpText>
        )}

        <FormSection title={interfaceCopy('执行设置')}>
          <div className="automation-editor-grid">
            <Form.Item
              label={
                <span className="automation-field-label">
                  <Bot size={14} />
                  {interfaceCopy('执行智能体')}
                </span>
              }
              required={enabled}
            >
              <Select
                aria-label={interfaceCopy('执行智能体')}
                allowClear
                showSearch
                optionFilterProp="label"
                value={selectedAgentId}
                loading={agentsQuery.isLoading}
                placeholder={interfaceCopy('选择执行智能体')}
                options={agentOptions}
                onChange={(value) => {
                  setAgentId(value);
                  setError('');
                }}
              />
            </Form.Item>
            <Form.Item
              label={
                <span className="automation-field-label">
                  <Sparkles size={14} />
                  {interfaceCopy('模型')}
                </span>
              }
            >
              <Select
                aria-label={interfaceCopy('模型')}
                value={modelId}
                loading={modelsQuery.isLoading}
                options={modelOptions}
                onChange={setModelId}
              />
            </Form.Item>
            <Form.Item
              label={
                <span className="automation-field-label">
                  <ShieldCheck size={14} />
                  {interfaceCopy('访问权限')}
                </span>
              }
            >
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
        </FormSection>

        <div className="automation-switch-setting">
          <div>
            <strong>{interfaceCopy('完成后通知')}</strong>
            <Text type="secondary">{interfaceCopy('任务执行完成后通过站内通知提醒你。')}</Text>
          </div>
          <Switch
            checked={notifyOnCompletion}
            onChange={setNotifyOnCompletion}
            aria-label={interfaceCopy('完成后通知')}
          />
        </div>

        <div className="automation-switch-setting">
          <div>
            <strong>{interfaceCopy(mode === 'create' ? '创建后启用' : '启用')}</strong>
            <Text type="secondary">{interfaceCopy('关闭后任务会保存，但不会自动执行。')}</Text>
          </div>
          <Switch
            checked={enabled}
            onChange={setEnabled}
            aria-label={interfaceCopy(mode === 'create' ? '创建后启用' : '启用')}
          />
        </div>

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

function WeekdayChips({
  weekdays,
  onToggle
}: {
  weekdays: number[];
  onToggle: (day: number) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="automation-weekday-chips" role="group" aria-label={interfaceCopy('执行星期')}>
      {weekdayOrder.map((day) => (
        <Button
          htmlType="button"
          key={day}
          className="automation-weekday-chip"
          aria-pressed={weekdays.includes(day)}
          onClick={() => onToggle(day)}
        >
          {interfaceCopy(weekdayLabels[day])}
        </Button>
      ))}
    </div>
  );
}

function FrequencyEditor({
  frequency,
  onFrequencyChange,
  onToggleWeekday
}: {
  frequency: AutomationFrequency;
  onFrequencyChange: (frequency: AutomationFrequency) => void;
  onToggleWeekday: (day: number) => void;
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
        {scopes.isError ? <p role="alert">{interfaceCopy('记忆范围读取失败')}</p> : null}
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

  // 每天 / 每周 share the weekday chips; 每天 offers the 工作日/每天 presets.
  const weekdays = frequency.weekdays ?? [];
  return (
    <div className="automation-frequency-editor">
      {frequency.kind === 'daily' ? (
        <div
          className="automation-weekday-presets"
          role="group"
          aria-label={interfaceCopy('快速选择')}
        >
          <Button
            htmlType="button"
            size="small"
            className="automation-weekday-preset"
            aria-pressed={
              weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.includes(day))
            }
            onClick={() => onFrequencyChange({ ...frequency, weekdays: [1, 2, 3, 4, 5] })}
          >
            {interfaceCopy('工作日')}
          </Button>
          <Button
            htmlType="button"
            size="small"
            className="automation-weekday-preset"
            aria-pressed={weekdays.length === 7}
            onClick={() => onFrequencyChange({ ...frequency, weekdays: [0, 1, 2, 3, 4, 5, 6] })}
          >
            {interfaceCopy('每天')}
          </Button>
        </div>
      ) : null}
      <WeekdayChips weekdays={weekdays} onToggle={onToggleWeekday} />
    </div>
  );
}
