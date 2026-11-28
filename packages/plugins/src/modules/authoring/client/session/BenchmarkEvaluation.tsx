import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import type {
  EvaluationProgressView,
  EvaluationEvidenceLink,
  EvaluationEvidenceView
} from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api';
import './BenchmarkEvaluation.css';

const phases: Record<EvaluationProgressView['phase'], string> = {
  preparing: '正在准备测试',
  executing: '正在完成测试任务',
  verifying: '正在检查任务结果',
  proposing: '正在改进技能',
  completed: '本轮测试完成',
  failed: '测试未能完成',
  cancelled: '测试已停止'
};
const roles = { 'no-skill': '不使用技能', baseline: '原来的技能', candidate: '新技能' };
const resultLabel = (label: string) =>
  label
    .replace('开发评价', '改进过程中的测试')
    .replace('最终验证', '最后一轮测试')
    .replace('无 Skill 对照', '不使用技能')
    .replace('候选版本', '新技能')
    .replace('原版本', '原来的技能');
const failures: Record<string, string> = {
  evaluation_cancelled: '任务已停止，已有结果已保留。',
  evaluation_deadline_exhausted: '评测达到时间上限。',
  evaluation_trial_budget_exhausted: '当前任务的模型调用额度已用完。',
  evaluation_model_budget_exhausted: '评测的模型调用额度已用完。',
  evaluation_trial_limit: '评测任务额度已用完。',
  evaluation_interrupted_no_replay: '上次执行结果未知，已停止自动重跑。',
  evaluation_model_drift: '执行模型发生变化，结果不能继续比较。',
  evaluation_environment_drift: '执行环境发生变化，结果不能继续比较。',
  evaluation_evidence_mismatch: '证据完整性校验未通过。',
  evaluation_final_already_exposed: '最终验证题目已被使用，不能重复作为独立验证。',
  skillsbench_verifier_failed: '检查结果时出了问题，这次还不能判断技能是否通过测试。',
  skillsbench_bridge_failed: '评测环境执行异常，未获得完整结果。',
  skillsbench_source_changed: '基准源码与固定版本不一致。',
  skillsbench_image_unavailable: '固定的评测镜像不可用。',
  benchmark_disabled: '评测插件已停用。',
  optimization_budget_exhausted: '优化预算已用完。'
};
export const evaluationFailure = (code: string) =>
  failures[code] ?? '本次执行未完成，已有结果已保留。';
const duration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (ms > 0 && ms < 1000) return '不到 1 秒';
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
};

