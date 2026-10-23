import { LocalizedTextInput } from '@keeco/components/advanced/LocalizedTextInput';
import { localizedText } from '@keeco/contracts';
import { i18n } from '@keeco/shared/i18n';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { AdaptiveFormPanel } from '@keeco/components/advanced/AdaptiveFormPanel';
import { Field, type FieldRenderProps } from '@flowgram.ai/free-layout-editor';
import type {
  EnterpriseActionConfig,
  WorkflowNativeNodeKind,
  WorkflowNodeSpec
} from '@keeco/shared/agent-lifecycle';
import { Button, Input, Popconfirm, Popover, Tooltip } from '@keeco/components/basic';
import { AlertCircle, ChevronDown, ChevronRight, Copy, ShieldCheck, Trash2 } from 'lucide-react';
import {
  createContext,
  useContext,
  type ComponentType,
  type MouseEvent,
  type ReactNode
} from 'react';
import {
  formatWorkflowNodeLatency,
  workflowFailurePresentation,
  workflowNodeRuntimePresentation,
  type WorkflowNodeRuntimeState
} from '../model/workflowExecutionPresentation';
import { presentWorkflowIssue } from '../model/workflowIssuePresentation';
import type {
  WorkflowValidationIssue,
  WorkflowValidationReason
} from '../model/workflowValidation';
import {
  FailurePolicyControl,
  FixedOutputPortField,
  EnterpriseRequestInputField,
  ExtensionRequestInputField,
  InputBindingsField,
  KnowledgeRetrieveQueryField,
  MemoryReadInputField,
  MemoryWriteInputField,
  MessageReplyContentField,
  NODE_FORM_PROFILES,
  NodeConfiguration,
  OutputPortsField,
  SingleInputBindingField,
  WorkflowEndInputBindingField,
  type NodeFormProfile
} from './FlowgramNodeConfiguration';

interface FlowgramNodeFormProps {
  kind: WorkflowNativeNodeKind;
  title: string;
  description: string;
  icon?: ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;
}

export interface FlowgramNodeRenderState {
  id: string;
  displayName?: import('@keeco/contracts').AssetText;
  readOnly: boolean;
  selected: boolean;
  expanded: boolean;
  toggleExpand: () => void;
  inputPorts: readonly string[];
  outputPorts: readonly string[];
  issueCount: number;
  issueSummary?: string;
  issues: readonly WorkflowValidationIssue[];
  runtime?: WorkflowNodeRuntimeState;
  connectionState: 'connected' | 'disconnected';
  serialStep?: number;
  serialStepCount: number;
  onDuplicate?: () => void;
  onDelete?: () => void;
  authorizationGroup?: {
    groupId: string;
    collapsed: boolean;
    legacy?: boolean;
    onToggle: () => void;
  };
}

export const FlowgramNodeRenderContext = createContext<FlowgramNodeRenderState | null>(null);

/**
 * FlowGram best-practice interaction: the compact node is the form summary,
 * while the explicit control at the far left expands the complete form in
 * place. Form state remains owned by FlowGram even while the body is not
 * rendered.
 */
