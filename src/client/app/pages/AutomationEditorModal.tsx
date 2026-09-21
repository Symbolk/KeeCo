import {
  DatePicker,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Switch,
  TimePicker,
  Typography
} from 'antd';
import { Bot, CalendarClock, ShieldCheck, Sparkles } from 'lucide-react';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useAaasAgents, useSelfModels } from '@tlaic/shared/hooks';
import { useResponsiveModalWidth } from '@tlaic/shared/ui';
import {
  defaultAutomationFrequency,
  currentTimezone,
  normalizeClockTime,
  type AutomationFrequency,
  type AutomationSource,
  type AutomationTask,
  type FrequencyKind,
  type PermissionMode
} from './automationTaskModel';
import './AutomationPage.css';

const { Text } = Typography;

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
  onRetry?: () => void;
  onCancel: () => void;
  onSave: (task: AutomationTask) => void;
}

function modelLabel(model: { displayName?: string; modelId?: string; providerName?: string }) {
  return model.displayName || model.modelId || model.providerName || '未命名模型';
}

export function AutomationEditorModal({
  open,
  mode,
  task,
  initialValues = {},
  title: titleOverride,
  confirmText,
  pending = false,
  locked = false,
  submitError,
  onRetry,
  onCancel,
  onSave
}: AutomationEditorModalProps) {
  const modalWidth = useResponsiveModalWidth('54vw');
  const { TextArea } = Input;
  const agentsQuery = useAaasAgents();
  const modelsQuery = useSelfModels();
  const source: AutomationSource = task?.source ?? initialValues.source ?? 'manual';
  const [name, setName] = useState(task?.name ?? initialValues.name ?? '');
  const [prompt, setPrompt] = useState(task?.prompt ?? initialValues.prompt ?? '');
  const [agentId, setAgentId] = useState(task?.agentId ?? initialValues.agentId);
  const [modelId, setModelId] = useState(task?.modelId ?? initialValues.modelId ?? 'auto');
  const [permission, setPermission] = useState<PermissionMode>(
    task?.permission ?? initialValues.permission ?? '帮我批准'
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
    { value: 'auto', label: '自动选择' },
    ...(modelsQuery.data ?? []).map((model) => ({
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
      runAt: kind === 'once' ? current.runAt : undefined
    }));
    setError('');
  }

  function save() {
    if (pending) return;
    if (locked && onRetry) return onRetry();
    if (!name.trim()) return setError('请输入自动化名称');
    if (!prompt.trim()) return setError('请输入任务描述');
    if (
      frequency.kind === 'once' &&
      (!frequency.runAt || !dayjs(frequency.runAt).isAfter(dayjs()))
    ) {
      return setError('单次执行时间必须晚于当前时间');
    }

    if (frequency.kind !== 'once' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(frequency.time)) {
      return setError('请选择执行时间');
    }
    if (frequency.kind === 'weekly' && !frequency.weekdays?.length)
      return setError('请选择执行星期');
    if (enabled && !selectedAgentId?.trim()) return setError('启用前请选择执行智能体');
    const now = new Date().toISOString();
    onSave({
      id: task?.id ?? `automation-${Date.now()}`,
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
      source,
      createdAt: task?.createdAt ?? now,
      updatedAt: now
    });
  }

  const title = mode === 'edit' ? '编辑自动化' : '手动创建自动化';

  return (
    <Modal
      className="automation-editor-modal"
      open={open}
      title={titleOverride ?? title}
      width={modalWidth}
      okText={confirmText ?? (mode === 'edit' ? '保存修改' : '创建任务')}
      confirmLoading={pending}
      closable={!pending}
      maskClosable={!pending}
      keyboard={!pending}
      cancelButtonProps={{ disabled: pending }}
      cancelText="取消"
      destroyOnHidden
      onCancel={onCancel}
      onOk={save}
    >
      <div className="automation-editor-intro">
        <span className="automation-editor-intro-icon" aria-hidden>
          <CalendarClock size={18} />
        </span>
        <div>
          <strong>{mode === 'edit' ? '调整任务设置' : '完成任务设置'}</strong>
          <Text type="secondary">任务会按设定的频率执行，你可以随时回到这里暂停或修改。</Text>
        </div>
      </div>

      {error || submitError ? (
        <div className="automation-form-error" role="alert">
          {error || submitError}
        </div>
      ) : null}

      <Form layout="vertical" className="automation-editor-form" disabled={pending || locked}>
        <Form.Item label="任务名称" htmlFor="automation-name" required>
          <Input
            id="automation-name"
            value={name}
            maxLength={100}
            placeholder="例如：每日工作简报"
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </Form.Item>

        <Form.Item
          label="任务描述"
          htmlFor="automation-prompt"
          required
          extra="说明每次执行时需要完成的工作和期望输出。"
        >
          <TextArea
            id="automation-prompt"
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
              setError('');
            }}
            placeholder="描述要定时完成的任务…"
            autoSize={{ minRows: 5, maxRows: 12 }}
          />
        </Form.Item>

        <details open={!selectedAgentId}>
          <summary>执行设置</summary>
          <div className="automation-editor-grid">
            <Form.Item
              label={
                <span className="automation-field-label">
                  <Bot size={14} />
                  执行智能体
                </span>
              }
              required={enabled}
              extra="选择实际执行任务的智能体；暂不启用时可稍后补充。"
            >
              <Select
                aria-label="执行智能体"
                allowClear
                showSearch
                optionFilterProp="label"
                value={selectedAgentId}
                loading={agentsQuery.isLoading}
                placeholder="选择执行智能体"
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
                  模型
                </span>
              }
            >
              <Select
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
                  访问权限
                </span>
              }
            >
              <Select
                value={permission}
                options={[
                  { value: '请求批准', label: '执行前请求批准' },
                  { value: '帮我批准', label: '按默认规则批准' },
                  { value: '完全访问', label: '完全访问权限' }
                ]}
                onChange={setPermission}
              />
            </Form.Item>
          </div>
        </details>

        <Form.Item label="执行频率" required>
          <Radio.Group
            className="tm-option-switch"
            value={frequency.kind}
            onChange={(event) => setFrequencyKind(event.target.value)}
            optionType="button"
            buttonStyle="solid"
          >
            <Radio.Button value="daily">每天 / 工作日</Radio.Button>
            <Radio.Button value="weekly">每周</Radio.Button>
            <Radio.Button value="monthly">每月</Radio.Button>
            <Radio.Button value="once">单次</Radio.Button>
          </Radio.Group>
        </Form.Item>
        <FrequencyEditor frequency={frequency} onChange={setFrequency} />
        <p role="note">执行时区：{frequency.timezone || currentTimezone()}</p>

        <div className="automation-enabled-setting">
          <div>
            <strong>创建后启用</strong>
            <Text type="secondary">关闭后任务会保存，但不会自动执行。</Text>
          </div>
          <Switch checked={enabled} onChange={setEnabled} aria-label="创建后启用" />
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
  const [hour, minute] = normalizeClockTime(frequency.time).split(':').map(Number);
  const timeValue = frequency.time
    ? dayjs().hour(hour).minute(minute).second(0).millisecond(0)
    : undefined;
  if (frequency.kind === 'once') {
    return (
      <div className="automation-frequency-editor">
        <DatePicker
          id="automation-run-at"
          aria-label="执行日期与时间"
          showTime
          format="YYYY-MM-DD HH:mm"
          placeholder="选择执行日期与时间"
          value={frequency.runAt ? dayjs(frequency.runAt) : undefined}
          onChange={(value) =>
            onChange({
              ...frequency,
              runAt: value?.toISOString(),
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
          aria-label="执行日"
          value={frequency.weekdays?.length === 5 ? 'weekdays' : 'everyday'}
          options={[
            { value: 'weekdays', label: '工作日' },
            { value: 'everyday', label: '每天' }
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
          aria-label="星期"
          mode="multiple"
          value={frequency.weekdays ?? []}
          options={['日', '一', '二', '三', '四', '五', '六'].map((label, value) => ({
            value,
            label: `星期${label}`
          }))}
          onChange={(value) => onChange({ ...frequency, weekdays: value })}
        />
      ) : null}
      {frequency.kind === 'monthly' ? (
        <Select
          aria-label="每月执行日"
          value={frequency.dayOfMonth ?? 1}
          options={Array.from({ length: 31 }, (_, index) => ({
            value: index + 1,
            label: `每月 ${index + 1} 日`
          }))}
          onChange={(value) => onChange({ ...frequency, dayOfMonth: value })}
        />
      ) : null}
      <TimePicker
        id="automation-run-time"
        aria-label="执行时间"
        format="HH:mm"
        minuteStep={5}
        value={timeValue}
        onChange={(value) => onChange({ ...frequency, time: value?.format('HH:mm') ?? '09:00' })}
      />
    </div>
  );
}
