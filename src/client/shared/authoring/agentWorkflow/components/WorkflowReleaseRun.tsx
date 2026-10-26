import { localizedAssetField } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

import { useTranslation } from 'react-i18next';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Alert, Button, Input, InputNumber, Select, Space, Spin } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createClientCorrelationToken,
  runtimeExecutionsApi,
  workflowApi,
  type PlatformJsonValue,
  type TriggerWorkflowExecutionRequest,
  type WorkflowProductionRelease
} from '@keeco/shared/api';
import { useRuntimeExecution } from '@keeco/shared/hooks';
import { useCurrentUser } from '@keeco/shared/auth';
import type { ValueSchema, WorkflowSpec } from '@keeco/shared/agent-lifecycle';

interface RunIntent {
  request: TriggerWorkflowExecutionRequest;
  executionId?: string;
}

const terminal = new Set(['succeeded', 'failed', 'cancelled', 'dead_letter']);
const fieldLabel = (name: string) =>
  ['question', 'prompt', 'message', 'query', 'text', 'input'].includes(name) ? '本次请求' : name;

/** Start an immutable published version, then hand off to its real Session.
 * A lost response reuses the same persisted delivery key and exact payload. */
export function WorkflowReleaseRun({
  release,
  onSessionOpened
}: {
  release: WorkflowProductionRelease;
  onSessionOpened?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const viewer = useCurrentUser();
  return viewer ? (
    <WorkflowReleaseRunForViewer
      key={`${viewer.id}:${release.id}`}
      release={release}
      viewerId={viewer.id}
      onSessionOpened={onSessionOpened}
    />
  ) : (
    <Spin />
  );
}

function WorkflowReleaseRunForViewer({
  release,
  viewerId,
  onSessionOpened
}: {
  release: WorkflowProductionRelease;
  viewerId: string;
  onSessionOpened?: (() => void) | undefined;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const storageKey = `workflow-release-run:${viewerId}:${release.workflowId}:${release.id}`;
  const [spec, setSpec] = useState<WorkflowSpec>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<string, string | number | boolean | undefined>>({});
  const [triggerId, setTriggerId] = useState<string>();
  const [intent, setIntent] = useState<RunIntent | undefined>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as RunIntent | null;
      if (saved && saved.request.runtimeRevisionId === release.runtimeRevisionId) return saved;
    } catch {
      /* An unavailable local draft is not an execution fact. */
    }
    return undefined;
  });
  const sending = useRef(false);
  const active = useRef(true);
  const openedSession = useRef<string | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    let current = true;
    void workflowApi
      .getProductionRevision(release.workflowId, release.revisionId)
      .then((revision) => {
        if (!current) return;
        if (
          revision.id !== release.revisionId ||
          revision.workflowId !== release.workflowId ||
          revision.digest !== release.revisionDigest
        )
          throw new Error('发布内容不一致');
        setSpec(revision.canonicalSpec);
      })
      .catch(() => {
        if (current) setError('无法读取此版本，请关闭后重试。');
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      active.current = false;
    };
  }, [release.workflowId, release.revisionId, release.revisionDigest]);

  const execution = useRuntimeExecution(intent?.executionId, {
    refetchInterval: (query) =>
      query.state.data?.sessionId || terminal.has(query.state.data?.status ?? '') ? false : 1000
  });
  const sessionId = execution.data?.sessionId;
  useEffect(() => {
    if (!sessionId || openedSession.current === sessionId) return;
    openedSession.current = sessionId;
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* Keep the accepted execution for recovery. */
    }
    // Close the source window's portal before navigating. Otherwise clicking
    // its retained dialog can reactivate the workflow over the new Session.
    onSessionOpened?.();
    navigate(`/session/${encodeURIComponent(sessionId)}`);
  }, [navigate, sessionId, storageKey, onSessionOpened]);

  const triggers = spec?.triggerContract.triggers.filter((entry) => entry.kind === 'manual') ?? [];
  const trigger = intent
    ? triggers.find((entry) => entry.id === intent.request.triggerId)
    : (triggers.find((entry) => entry.id === triggerId) ?? triggers[0]);
  const schemaName = trigger?.inputSchemaRef?.match(/^#\/schemas\/([^/]+)$/)?.[1];
  const schema = spec?.graph.schemas.find((entry) => entry.name === schemaName)?.schema;
  const fields =
    schema?.type === 'object'
      ? schema.properties.map((property) => ({
          ...property,
          required: schema.required.includes(property.name)
        }))
      : schema
        ? [{ name: 'input', schema, required: true }]
        : [];

  function displayedValue(name: string) {
    if (!intent) return values[name];
    const payload = intent.request.payload;
    const value =
      schema?.type === 'object' && payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload[name]
        : payload;
    return value !== null && typeof value === 'object'
      ? JSON.stringify(value)
      : (value ?? undefined);
  }

  function persist(next: RunIntent) {
    // Refuse to send if we cannot retain the key needed for a safe retry.
    sessionStorage.setItem(storageKey, JSON.stringify(next));
    setIntent(next);
  }

  async function start() {
    if (sending.current || !release.runtimeRevisionId || !trigger || !schema || release.revoked)
      return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    let persisted = intent;
    try {
      let next = intent;
      if (!next) {
        const parsed: Record<string, PlatformJsonValue> = {};
        for (const field of fields) {
          const value = values[field.name];
          if (value === undefined || value === '') {
            if (field.required && field.schema.type !== 'null')
              throw new Error(
                `请填写${localizedAssetField(field.schema.presentation, 'label', i18n.language) || fieldLabel(field.name)}。`
              );
            if (field.required) parsed[field.name] = null;
            continue;
          }
          parsed[field.name] =
            field.schema.type === 'object' || field.schema.type === 'array'
              ? (JSON.parse(String(value)) as PlatformJsonValue)
              : value;
        }
        next = {
          request: {
            runtimeRevisionId: release.runtimeRevisionId,
            triggerId: trigger.id,
            kind: 'manual',
            deliveryKey: `workflow-release:${createClientCorrelationToken()}`,
            payload: schema.type === 'object' ? parsed : parsed.input!
          }
        };
        persist(next);
        persisted = next;
      }
      const result = await runtimeExecutionsApi.trigger(next.request);
      const accepted = { ...next, executionId: result.id };
      sessionStorage.setItem(storageKey, JSON.stringify(accepted));
      if (active.current) setIntent(accepted);
    } catch (cause) {
      if (active.current)
        setError(
          persisted
            ? '启动结果尚未确认。重试会核对同一次请求，不会重复启动。'
            : cause instanceof SyntaxError
              ? '结构化内容格式不正确，请检查后重试。'
              : cause instanceof Error && /^请填写/.test(cause.message)
                ? cause.message
                : '暂时无法保存本次请求，请检查浏览器存储后重试。'
        );
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  }

  if (loading) return <Spin />;
  return (
    <section aria-label={interfaceCopy('运行已发布工作流')}>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {!trigger ? (
        <p>{interfaceCopy('此版本未配置手动启动入口。')}</p>
      ) : !schema ? (
        <p>{interfaceCopy('无法读取此版本的输入要求。')}</p>
      ) : (
        <Space orientation="vertical" style={{ width: '100%' }}>
          {triggers.length > 1 ? (
            <Select
              aria-label={interfaceCopy('启动入口')}
              value={trigger.id}
              disabled={!!intent}
              onChange={(id) => {
                setTriggerId(id);
                setValues({});
              }}
              options={triggers.map((entry, index) => ({
                value: entry.id,
                label: interfaceCopy('入口 {{v0}}', { v0: index + 1 })
              }))}
            />
          ) : null}
          {fields.map((field) => (
            <label key={field.name} style={{ display: 'block' }}>
              {localizedAssetField(field.schema.presentation, 'label', i18n.language) ||
                fieldLabel(field.name)}
              {field.required ? interfaceCopy('（必填）') : ''}
              {field.schema.presentation?.help ? (
                <p>{localizedAssetField(field.schema.presentation, 'help', i18n.language)}</p>
              ) : null}
              <WorkflowInput
                schema={field.schema}
                label={
                  localizedAssetField(field.schema.presentation, 'label', i18n.language) ||
                  fieldLabel(field.name)
                }
                value={displayedValue(field.name)}
                disabled={!!intent || busy}
                onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
              />
            </label>
          ))}
          {intent?.executionId ? (
            <>
              <p role="status">
                {terminal.has(execution.data?.status ?? '')
                  ? execution.data?.status === 'succeeded'
                    ? interfaceCopy('运行已结束，尚未读取到对应会话。')
                    : interfaceCopy('这次运行未能完成，请检查输入与工作流配置。')
                  : interfaceCopy('正在打开会话…')}
              </p>
              {execution.isError || terminal.has(execution.data?.status ?? '') ? (
                <Button onClick={() => void execution.refetch()}>
                  {interfaceCopy('重新读取运行状态')}
                </Button>
              ) : null}
              {terminal.has(execution.data?.status ?? '') ? (
                <Button
                  onClick={() => {
                    try {
                      sessionStorage.removeItem(storageKey);
                    } catch {
                      setError('无法清理上次启动记录，请检查浏览器存储后重试。');
                      return;
                    }
                    setIntent(undefined);
                    setError(undefined);
                  }}
                >
                  {interfaceCopy('填写新的请求')}
                </Button>
              ) : null}
            </>
          ) : (
            <PrimaryActionButton loading={busy} onClick={() => void start()}>
              {intent ? interfaceCopy('重试本次启动') : interfaceCopy('在会话中运行')}
            </PrimaryActionButton>
          )}
        </Space>
      )}
    </section>
  );
}

function WorkflowInput({
  schema,
  label,
  value,
  disabled,
  onChange
}: {
  schema: ValueSchema;
  label: string;
  value: string | number | boolean | undefined;
  disabled: boolean;
  onChange: (value: string | number | boolean | undefined) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { i18n } = useTranslation();
  const placeholder = localizedAssetField(schema.presentation, 'placeholder', i18n.language);
  if (schema.presentation?.options?.length)
    return (
      <Select
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        value={value == null ? undefined : JSON.stringify(value)}
        onChange={(key) =>
          onChange(
            schema.presentation?.options?.find((entry) => JSON.stringify(entry.value) === key)
              ?.value ?? undefined
          )
        }
        options={schema.presentation.options.map((entry) => ({
          value: JSON.stringify(entry.value),
          label: localizedAssetField(entry, 'label', i18n.language)
        }))}
      />
    );
  if (schema.type === 'boolean')
    return (
      <Select
        aria-label={label}
        value={value === undefined ? undefined : String(value)}
        disabled={disabled}
        onChange={(next) => onChange(next === 'true')}
        options={[
          { value: 'true', label: interfaceCopy('是') },
          { value: 'false', label: interfaceCopy('否') }
        ]}
      />
    );
  if (schema.type === 'integer' || schema.type === 'number')
    return (
      <InputNumber
        aria-label={label}
        value={typeof value === 'number' ? value : undefined}
        disabled={disabled}
        precision={schema.type === 'integer' ? 0 : undefined}
        onChange={(next) => onChange(next ?? undefined)}
      />
    );
  if (schema.type === 'null') return <span>{interfaceCopy('无')}</span>;
  return (
    <Input.TextArea
      aria-label={label}
      value={String(value ?? '')}
      disabled={disabled}
      autoSize={{ minRows: 2, maxRows: 8 }}
      placeholder={
        placeholder ||
        (schema.type === 'object' || schema.type === 'array'
          ? interfaceCopy('输入 JSON 内容')
          : undefined)
      }
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