export function FlowgramNodeForm({ kind, title, icon: Icon }: FlowgramNodeFormProps) {
  const nodeRender = useContext(FlowgramNodeRenderContext);
  if (!nodeRender) {
    throw new Error('FlowgramNodeForm must render inside FlowgramNodeRenderContext');
  }
  const {
    id,
    displayName,
    readOnly,
    selected,
    expanded,
    toggleExpand,
    inputPorts,
    outputPorts,
    issueCount,
    issueSummary,
    issues,
    runtime,
    connectionState,
    serialStep,
    serialStepCount,
    onDuplicate,
    onDelete,
    authorizationGroup
  } = nodeRender;
  const isAuthorizationGroup = Boolean(authorizationGroup);
  const nodeTitle = isAuthorizationGroup
    ? '授权 SDK'
    : localizedText(displayName, i18n.language).trim() || title;
  const EffectiveIcon = isAuthorizationGroup ? ShieldCheck : Icon;
  const bodyId = `flowgram-node-form-${toDomId(id)}`;
  const profile = NODE_FORM_PROFILES[kind];
  const validationReasons = new Set<WorkflowValidationReason>(
    issues.flatMap(({ reason }) => (reason ? [reason] : []))
  );
  const runtimePresentation = runtime ? workflowNodeRuntimePresentation(runtime.status) : undefined;
  const runtimeFailure = runtime?.failureCode
    ? workflowFailurePresentation(runtime.failureCode)
    : undefined;
  const controlPortCount = Math.max(inputPorts.length, outputPorts.length);
  const compactMinHeight = Math.max(86, controlPortCount * 28 + 30);

  const handleToggle = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (authorizationGroup) authorizationGroup.onToggle();
    else toggleExpand();
  };

  const locateValidationReason = (reason: WorkflowValidationReason) => {
    const target = document
      .getElementById(bodyId)
      ?.querySelector<HTMLElement>(`[data-workflow-validation-reason="${reason}"]`);
    if (!target) return;
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const focusable = [
      'textarea:not([disabled])',
      'input:not([type="hidden"]):not([disabled])',
      '[contenteditable="true"]',
      '[role="combobox"]:not([aria-disabled="true"])',
      'button:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ]
      .map((selector) => target.querySelector<HTMLElement>(selector))
      .find((element) => element !== null);
    (focusable ?? target).focus({ preventScroll: true });
  };

  return (
    <article
      className="agent-flow-node-form"
      data-flowgram-node-form={kind}
      data-flowgram-node-expanded={String(expanded)}
      data-flowgram-node-selected={String(selected)}
      data-node-issue-count={issueCount || undefined}
      data-node-run-status={runtime?.status}
      aria-label={`${nodeTitle}节点表单`}
      style={{ minHeight: compactMinHeight }}
    >
      {onDuplicate || onDelete ? (
        <div
          className="agent-flow-node-actions"
          aria-label={`${nodeTitle}节点操作`}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {onDuplicate ? (
            <Tooltip title="复制节点（⌘ / Ctrl + D）">
              <Button
                type="text"
                size="small"
                icon={<Copy size={16} aria-hidden />}
                aria-label={`复制${nodeTitle}节点`}
                aria-keyshortcuts="Control+D Meta+D"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onDuplicate();
                }}
              />
            </Tooltip>
          ) : null}
          {onDelete ? (
            <Popconfirm
              title={`删除“${nodeTitle}”节点？`}
              description="串行前后步骤会自动衔接；分支连线会随节点移除。"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={onDelete}
            >
              <Tooltip title="删除节点（Delete）">
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<Trash2 size={16} aria-hidden />}
                  aria-label={`删除${nodeTitle}节点`}
                  aria-keyshortcuts="Delete Backspace"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                />
              </Tooltip>
            </Popconfirm>
          ) : null}
        </div>
      ) : null}
      <header className="agent-flow-node-heading">
        <span className="agent-flow-node-icon">
          {EffectiveIcon ? <EffectiveIcon size={18} aria-hidden /> : null}
        </span>
        <div className="agent-flow-node-title">
          <div className="agent-flow-node-title-line">
            <strong
              title={
                localizedText(displayName, i18n.language).trim()
                  ? `${nodeTitle} · ${title}`
                  : undefined
              }
            >
              {nodeTitle}
            </strong>
            {serialStep ? (
              <span
                className="agent-flow-node-serial-step"
                title={`串行执行第 ${serialStep} 步，共 ${serialStepCount} 步`}
                aria-label={`串行执行第 ${serialStep} 步，共 ${serialStepCount} 步`}
              >
                {serialStep} / {serialStepCount}
              </span>
            ) : connectionState === 'disconnected' ? (
              <span
                className="agent-flow-node-connection-state"
                title="当前节点不会从开始节点获得执行信号"
              >
                未接入
              </span>
            ) : null}
          </div>
          {isAuthorizationGroup ? (
            <small>UCP/DAP 安全授权 · 最小 Grant 记忆访问</small>
          ) : profile.summary !== nodeTitle ? (
            <small>{profile.summary}</small>
          ) : null}
        </div>
        <div className="agent-flow-node-heading-trailing">
          {issueCount > 0 ? (
            <span
              className="agent-flow-node-issue-badge"
              aria-label={`${issueCount} 个节点问题`}
              title={issueSummary ?? `${issueCount} 个节点问题`}
            >
              <AlertCircle size={13} aria-hidden />
              {issueCount}
            </span>
          ) : null}
        </div>
        <Button
          type="text"
          size="small"
          className="agent-flow-node-expand"
          icon={
            expanded ? (
              <ChevronDown size={15} aria-hidden />
            ) : (
              <ChevronRight size={15} aria-hidden />
            )
          }
          aria-label={
            isAuthorizationGroup
              ? authorizationGroup?.legacy
                ? '收起为授权 SDK'
                : `${authorizationGroup?.collapsed ? '展开' : '收起'}授权 SDK 详情`
              : `${expanded ? '折叠' : '展开'}${nodeTitle}节点`
          }
          aria-expanded={isAuthorizationGroup ? !authorizationGroup?.collapsed : expanded}
          aria-controls={bodyId}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={handleToggle}
        />
      </header>

      {isAuthorizationGroup ? <AuthorizationGroupSummary readOnly={readOnly} /> : null}

      {!isAuthorizationGroup && runtime && runtimePresentation ? (
        <div
          className="agent-flow-node-runtime-status"
          role="status"
          aria-label={`${nodeTitle}节点试运行结果`}
          aria-live="polite"
        >
          <Popover
            placement="bottomLeft"
            trigger="click"
            destroyOnHidden
            content={<NodeRuntimeDetails title={nodeTitle} runtime={runtime} />}
          >
            <ControlButton
              htmlType="button"
              className={`agent-flow-node-runtime ${runtimePresentation.tone}`}
              aria-label={`查看${nodeTitle}节点运行详情`}
              onMouseDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <span className="agent-flow-node-runtime-dot" aria-hidden />
              <strong>{runtimePresentation.label}</strong>
              {runtime.attemptNumber > 1 ? <span>第 {runtime.attemptNumber} 次</span> : null}
              {typeof runtime.latencyMillis === 'number' ? (
                <span>{formatWorkflowNodeLatency(runtime.latencyMillis)}</span>
              ) : null}
              {runtimeFailure ? (
                <span
                  className="agent-flow-node-runtime-reason"
                  title={`失败码：${runtime.failureCode}`}
                >
                  {runtimeFailure.title}
                </span>
              ) : null}
              <ChevronRight size={12} className="agent-flow-node-runtime-more" aria-hidden />
            </ControlButton>
          </Popover>
        </div>
      ) : null}

      {!isAuthorizationGroup && expanded ? (
        <AdaptiveFormPanel title={`${nodeTitle}节点配置`} onClose={toggleExpand}>
          <div
            id={bodyId}
            className="agent-flow-node-interactive"
            data-flowgram-node-interactive
            data-flowgram-node-form-body
            role="region"
            aria-label={`${nodeTitle}节点配置`}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            <Field<import('@keeco/contracts').AssetText | undefined>
              name="displayName"
              render={({
                field
              }: FieldRenderProps<import('@keeco/contracts').AssetText | undefined>) => (
                <label className="agent-flow-node-name-field">
                  <span className="agent-flow-node-field-label">
                    <span>步骤名称</span>
                  </span>
                  <LocalizedTextInput
                    label="步骤名称"
                    value={field.value}
                    maxLength={80}
                    disabled={readOnly}
                    onChange={field.onChange}
                  />
                </label>
              )}
            />
            <NodeValidationIssues kind={kind} issues={issues} onLocate={locateValidationReason} />
            {profile.configTitle ? (
              <NodeFormSection configuration>
                <NodeConfiguration
                  kind={kind}
                  nodeId={id}
                  validationReasons={validationReasons}
                  advanced={<NodeDataSettings kind={kind} nodeId={id} profile={profile} compact />}
                />
              </NodeFormSection>
            ) : (
              <NodeDataSettings kind={kind} nodeId={id} profile={profile} />
            )}
          </div>
        </AdaptiveFormPanel>
      ) : null}

      <footer className="agent-flow-node-meta">
        <span className="agent-flow-node-port-summary">
          <Field<WorkflowNodeSpec['inputs']>
            name="inputs"
            render={({ field }: FieldRenderProps<WorkflowNodeSpec['inputs']>) => (
              <span>{field.value?.length ?? 0} 输入</span>
            )}
          />
          <Field<WorkflowNodeSpec['outputs']>
            name="outputs"
            render={({ field }: FieldRenderProps<WorkflowNodeSpec['outputs']>) => (
              <span>{field.value?.length ?? 0} 输出</span>
            )}
          />
        </span>
      </footer>
    </article>
  );
}

