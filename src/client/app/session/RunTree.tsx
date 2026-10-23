import { localizedText } from '@keeco/contracts';
import { localizedAsset, assetLocalizationSchema } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
/** Durable call facts presented as quiet summaries and bounded execution cards. */
import { useState, type JSX } from 'react';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import type { SessionItemView } from './types';
import {
  presentCall,
  officeTargetName,
  formatCallValue,
  record,
  externalActivityName,
  hasPendingApproval,
  parallelDelegations
} from './callPresentation';
import { callFile, callOutputText } from './callFilePresentation';
import ToolSummaryRow from './tool-presentation/ToolSummaryRow';
import ToolResult from './tool-presentation/ToolResult';
import ToolFileLink from './tool-presentation/ToolFileLink';
import A2uiSurface from '@keeco/components/advanced/genui/A2uiSurface';
import './tool-presentation/tool.css';

interface RunTreeProps {
  item: SessionItemView;
  children?: readonly SessionItemView[];
  descendants?: readonly SessionItemView[];
  /** Sub-tasks running side by side; only their steps branch off the baseline. */
  parallel?: ReadonlySet<string>;
  onOpenArtifact?: (resourceId: string, versionRef: string) => void;
}

export default function RunTree({
  item,
  children = [],
  descendants = [],
  parallel,
  onOpenArtifact
}: RunTreeProps): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const { i18n } = useTranslation();
  const view = presentCall(item.payload, i18n.language);
  const enterpriseProvided = record(item.payload)?.enterpriseProvided === true;
  const file = callFile(item, descendants);
  const subject = file?.name ?? view.subject ?? officeTargetName(item, descendants);
  if (view.role === 'internal') return null;
  if (
    view.role === 'skill-context' ||
    view.identity === 'skill.read' ||
    view.identity === 'skills-admin.get_skill_revision'
  ) {
    const receipt = record(view.technical);
    const parameters = record(receipt?.parameters);
    const args = record(parameters?.arguments) ?? parameters;
    const snapshotText = assetLocalizationSchema.safeParse(view.activity ?? receipt);
    const name =
      (snapshotText.success
        ? localizedAsset(snapshotText.data, i18n.language || 'zh-CN').name
        : '') ||
      view.activity?.name ||
      receipt?.skillName ||
      receipt?.name;
    const path = args?.path ?? args?.filePath ?? receipt?.skillPath ?? receipt?.entryPath;
    const status =
      view.status === 'succeeded'
        ? view.role === 'skill-context'
          ? '已加载技能'
          : '已读取技能'
        : view.status === 'running'
          ? '正在读取技能'
          : `读取技能：${view.statusLabel}`;
    const snapshot = view.activity?.skillSnapshot;
    if (view.role === 'skill-context')
      return (
        <div className="sess-tool-call" aria-label="本轮技能">
          <ToolSummaryRow
            enterpriseProvided={enterpriseProvided}
            label={`${status}${typeof name === 'string' ? `：${name}` : ''}`}
            category="read"
            running={false}
            open={expanded}
            onToggle={() => setExpanded(!expanded)}
          >
            {status}
            {typeof name === 'string' ? `：${name}` : ''}
          </ToolSummaryRow>
          {expanded ? (
            <div className="sess-tool-content">
              {view.activity?.description ? (
                <p className="sess-notice-item">
                  相关流程：{localizedText(view.activity.description, i18n.language)}
                </p>
              ) : null}
              {snapshot ? (
                <dl aria-label="技能生效快照">
                  <dt>生效范围</dt>
                  <dd>本次运行固定版本</dd>
                  <dt>版本</dt>
                  <dd>{snapshot.revisionId}</dd>
                  <dt>载入位置</dt>
                  <dd>
                    {snapshot.placement === 'reference' ? '参考资料（不授予权限）' : '运行指令'}
                  </dd>
                  <dt>核验阶段</dt>
                  <dd>
                    {snapshot.stage === 'model-input' ? '已进入模型输入' : '已载入运行上下文'}
                  </dd>
                  <dt>内容字符数</dt>
                  <dd>{snapshot.characters}</dd>
                  <dt>内容摘要</dt>
                  <dd style={{ overflowWrap: 'anywhere' }}>{snapshot.digest}</dd>
                </dl>
              ) : (
                <p className="sess-notice-item">此历史记录未保存内容快照，无法核验加载内容。</p>
              )}
            </div>
          ) : null}
        </div>
      );
    return (
      <p className="sess-notice-item" aria-label="本轮技能">
        <EnterpriseResourceMark enterprise={enterpriseProvided} />
        {status}
        {typeof name === 'string' ? `：${name}` : ''}
        {typeof path === 'string' ? `；文件：${path}` : ''}
        {view.activity?.description ? `；相关流程：${view.activity.description}` : ''}
      </p>
    );
  }
  const payload = record(item.payload) ?? {};
  const approval = record(payload.approval);
  const pending = hasPendingApproval(item.payload);
  const byPolicy = String(approval?.decidedBy ?? '').startsWith('policy:');
  const approvalState =
    approval?.status === 'approved' && !byPolicy
      ? '已批准'
      : approval?.status === 'rejected'
        ? '已拒绝'
        : null;
  const statusLabel = pending ? '等待确认' : view.statusLabel;
  const errorText =
    view.error === null || view.error === undefined ? undefined : formatCallValue(view.error);
  const outputText = view.hasOutput ? callOutputText(view.output) : undefined;
  const inputFields = record(view.input);
  const command =
    view.category === 'command'
      ? (inputFields?.command ?? inputFields?.cmd ?? inputFields?.script)
      : undefined;
  const hasInput =
    view.input !== undefined && (!inputFields || Object.keys(inputFields).length > 0);
  const inputText =
    typeof command === 'string' ? command : hasInput ? formatCallValue(view.input) : undefined;
  const exceptional = ['failed', 'waiting', 'unknown', 'cancelled'].includes(view.status);
  return (
    <div className="sess-tool-call" data-status={view.status}>
      <ToolSummaryRow
        enterpriseProvided={enterpriseProvided && view.category !== 'model'}
        label={`${view.label}${subject ? ` · ${subject}` : ''}${view.resultSummary && view.resultSummary !== subject ? ` · ${view.resultSummary}` : ''} · ${statusLabel}${approvalState ? ` · ${approvalState}` : ''}`}
        title={errorText ?? view.label}
        category={view.category}
        running={view.status === 'running'}
        open={expanded}
        onToggle={() => setExpanded(!expanded)}
        status={exceptional ? statusLabel : (approvalState ?? undefined)}
        fileLink={file ? <ToolFileLink file={file} onOpenArtifact={onOpenArtifact} /> : undefined}
      >
        {view.label}
        {!file && subject ? <span className="sess-tool-subject"> {subject}</span> : null}
        {!subject && typeof command === 'string' ? (
          <span className="sess-tool-outcome"> {command}</span>
        ) : null}
        {view.resultSummary && view.resultSummary !== subject ? (
          <span className="sess-tool-outcome"> · {view.resultSummary}</span>
        ) : null}
      </ToolSummaryRow>
      {exceptional && errorText ? (
        <p className="sess-tool-error-summary" title={errorText}>
          {errorText.length > 180 ? `${errorText.slice(0, 180)}…` : errorText}
        </p>
      ) : null}
      {expanded ? (
        <div className="sess-tool-content">
          <p className="sess-notice-item" aria-label="调用工具">
            工具：{view.identity || '未记录工具名称'}
          </p>
          {record(payload.externalActivity)?.evidence === 'external-agent-reported' ? (
            <p className="sess-notice-item">{externalActivityName(payload)} 报告的工具活动</p>
          ) : null}
          {record(payload.externalActivity)?.evidence === 'keeco-observed' ? (
            <p className="sess-notice-item">KeeCo 已观察到的资源操作</p>
          ) : null}
          <div className="sess-tool-card">
            <section className="sess-tool-card-input" aria-label="输入">
              <pre>
                {inputText ??
                  (localizedText(view.activity?.description, i18n.language) || view.label)}
              </pre>
            </section>
            <div className="sess-tool-card-output" role="region" aria-label="执行输出" tabIndex={0}>
              {errorText !== undefined ? <ToolResult text={errorText} error /> : null}
              {view.documentFacts ? (
                <section aria-label="文档信息" className="sess-tool-file-facts">
                  {Object.entries(view.documentFacts).map(([label, value]) => (
                    <span key={label}>{label === '文件名' ? value : `${label} ${value}`}</span>
                  ))}
                </section>
              ) : null}
              {view.documentText ? <ToolResult text={view.documentText} label="文档内容" /> : null}
              {outputText !== undefined ? <ToolResult text={outputText} /> : null}
              {view.surfaceActions?.length ? (
                <section aria-label="界面操作">
                  {view.surfaceActions.map((action, index) => (
                    <p key={index} className="sess-tool-empty">
                      {action.label}
                      {action.ttlMs === undefined ? '' : ` · 有效期 ${action.ttlMs / 1000} 秒`}
                    </p>
                  ))}
                </section>
              ) : null}
              {view.surfaceStreams?.map((jsonl, index) => (
                <section key={index} aria-label="界面内容预览">
                  <div inert>
                    <A2uiSurface jsonl={jsonl} onAction={() => undefined} />
                  </div>
                </section>
              ))}
              {outputText === undefined &&
              errorText === undefined &&
              !view.documentFacts &&
              !view.surfaceStreams?.length ? (
                <p className="sess-tool-empty">
                  {pending
                    ? '等待你在输入框上方确认'
                    : view.status === 'succeeded'
                      ? '执行完成，无输出'
                      : statusLabel}
                </p>
              ) : null}
              {view.truncated ? (
                <p className="sess-tool-empty">部分调用内容已截断，已保存记录可能不完整。</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {children.length > 0 ? (
        <div
          className="sess-tool-children"
          data-branch={parallel?.has(item.itemId) || undefined}
          aria-label="子任务调用"
        >
          {children.map((child) => (
            <RunTree
              key={child.itemId}
              item={child}
              children={descendants.filter(
                (candidate) => candidate.kind === 'call' && candidate.parentItemId === child.itemId
              )}
              descendants={descendants}
              parallel={parallel}
              onOpenArtifact={onOpenArtifact}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function CallActivity({
  items,
  descendants,
  onOpenArtifact
}: {
  items: readonly SessionItemView[];
  descendants: readonly SessionItemView[];
  onOpenArtifact?: (resourceId: string, versionRef: string) => void;
}): JSX.Element {
  const parallel = parallelDelegations(descendants);
  return (
    <section className="sess-tool-activity" aria-label="执行过程">
      {items.map((item) => (
        <RunTree
          key={item.itemId}
          item={item}
          children={descendants.filter(
            (child) => child.kind === 'call' && child.parentItemId === item.itemId
          )}
          descendants={descendants}
          parallel={parallel}
          onOpenArtifact={onOpenArtifact}
        />
      ))}
    </section>
  );
}
