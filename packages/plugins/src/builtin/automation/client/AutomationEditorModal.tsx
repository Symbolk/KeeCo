import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import {
  Alert,
  Button,
  DatePicker,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Switch,
  TimePicker,
  Typography
} from '@keeco/components/basic';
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

interface AutomationEditorModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  task?: AutomationTask;
  initialValues?: Partial<AutomationTask>;
  title?: string;
  confirmText?: string;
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

export function AutomationEditorModal({
  open,
  mode,
  task: initialTask,
  initialValues = {},
  title: titleOverride,
  confirmText,
  pending: externalPending = false,
  locked = false,
  submitError,
  onRetry,
  onCancel,
  onSave
}: AutomationEditorModalProps) {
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

  async function save() {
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
      return setError('请输入有效时区，例如 Asia/Shanghai');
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

  const title = mode === 'edit' ? '编辑自动化' : '手动创建自动化';

  return (
    <Modal
      className="automation-editor-modal"
      centered
      open={open}
      title={titleOverride ?? title}
      overlaySize="standard"
      okText={
        confirmText ?? (mode === 'edit' ? interfaceCopy('保存修改') : interfaceCopy('创建任务'))
      }
      confirmLoading={pending}
      closable={!pending}
      mask={{ closable: !pending }}
      keyboard={!pending}
      cancelButtonProps={{ disabled: pending }}
      cancelText={interfaceCopy('取消')}
      destroyOnHidden
      onCancel={onCancel}
      onOk={() => void save()}
    >
      {error || submitError ? (
        <div className="automation-form-error" role="alert">
          {error || submitError}
        </div>
      ) : null}

      <Form layout="vertical" className="automation-editor-form" disabled={pending || locked}>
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

        <Disclosure open={!selectedAgentId}>
          <Disclosure.Summary>{interfaceCopy('执行设置')}</Disclosure.Summary>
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
        </Disclosure>

        <Form.Item label={interfaceCopy('执行频率')} required>
          <Radio.Group
            className="tm-option-switch"
            value={frequency.kind}
            onChange={(event) => setFrequencyKind(event.target.value)}
            optionType="button"
            buttonStyle="solid"
          >
            <Radio.Button value="daily">{interfaceCopy('每天 / 工作日')}</Radio.Button>
            <Radio.Button value="weekly">{interfaceCopy('每周')}</Radio.Button>
            <Radio.Button value="monthly">{interfaceCopy('每月')}</Radio.Button>
            <Radio.Button value="once">{interfaceCopy('单次')}</Radio.Button>
            <Radio.Button value="change">{interfaceCopy('记忆变化时')}</Radio.Button>
          </Radio.Group>
        </Form.Item>
        <FrequencyEditor frequency={frequency} onChange={setFrequency} />
        {frequency.kind !== 'change' ? (
          <Form.Item label={interfaceCopy('执行时区')}>
            <Input
              aria-label={interfaceCopy('执行时区')}
              value={frequency.timezone || currentTimezone()}
              onChange={(event) => setFrequency({ ...frequency, timezone: event.target.value })}
            />
          </Form.Item>
        ) : (
          <p role="note">
            {interfaceCopy(
              '应用运行时检查变化；离线期间的多次修改合并处理。执行仍受所选权限限制。'
            )}
          </p>
        )}

        <div className="automation-enabled-setting">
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
      </Form>
    </Modal>
  );
}

function FrequencyEditor({
  frequency,
  onChange
}: {
  frequency: AutomationFrequency;
  onChange: (frequency: AutomationFrequency) => void;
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
            onChange({ ...frequency, source: 'memory.document@1', resource })
          }
        />
        {scopes.isError ? <p role="alert">{interfaceCopy('记忆范围读取失败')}</p> : null}
      </div>
    );
  const [hour, minute] = normalizeClockTime(frequency.time).split(':').map(Number);
  const timeValue = frequency.time
    ? dayjs().hour(hour).minute(minute).second(0).millisecond(0)
    : undefined;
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
            onChange({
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

  return (
    <div className="automation-frequency-editor">
      {frequency.kind === 'daily' ? (
        <Select
          aria-label={interfaceCopy('执行日')}
          value={frequency.weekdays?.length === 5 ? 'weekdays' : 'everyday'}
          options={[
            { value: 'weekdays', label: interfaceCopy('工作日') },
            { value: 'everyday', label: interfaceCopy('每天') }
          ]}
          onChange={(value) =>
            onChange({
              ...frequency,
              weekdays: value === 'weekdays' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6]
            })
          }
        />
      ) : null}
      {frequency.kind === 'weekly' ? (
        <Select
          aria-label={interfaceCopy('星期')}
          mode="multiple"
          value={frequency.weekdays ?? []}
          options={['日', '一', '二', '三', '四', '五', '六'].map((label, value) => ({
            value,
            label: interfaceCopy('星期{{v0}}', { v0: label })
          }))}
          onChange={(value) => onChange({ ...frequency, weekdays: value })}
        />
      ) : null}
      {frequency.kind === 'monthly' ? (
        <Select
          aria-label={interfaceCopy('每月执行日')}
          value={frequency.dayOfMonth ?? 1}
          options={Array.from({ length: 31 }, (_, index) => ({
            value: index + 1,
            label: interfaceCopy('每月 {{v0}} 日', { v0: index + 1 })
          }))}
          onChange={(value) => onChange({ ...frequency, dayOfMonth: value })}
        />
      ) : null}
      <TimePicker
        id="automation-run-time"
        aria-label={interfaceCopy('执行时间')}
        format="HH:mm"
        minuteStep={5}
        value={timeValue}
        onChange={(value) => onChange({ ...frequency, time: value?.format('HH:mm') ?? '09:00' })}
      />
    </div>
  );
}