function AuthorizationGroupSummary({ readOnly }: { readOnly: boolean }) {
  return (
    <Field<WorkflowNodeSpec['inputs']>
      name="inputs"
      render={({ field }: FieldRenderProps<WorkflowNodeSpec['inputs']>) => {
        const request = field.value.find(({ name }) => name === 'request');
        const values = authorizationRequestValues(request?.expression);
        const update = (name: 'message' | 'sources' | 'maxRecords', raw: string) => {
          field.onChange(updateAuthorizationRequest(field.value, name, raw));
        };
        return (
          <section className="agent-authorization-group-summary" aria-label="授权 SDK 配置">
            <div className="agent-authorization-group-policy">
              <strong>审批策略</strong>
              <span>敏感数据需要当前登录用户确认；超时 1 小时自动拒绝。</span>
            </div>
            <label>
              <span>查询内容</span>
              <Input
                size="small"
                value={values.message}
                disabled={readOnly}
                placeholder="输入内容，或 {{上游节点.字段}}"
                aria-label="授权 SDK 查询内容"
                status={values.message.trim() ? undefined : 'error'}
                onChange={(event) => update('message', event.target.value)}
              />
              {!values.message.trim() ? <small>请绑定或填写需要授权访问的查询内容。</small> : null}
            </label>
            <label>
              <span>记忆来源</span>
              <Input
                size="small"
                value={values.sources}
                disabled={readOnly}
                placeholder="qwen（多个来源以逗号分隔）"
                aria-label="授权 SDK 记忆来源"
                onChange={(event) => update('sources', event.target.value)}
              />
            </label>
            <label>
              <span>最大返回条数</span>
              <Input
                size="small"
                inputMode="numeric"
                value={values.maxRecords}
                disabled={readOnly}
                placeholder="由策略决定"
                aria-label="授权 SDK 最大返回条数"
                onChange={(event) => update('maxRecords', event.target.value)}
              />
            </label>
          </section>
        );
      }}
    />
  );
}