export function BenchmarkEvaluation({
  progress,
  evidence = [],
  active,
  failure,
  proposing = false
}: {
  progress?: EvaluationProgressView;
  evidence?: EvaluationEvidenceLink[];
  active: boolean;
  failure?: string;
  proposing?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [now, setNow] = useState(Date.now());
  const [selected, setSelected] = useState<EvaluationEvidenceLink>();
  const [receipt, setReceipt] = useState<EvaluationEvidenceView>();
  const [error, setError] = useState<string>();
  const running = active && progress && !progress.finishedAt;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(() => {
    let current = true;
    setReceipt(undefined);
    setError(undefined);
    if (selected) {
      void apiGet<{ evidence: EvaluationEvidenceView }>(selected.url).then(
        (result) => {
          if (current) setReceipt(result.evidence);
        },
        () => {
          if (current) setError('证据暂不可用，请检查会话权限或稍后重新打开。');
        }
      );
    }
    return () => {
      current = false;
    };
  }, [selected]);
  const interrupted = progress && !active && !progress.finishedAt;
  const code = progress?.errorCode ?? (interrupted ? failure : undefined);
  const elapsed = progress
    ? Math.max(
        0,
        (running ? now : Date.parse(progress.finishedAt ?? progress.updatedAt)) -
          Date.parse(progress.startedAt)
      )
    : 0;
  const latest = evidence.at(-1);
  const comparisons = receipt
    ? evidence.filter(
        (item) =>
          item.planDigest === receipt.planDigest &&
          item.purpose === receipt.purpose &&
          item.totalCount !== undefined &&
          item.passedCount !== undefined
      )
    : [];

  return (
    <section className="sess-benchmark" aria-label={interfaceCopy('评测过程与证据')}>
      {progress ? (
        <>
          <StatusNotice as="p" tone="loading" role="status">
            <strong>
              {proposing
                ? interfaceCopy('正在改进技能')
                : interrupted
                  ? interfaceCopy('测试已中断')
                  : phases[progress.phase]}
            </strong>
          </StatusNotice>
          <p className="sess-benchmark-muted">
            {progress.purpose === 'final'
              ? interfaceCopy('最后一轮测试')
              : interfaceCopy('改进过程中的测试')}{' '}
            · {roles[progress.role]}
          </p>
          {progress.total > 0 && (
            <>
              <progress
                aria-label={interfaceCopy('本轮测试进度')}
                max={progress.total}
                value={progress.completed}
              />
              <p>
                {interfaceCopy('已完成 ')}
                {progress.completed}/{progress.total}
                {interfaceCopy(' 次测试 · 用时 ')}
                {duration(elapsed)}
                {interrupted ? interfaceCopy('（截至中断前）') : ''}
              </p>
            </>
          )}
          {progress.total === 0 && (
            <p>
              {interfaceCopy('用时 ')}
              {duration(elapsed)}
              {interrupted ? interfaceCopy('（截至中断前）') : ''}
            </p>
          )}
          {progress.phase === 'completed' && progress.passed !== undefined && (
            <p>
              {progress.passed
                ? interfaceCopy('本轮结果达到测试要求。')
                : interfaceCopy('本轮结果还未达到测试要求，可以查看结果后继续改进。')}
            </p>
          )}
          {code && (
            <StatusNotice as="p" tone="error" className="sess-benchmark-failure">
              {evaluationFailure(code)}
            </StatusNotice>
          )}
          {code && (
            <Disclosure>
              <Disclosure.Summary>{interfaceCopy('问题详情')}</Disclosure.Summary>
              {progress.stoppedAtPhase && (
                <p>
                  {interfaceCopy('停止环节：')}
                  {phases[progress.stoppedAtPhase]}
                </p>
              )}
              <p>
                {interfaceCopy('原因代码：')}
                {code}
              </p>
              {progress.taskKey && (
                <p>
                  {interfaceCopy('任务编号：')}
                  {progress.taskKey}
                </p>
              )}
            </Disclosure>
          )}
        </>
      ) : null}
      {latest && (
        <div className="sess-benchmark-evidence">
          <Button color="primary" onClick={() => setSelected(latest)}>
            {interfaceCopy('查看测试结果')}
          </Button>
        </div>
      )}
      {evidence.length > 1 && (
        <Disclosure>
          <Disclosure.Summary>
            {interfaceCopy('此前的测试（')}
            {evidence.length - 1}）
          </Disclosure.Summary>
          <div className="sess-benchmark-evidence">
            {evidence.slice(0, -1).map((item) => (
              <Button color="primary" key={item.id} onClick={() => setSelected(item)}>
                {resultLabel(item.label)}
              </Button>
            ))}
          </div>
        </Disclosure>
      )}
      <Modal
        open={Boolean(selected)}
        title={interfaceCopy('测试结果')}
        overlaySize="wide"
        footer={null}
        onCancel={() => setSelected(undefined)}
      >
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        ) : !receipt || receipt.id !== selected?.id ? (
          <ContentState busy title={interfaceCopy('正在读取测试结果…')} />
        ) : (
          <div className="sess-benchmark-receipt">
            <p className="sess-benchmark-muted">{resultLabel(selected?.label ?? '')}</p>
            <h3>
              {receipt.passed
                ? interfaceCopy('这轮测试达到要求')
                : interfaceCopy('这轮测试还需要改进')}
            </h3>
            <div className="sess-benchmark-overview">
              <div>
                <strong>
                  {receipt.trials.filter((t) => t.passed).length}
                  <small> / {receipt.trials.length}</small>
                </strong>
                <span>{interfaceCopy('通过的测试次数')}</span>
              </div>
              <div>
                <strong>
                  {duration(receipt.trials.reduce((total, t) => total + t.latencyMs, 0))}
                </strong>
                <span>{interfaceCopy('任务执行总用时')}</span>
              </div>
            </div>
            <p>
              {interfaceCopy('测试内容：')}
              {receipt.name}
            </p>
            <p className="sess-benchmark-muted">
              {interfaceCopy('每次任务单独检查，重复测试也计入次数。结论仅适用于这组测试。')}
            </p>
            {comparisons.length > 1 && (
              <>
                <h4>{interfaceCopy('同一组任务的表现')}</h4>
                <table className="sess-benchmark-comparison">
                  <thead>
                    <tr>
                      <th>{interfaceCopy('测试对象')}</th>
                      <th>{interfaceCopy('通过次数')}</th>
                      <th>{interfaceCopy('结果')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparisons.map((item) => (
                      <tr
                        key={item.id}
                        aria-current={item.id === selected?.id ? 'true' : undefined}
                      >
                        <td>
                          <Button color="primary" onClick={() => setSelected(item)}>
                            {resultLabel(item.label).split(' · ').slice(1).join(' · ') ||
                              resultLabel(item.label)}
                          </Button>
                        </td>
                        <td>
                          {item.passedCount} / {item.totalCount}
                        </td>
                        <td>
                          {item.passed ? interfaceCopy('达到要求') : interfaceCopy('未达到要求')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <h4>{interfaceCopy('每项任务的结果')}</h4>
            <p className="sess-benchmark-muted">
              {interfaceCopy('当前测试未提供任务说明；原始编号可在技术记录中查看。')}
            </p>
            <ol className="sess-benchmark-tasks">
              {receipt.trials.map((trial, index) => (
                <li key={trial.id}>
                  <span>
                    {interfaceCopy('测试任务 ')}
                    {index + 1}
                  </span>
                  <strong data-passed={trial.passed}>
                    {trial.passed ? interfaceCopy('通过') : interfaceCopy('未通过')}
                  </strong>
                  <span>{duration(trial.latencyMs)}</span>
                </li>
              ))}
            </ol>
            <Disclosure className="sess-benchmark-technical">
              <Disclosure.Summary>{interfaceCopy('技术记录与原始证据')}</Disclosure.Summary>
              <p>
                {interfaceCopy('基准得分：')}
                {(receipt.score * 100).toFixed(1)}
                {interfaceCopy(' / 100。此分数按基准规则计算，不等于任务通过率。')}
              </p>
              <p>
                {interfaceCopy(
                  '回执内容校验通过。以下文件摘要记录生成时的内容，未重新核验原始文件。'
                )}
              </p>
              <dl>
                <dt>{interfaceCopy('证据 ID')}</dt>
                <dd>{receipt.id}</dd>
                <dt>{interfaceCopy('插件版本')}</dt>
                <dd>
                  {receipt.plugin} · {receipt.version}
                </dd>
                <dt>{interfaceCopy('代码摘要')}</dt>
                <dd>{receipt.codeDigest}</dd>
                <dt>{interfaceCopy('执行器摘要')}</dt>
                <dd>{receipt.runnerDigest}</dd>
                <dt>{interfaceCopy('计划摘要')}</dt>
                <dd>{receipt.planDigest}</dd>
                <dt>{interfaceCopy('候选摘要')}</dt>
                <dd>{receipt.candidateDigest}</dd>
                <dt>{interfaceCopy('环境摘要')}</dt>
                <dd>{receipt.environmentDigest}</dd>
                <dt>{interfaceCopy('回执摘要')}</dt>
                <dd>{receipt.digest}</dd>
              </dl>
              {receipt.trials.map((trial, index) => (
                <Disclosure key={trial.id}>
                  <Disclosure.Summary>
                    {interfaceCopy('测试任务 ')}
                    {index + 1} · {trial.taskKey}
                    {interfaceCopy(' · 第 ')}
                    {trial.repeat + 1}
                    {interfaceCopy(' 次')}
                  </Disclosure.Summary>
                  <p>
                    {interfaceCopy('原始得分：')}
                    {trial.reward} · {trial.totalTokens} tokens · {trial.runtime}
                  </p>
                  <p>
                    {interfaceCopy('模型指纹：')}
                    {trial.modelFingerprint}
                  </p>
                  {Object.entries(trial.environment ?? {}).map(([key, value]) => (
                    <p key={key}>
                      {key}：{value}
                    </p>
                  ))}
                  {trial.checks.length > 0 && (
                    <p>
                      {interfaceCopy('检查记录：')}
                      {trial.checks.join('、')}
                    </p>
                  )}
                  <ul>
                    {trial.artifacts.map((file, i) => (
                      <li key={`${file.digest}-${i}`}>
                        {file.name} · {file.bytes}
                        {interfaceCopy(' 字节 ')}
                        <code>{file.digest}</code>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              ))}
              <p>{interfaceCopy('基准提供方的适用说明')}</p>
              <ul>
                {receipt.limitations.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </Disclosure>
          </div>
        )}
      </Modal>
    </section>
  );
}
