/** KeeCo call facts adapted to ZCode summary and result-first tool presentation. */
import { useState, type JSX } from 'react';
import type { SessionItemView } from './types';
import {
  presentCall,
  officeTargetName,
  formatCallValue,
  record,
  hasPendingApproval,
  parallelDelegations
} from './callPresentation';
import ToolSummaryRow from './zcode/ToolSummaryRow';
import ToolResult from './zcode/ToolResult';
import A2uiSurface from './A2uiSurface';
import './zcode/tool.css';

interface RunTreeProps {
  item: SessionItemView;
  children?: readonly SessionItemView[];
  descendants?: readonly SessionItemView[];
  /** Sub-tasks running side by side; only their steps branch off the baseline. */
  parallel?: ReadonlySet<string>;
}

export default function RunTree({
  item,
  children = [],
  descendants = [],
  parallel
}: RunTreeProps): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState(false);
  const view = presentCall(item.payload);
  const subject = view.subject ?? officeTargetName(item, descendants);
  if (view.role === 'internal') return null;
  if (
    view.role === 'skill-context' ||
    view.identity === 'skill.read' ||
    view.identity === 'skills-admin.get_skill_revision'
  ) {
    const receipt = record(view.technical);
    const parameters = record(receipt?.parameters);
    const args = record(parameters?.arguments) ?? parameters;
    const name = view.activity?.name ?? receipt?.skillName ?? receipt?.name;
    const path = args?.path ?? args?.filePath ?? receipt?.skillPath ?? receipt?.entryPath;
    const status =
      view.status === 'succeeded'
        ? view.role === 'skill-context'
          ? '已加载技能'
          : '已读取技能'
        : view.status === 'running'
          ? '正在读取技能'
          : `读取技能：${view.statusLabel}`;
    return (
      <p className="sess-notice-item" aria-label="本轮技能">
        {status}
        {typeof name === 'string' ? `：${name}` : ''}
        {typeof path === 'string' ? `；文件：${path}` : ''}
        {view.activity?.description ? `；相关流程：${view.activity.description}` : ''}
      </p>
    );
  }
  const payload = record(item.payload) ?? {};
  const approval = record(payload.approval);
  // The decision itself lives in the card above the composer; here it is a state.
  const pending = hasPendingApproval(item.payload);
  const byPolicy = String(approval?.decidedBy ?? '').startsWith('policy:');
  const approvalState =
    approval?.status === 'approved' && !byPolicy
      ? '已批准'
      : approval?.status === 'rejected'
        ? '已拒绝'
        : null;
  const statusLabel = pending ? '等待确认' : view.statusLabel;
  const open = expanded;
  const errorText =
    view.error === null || view.error === undefined ? undefined : formatCallValue(view.error);
  const outputText = view.hasOutput ? formatCallValue(view.output) : undefined;
  const inputFields = record(view.input);
  const documentInput =
    ['plugin.keeco-office', 'session.office'].includes(String(payload.tool)) &&
    inputFields &&
    Object.values(inputFields).every((value) =>
      ['string', 'number', 'boolean'].includes(typeof value)
    )
      ? inputFields
      : undefined;
  const hasDetails =
    !!view.surfaceStreams?.length ||
    !!view.surfaceActions?.length ||
    view.activity?.description ||
    (view.input !== undefined &&
      (!record(view.input) || Object.keys(record(view.input)!).length > 0));
  const exceptional = ['failed', 'waiting', 'unknown', 'cancelled'].includes(view.status);
  return (
    <div className="sess-zcode-call" data-status={view.status}>
      <ToolSummaryRow
        label={`${view.label}${subject ? ` · ${subject}` : ''}${view.resultSummary && view.resultSummary !== subject ? ` · ${view.resultSummary}` : ''} · ${statusLabel}${approvalState ? ` · ${approvalState}` : ''}`}
        title={errorText ?? view.label}
        category={view.category}
        running={view.status === 'running'}
        open={open}
        onToggle={() => setExpanded(!expanded)}
        status={exceptional ? statusLabel : (approvalState ?? undefined)}
      >
        {view.label}
        {subject ? <span className="sess-tool-subject"> {subject}</span> : null}
        {view.resultSummary && view.resultSummary !== subject ? (
          <span className="sess-tool-outcome"> · {view.resultSummary}</span>
        ) : null}
      </ToolSummaryRow>
      {open ? (
        <div className="sess-zcode-content">
          {errorText !== undefined ? <ToolResult text={errorText} error /> : null}
          {view.documentFacts ? (
            <section aria-label="文档信息">
              <dl className="sess-document-facts">
                {Object.entries(view.documentFacts).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          {view.documentText ? (
            <section aria-label="文档内容">
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>
                {view.documentText}
              </pre>
            </section>
          ) : null}
          {outputText !== undefined ? (
            <ToolResult text={outputText} />
          ) : !view.documentFacts && errorText === undefined ? (
            <p className="sess-zcode-empty">{pending ? '等待你在输入框上方确认' : statusLabel}</p>
          ) : null}
          {hasDetails ? (
            <>
              <button
                type="button"
                className="sess-zcode-details-trigger"
                aria-expanded={details}
                onClick={() => setDetails(!details)}
              >
                {details ? '⌄' : '›'} 调用详情
              </button>
              {details ? (
                <div className="sess-zcode-details">
                  {view.surfaceActions?.length ? (
                    <section aria-label="界面操作">
                      <h3>允许的操作</h3>
                      {view.surfaceActions.map((action, index) => (
                        <p key={index} className="sess-zcode-empty">
                          {action.label}
                          {action.ttlMs === undefined
                            ? ''
                            : action.ttlMs % 60000 === 0
                              ? ` · 有效期 ${action.ttlMs / 60000} 分钟`
                              : ` · 有效期 ${action.ttlMs / 1000} 秒`}
                        </p>
                      ))}
                    </section>
                  ) : null}
                  {view.surfaceStreams?.map((jsonl, index) => (
                    <section key={index} aria-label="界面内容预览">
                      <h3>界面内容（只读预览）</h3>
                      <div inert>
                        <A2uiSurface jsonl={jsonl} onAction={() => undefined} />
                      </div>
                    </section>
                  ))}
                  {view.activity?.description ? (
                    <p className="sess-zcode-empty">{view.activity.description}</p>
                  ) : null}
                  {view.input !== undefined ? (
                    <section aria-label="输入">
                      {documentInput ? (
                        <dl className="sess-document-facts">
                          {Object.entries(documentInput).map(([label, value]) => (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>{String(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <>
                          <h3>参数</h3>
                          <pre>{formatCallValue(view.input)}</pre>
                        </>
                      )}
                    </section>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
          {view.truncated ? (
            <p className="sess-zcode-empty">部分调用内容已截断，已保存记录可能不完整。</p>
          ) : null}
        </div>
      ) : null}
      {children.length > 0 ? (
        <div
          className="sess-zcode-children"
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
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function CallActivity({
  items,
  descendants
}: {
  items: readonly SessionItemView[];
  descendants: readonly SessionItemView[];
}): JSX.Element {
  const parallel = parallelDelegations(descendants);
  return (
    <section className="sess-zcode-activity" aria-label="执行过程">
      {items.map((item) => (
        <RunTree
          key={item.itemId}
          item={item}
          children={descendants.filter(
            (child) => child.kind === 'call' && child.parentItemId === item.itemId
          )}
          descendants={descendants}
          parallel={parallel}
        />
      ))}
    </section>
  );
}