function authorizationRequestValues(
  expression: WorkflowNodeSpec['inputs'][number]['expression'] | undefined
) {
  const fields = expression?.kind === 'object' ? expression.object.fields : [];
  const read = (name: string) => fields.find((field) => field.name === name)?.value;
  const message = read('message');
  const sources = read('sources');
  const maxRecords = read('maxRecords');
  return {
    message:
      message?.kind === 'ref'
        ? `{{${message.ref.reference}}}`
        : message?.kind === 'literal' && message.literal.value.kind === 'string'
          ? (message.literal.value.string ?? '')
          : '',
    sources:
      sources?.kind === 'array'
        ? sources.array.items
            .flatMap((item) =>
              item.kind === 'literal' && item.literal.value.kind === 'string'
                ? [item.literal.value.string ?? '']
                : []
            )
            .join(', ')
        : '',
    maxRecords:
      maxRecords?.kind === 'literal' && maxRecords.literal.value.kind === 'integer'
        ? String(maxRecords.literal.value.integer ?? '')
        : ''
  };
}

function updateAuthorizationRequest(
  inputs: WorkflowNodeSpec['inputs'],
  name: 'message' | 'sources' | 'maxRecords',
  raw: string
): WorkflowNodeSpec['inputs'] {
  const next = structuredClone(inputs);
  const index = next.findIndex(({ name: inputName }) => inputName === 'request');
  if (index < 0) return next;
  const request = next[index]!;
  const expression =
    request.expression.kind === 'object'
      ? request.expression
      : { kind: 'object' as const, object: { fields: [] } };
  const fields = expression.object.fields.filter((field) => field.name !== name);
  const normalized = raw.trim();
  if (name === 'message') {
    const binding = normalized.match(/^\{\{(.+)\}\}$/);
    fields.push({
      name,
      value: binding
        ? { kind: 'ref', ref: { reference: binding[1]!.trim() } }
        : { kind: 'literal', literal: { value: { kind: 'string', string: raw } } }
    });
  } else if (name === 'sources') {
    fields.push({
      name,
      value: {
        kind: 'array',
        array: {
          items: raw
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean)
            .map((string) => ({
              kind: 'literal' as const,
              literal: { value: { kind: 'string' as const, string } }
            }))
        }
      }
    });
  } else if (/^\d+$/.test(normalized)) {
    fields.push({
      name,
      value: {
        kind: 'literal',
        literal: { value: { kind: 'integer', integer: Number.parseInt(normalized, 10) } }
      }
    });
  }
  next[index] = { ...request, expression: { ...expression, object: { fields } } };
  return next;
}

function NodeRuntimeDetails({
  title,
  runtime
}: {
  title: string;
  runtime: WorkflowNodeRuntimeState;
}) {
  const presentation = workflowNodeRuntimePresentation(runtime.status);
  const failure = runtime.failureCode
    ? workflowFailurePresentation(runtime.failureCode)
    : undefined;
  const output = runtime.output === undefined ? undefined : readableRuntimeOutput(runtime.output);
  return (
    <section
      className="agent-flow-node-runtime-details"
      role="region"
      aria-label={`${title}节点运行详情`}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <header>
        <div>
          <strong>{title}</strong>
          <span className={presentation.tone}>{presentation.label}</span>
        </div>
        {runtime.nodeRunId ? (
          <small title={runtime.nodeRunId}>运行记录 {compactRuntimeRef(runtime.nodeRunId)}</small>
        ) : null}
      </header>
      <div className="agent-flow-node-runtime-facts">
        {runtime.attemptNumber > 1 ? <span>第 {runtime.attemptNumber} 次尝试</span> : null}
        {typeof runtime.iteration === 'number' && runtime.iteration > 0 ? (
          <span>第 {runtime.iteration + 1} 轮</span>
        ) : null}
        {typeof runtime.latencyMillis === 'number' ? (
          <span>{formatWorkflowNodeLatency(runtime.latencyMillis)}</span>
        ) : null}
      </div>
      {failure ? (
        <div className="agent-flow-node-runtime-failure">
          <strong>{failure.title}</strong>
          <span>{failure.guidance}</span>
          <code>失败码：{runtime.failureCode}</code>
          {runtime.childFailureCode ? (
            <code>子工作流失败码：{runtime.childFailureCode}</code>
          ) : null}
          {runtime.childExecutionId ? (
            <small title={runtime.childExecutionId}>
              子工作流执行：{compactRuntimeRef(runtime.childExecutionId)}
            </small>
          ) : null}
        </div>
      ) : null}
      {output !== undefined ? (
        <div className="agent-flow-node-runtime-output">
          <strong>最终输出</strong>
          <pre>{output}</pre>
        </div>
      ) : null}
      {runtime.io ? (
        <div className="agent-flow-node-runtime-io">
          <div>
            <strong>{runtime.io.redacted ? '数据已脱敏，仅保留摘要' : '运行数据摘要'}</strong>
            <small>{runtime.io.policy}</small>
          </div>
          <dl>
            {runtime.io.inputDigest ? (
              <>
                <dt>输入</dt>
                <dd title={runtime.io.inputDigest}>{compactRuntimeRef(runtime.io.inputDigest)}</dd>
              </>
            ) : null}
            {runtime.io.outputDigest ? (
              <>
                <dt>输出</dt>
                <dd title={runtime.io.outputDigest}>
                  {compactRuntimeRef(runtime.io.outputDigest)}
                </dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : output === undefined ? (
        <small className="agent-flow-node-runtime-empty">
          当前节点没有可展示的明文结果，可在执行详情中查看完整运行证据。
        </small>
      ) : null}
    </section>
  );
}

function readableRuntimeOutput(value: WorkflowNodeRuntimeState['output']): string {
  if (typeof value === 'string') return value;
  if (value && !Array.isArray(value) && typeof value === 'object') {
    for (const key of ['answer', 'output', 'content', 'text']) {
      const candidate = value[key];
      if (typeof candidate === 'string') return candidate;
    }
  }
  return JSON.stringify(value, null, 2);
}

function compactRuntimeRef(value: string): string {
  if (value.length <= 20) return value;
  return `${value.slice(0, 10)}…${value.slice(-7)}`;
}

function NodeValidationIssues({
  kind,
  issues,
  onLocate
}: {
  kind: WorkflowNativeNodeKind;
  issues: readonly WorkflowValidationIssue[];
  onLocate: (reason: WorkflowValidationReason) => void;
}) {
  if (issues.length === 0) return null;
  const actionItems = issues
    .map((issue) => ({
      issue,
      presentation: presentWorkflowIssue(issue, kind)
    }))
    .sort((left, right) => nodeIssuePriority(left.issue.code) - nodeIssuePriority(right.issue.code))
    .filter(
      ({ presentation }, index, items) =>
        items.findIndex(
          ({ presentation: candidate }) =>
            candidate.title === presentation.title && candidate.guidance === presentation.guidance
        ) === index
    );
  const visibleIssues = actionItems.slice(0, 4);
  const remaining = actionItems.length - visibleIssues.length;
  return (
    <section
      className="agent-flow-node-validation"
      role="alert"
      aria-label="节点校验问题"
      aria-live="polite"
    >
      <div className="agent-flow-node-validation-heading">
        <AlertCircle size={14} aria-hidden />
        <strong>完成这一步</strong>
        <span>{actionItems.length} 项待补全</span>
      </div>
      <ul>
        {visibleIssues.map(({ issue, presentation }) => {
          const locatable =
            issue.reason !== undefined && LOCATABLE_NODE_VALIDATION_REASONS.has(issue.reason);
          const content = (
            <>
              <strong>{presentation.title}</strong>
              <span>{presentation.guidance}</span>
            </>
          );
          return (
            <li key={`${issue.code}:${issue.path}:${issue.message}`}>
              {locatable && issue.reason ? (
                <ControlButton
                  htmlType="button"
                  className="agent-flow-node-validation-action"
                  aria-label={`处理：${presentation.title}`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onLocate(issue.reason!);
                  }}
                >
                  {content}
                  <small>去处理</small>
                </ControlButton>
              ) : (
                content
              )}
            </li>
          );
        })}
      </ul>
      {remaining > 0 ? <small>还有 {remaining} 项，可在底部“问题”入口继续查看。</small> : null}
    </section>
  );
}

const LOCATABLE_NODE_VALIDATION_REASONS: ReadonlySet<WorkflowValidationReason> = new Set([
  'prompt_template_required',
  'model_required',
  'model_input_required',
  'decision_predicate_required',
  'transform_expression_required',
  'transform_output_invalid',
  'output_result_required',
  'loop_collection_required',
  'loop_collection_invalid',
  'tool_loop_calls_required',
  'tool_loop_calls_invalid',
  'plugin_required',
  'plugin_operation_unavailable',
  'enterprise_configuration_required',
  'enterprise_input_required',
  'approval_approver_required',
  'knowledge_source_required',
  'memory_query_required',
  'memory_recall_limit_invalid',
  'memory_message_role_invalid',
  'memory_content_required',
  'message_reply_content_required',
  'join_merge_source_required'
]);

function nodeIssuePriority(code: WorkflowValidationIssue['code']) {
  if (code === 'unresolved_dependency') return 0;
  if (code === 'configuration_mismatch') return 1;
  if (
    code === 'variable_not_found' ||
    code === 'variable_out_of_scope' ||
    code === 'expression_invalid' ||
    code === 'schema_not_found' ||
    code === 'type_mismatch'
  ) {
    return 2;
  }
  return 3;
}

function NodeDataSettings(props: {
  kind: WorkflowNativeNodeKind;
  nodeId: string;
  profile: NodeFormProfile;
  compact?: boolean;
}) {
  return ENTERPRISE_ACTION_NODE_KINDS.has(props.kind) ? (
    <Field<EnterpriseActionConfig>
      name="config.enterpriseAction"
      render={({ field }: FieldRenderProps<EnterpriseActionConfig>) => (
        <NodeDataSettingsBody {...props} extension={field.value?.setupMode === 'extension'} />
      )}
    />
  ) : (
    <NodeDataSettingsBody {...props} />
  );
}

function NodeDataSettingsBody({
  kind,
  nodeId,
  profile,
  compact = false,
  extension = false
}: {
  kind: WorkflowNativeNodeKind;
  nodeId: string;
  profile: NodeFormProfile;
  compact?: boolean;
  extension?: boolean;
}) {
  const Section = compact ? NodeSettingsGroup : NodeFormSection;
  const enterpriseAction = ENTERPRISE_ACTION_NODE_KINDS.has(kind);
  const fixedInput =
    kind === 'Input' ||
    kind === 'Output' ||
    kind === 'ModelCall' ||
    kind === 'End' ||
    (enterpriseAction && !extension);
  const fixedOutput =
    kind === 'Start' ||
    kind === 'Input' ||
    kind === 'Output' ||
    kind === 'Prompt' ||
    kind === 'ModelCall' ||
    kind === 'Transform' ||
    kind === 'MemoryRead' ||
    kind === 'MessageReply' ||
    kind === 'AuthorizationProbe' ||
    (enterpriseAction && !extension);
  return (
    <>
      {profile.inputTitle ? (
        <Section
          title={compact ? '输入映射' : profile.inputTitle}
          meta={
            <Field<WorkflowNodeSpec['inputs']>
              name="inputs"
              render={({ field }: FieldRenderProps<WorkflowNodeSpec['inputs']>) => (
                <span>{field.value?.length ?? 0} 项</span>
              )}
            />
          }
        >
          {kind === 'MemoryRead' ? (
            <MemoryReadInputField />
          ) : kind === 'MemoryWrite' ? (
            <MemoryWriteInputField />
          ) : kind === 'MessageReply' ? (
            <MessageReplyContentField />
          ) : kind === 'KnowledgeRetrieve' ? (
            <KnowledgeRetrieveQueryField />
          ) : extension ? (
            <ExtensionRequestInputField nodeId={nodeId} />
          ) : enterpriseAction ? (
            <EnterpriseRequestInputField
              kind={
                kind as
                  | 'WebhookCall'
                  | 'SendEmail'
                  | 'SendMessage'
                  | 'DocumentOperation'
                  | 'SpreadsheetOperation'
              }
            />
          ) : PLUGIN_CALL_NODE_KINDS.has(kind) ? (
            <InputBindingsField
              title="操作参数"
              empty="无参数"
              addLabel="添加操作参数"
              itemLabel="操作参数"
              nameLabel="插件参数名"
              nameHint="需与所选操作的说明保持一致"
            />
          ) : kind === 'End' ? (
            <WorkflowEndInputBindingField />
          ) : fixedInput ? (
            <SingleInputBindingField title="输入" />
          ) : (
            <InputBindingsField title="输入" />
          )}
        </Section>
      ) : null}
      {profile.outputTitle ? (
        <Section
          title={compact ? '输出定义' : profile.outputTitle}
          meta={
            <Field<WorkflowNodeSpec['outputs']>
              name="outputs"
              render={({ field }: FieldRenderProps<WorkflowNodeSpec['outputs']>) => (
                <span>{field.value?.length ?? 0} 项</span>
              )}
            />
          }
        >
          {fixedOutput ? (
            <FixedOutputPortField title="输出" editable={kind === 'Transform'} />
          ) : (
            <OutputPortsField title="输出" />
          )}
        </Section>
      ) : null}
      {profile.failurePolicy ? (
        <Section title="失败处理">
          <FailurePolicyControl />
        </Section>
      ) : null}
    </>
  );
}

function NodeFormSection({
  title,
  meta,
  configuration = false,
  children
}: {
  title?: string;
  meta?: ReactNode;
  configuration?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={`agent-flow-node-section${
        configuration ? ' agent-flow-node-section--configuration' : ''
      }`}
    >
      {title ? (
        <div className="agent-flow-node-section-heading">
          <strong>{title}</strong>
          {meta ? <small>{meta}</small> : null}
        </div>
      ) : null}
      <div className="agent-flow-node-section-content">{children}</div>
    </section>
  );
}

function NodeSettingsGroup({
  title,
  meta,
  children
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="agent-flow-node-settings-group">
      <div className="agent-flow-node-settings-group-heading">
        <strong>{title}</strong>
        {meta ? <small>{meta}</small> : null}
      </div>
      <div className="agent-flow-node-settings-group-content">{children}</div>
    </section>
  );
}

function toDomId(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-');
}

const CONFIG_KEY_BY_KIND: Partial<Record<WorkflowNativeNodeKind, string>> = {
  Prompt: 'prompt',
  ModelCall: 'modelCall',
  Transform: 'transform',
  Condition: 'condition',
  Router: 'router',
  Loop: 'loop',
  Parallel: 'parallel',
  Join: 'join',
  PluginCall: 'pluginCall',
  WebhookCall: 'enterpriseAction',
  SendEmail: 'enterpriseAction',
  SendMessage: 'enterpriseAction',
  DocumentOperation: 'enterpriseAction',
  SpreadsheetOperation: 'enterpriseAction',
  KnowledgeRetrieve: 'knowledgeRetrieve',
  MemoryRead: 'memoryRead',
  MemoryWrite: 'memoryWrite',
  AgentCall: 'agentCall',
  SubWorkflow: 'subWorkflow',
  HumanApproval: 'humanApproval',
  Wait: 'wait',
  Schedule: 'schedule',
  EventReceive: 'eventReceive',
  Checkpoint: 'checkpoint',
  Compensate: 'compensate',
  ArtifactExecution: 'artifactExecution',
  ToolLoop: 'toolLoop',
  VariableAggregator: 'variableAggregator',
  IntentDetector: 'intentDetector',
  Text: 'text',
  Json: 'json',
  Batch: 'batch',
  Question: 'question'
};

const PLUGIN_CALL_NODE_KINDS: ReadonlySet<WorkflowNativeNodeKind> = new Set(['PluginCall']);

const ENTERPRISE_ACTION_NODE_KINDS: ReadonlySet<WorkflowNativeNodeKind> = new Set([
  'WebhookCall',
  'SendEmail',
  'SendMessage',
  'DocumentOperation',
  'SpreadsheetOperation'
]);

function validateConfig(kind: WorkflowNativeNodeKind, value: unknown) {
  if (!isRecord(value)) throw new Error('节点配置必须是 JSON 对象');
  const key = CONFIG_KEY_BY_KIND[kind];
  const keys = Object.keys(value);
  if (!key) {
    if (keys.length > 0) throw new Error('该节点配置必须为空对象');
    return;
  }
  if (keys.length !== 1 || keys[0] !== key || !isRecord(value[key])) {
    throw new Error(`配置必须且只能包含 ${key}`);
  }
}

function validateInputs(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        !isRecord(item) ||
        typeof item.name !== 'string' ||
        typeof item.schemaRef !== 'string' ||
        !isRecord(item.expression)
    )
  ) {
    throw new Error('输入项必须包含 name、schemaRef 和 expression');
  }
}

function validateOutputs(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        !isRecord(item) || typeof item.name !== 'string' || typeof item.schemaRef !== 'string'
    )
  ) {
    throw new Error('输出项必须包含 name 和 schemaRef');
  }
}

export function validateFlowgramNodeConfig(kind: WorkflowNativeNodeKind, value: unknown) {
  return validationMessage(() => validateConfig(kind, value));
}

export function validateFlowgramNodeInputs(value: unknown) {
  return validationMessage(() => validateInputs(value));
}

export function validateFlowgramNodeOutputs(value: unknown) {
  return validationMessage(() => validateOutputs(value));
}

function validationMessage(validate: () => void) {
  try {
    validate();
    return undefined;
  } catch (reason) {
    return reason instanceof Error ? reason.message : '节点表单数据无效';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
