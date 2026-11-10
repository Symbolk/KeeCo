import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { interactionsApi, type InteractionEventPage } from '@keeco/shared/api/interactions';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';

type Step = { key: string; title: string; status: string; at: string; reason?: string };
const statusCopy: Record<string, string> = {
  running: '等待步骤结果',
  verified: '结果已核验',
  blocked: '未执行',
  unverified: '结果未通过核验',
  unknown: '执行结果待确认'
};
const reasonCopy: Record<string, string> = {
  business_target_ambiguous: '找到多个同名目标，请在会话中修正步骤。',
  business_target_missing: '当前页面没有找到目标，请检查页面或接管操作。',
  business_page_origin_changed: '页面已跳转到其他来源，请重新确认入口。',
  business_browser_resource_changed: '浏览器资源已变化，请重新检查当前页面。',
  business_observation_truncated: '页面内容过多，暂时无法完整核验。',
  business_value_mismatch: '页面值与预期不符，请检查后继续。',
  business_interrupted: '步骤已中断，请先核对页面结果。',
  business_browser_call_failed: '浏览器调用未完成，请检查授权和连接。',
  business_action_result_unavailable: '操作结果未返回，请先核对页面，避免重复提交。'
};

export function mergeBusinessSteps(
  previous: Step[],
  events: InteractionEventPage['events']
): Step[] {
  const steps = new Map(previous.map((step) => [step.key, step]));
  for (const event of events) {
    const data = event.payload;
    if (
      data.rawType !== 'business.step' ||
      typeof data.callId !== 'string' ||
      typeof data.runId !== 'string' ||
      typeof data.title !== 'string' ||
      typeof data.status !== 'string' ||
      !Object.hasOwn(statusCopy, data.status)
    )
      continue;
    const key = `${data.runId}:${data.callId}`;
    steps.set(key, {
      key,
      title: data.title,
      status: data.status,
      at: event.at,
      ...(typeof data.reason === 'string' ? { reason: data.reason } : {})
    });
  }
  return [...steps.values()].slice(-100);
}

/** Event cursor, not an invented progress animation. Historical records never dispatch actions. */
export function InteractionOperationHistory({
  resourceId,
  active
}: {
  resourceId: string;
  active: boolean;
}) {
  useInterfaceLanguage();
  const [steps, setSteps] = useState<Step[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setSteps([]);
    setLoading(true);
    setFailed(false);
  }, [resourceId]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cursor: string | undefined;
    const poll = async () => {
      try {
        const page = await interactionsApi.events(resourceId, {
          signal: controller.signal,
          kind: 'business',
          ...(cursor ? { cursor } : {}),
          limit: 200
        });
        if (cancelled) return;
        setSteps((previous) => mergeBusinessSteps(previous, page.events));
        cursor = page.events.at(-1)?.eventId ?? cursor;
        setLoading(false);
        setFailed(false);
        timer = setTimeout(() => void poll(), page.nextCursor ? 0 : 1500);
      } catch {
        if (!cancelled) {
          setLoading(false);
          setFailed(true);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [resourceId, active, retry]);
  return (
    <section className="ix-operation-history" aria-label={interfaceCopy('操作记录')}>
      <div className="ix-operation-history-head">
        <Button variant="text" size="small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {interfaceCopy('操作记录')}
        </Button>
        {failed ? (
          <Button variant="text" size="small" onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="ix-operation-history-content">
          {failed ? <p role="alert">{interfaceCopy('操作记录读取失败')}</p> : null}
          {loading ? (
            <p role="status">{interfaceCopy('正在读取操作记录…')}</p>
          ) : !steps.length && !failed ? (
            <p>{interfaceCopy('尚无业务步骤记录')}</p>
          ) : null}
          <ol>
            {steps.map((step) => (
              <li key={step.key} data-status={step.status}>
                <div>
                  <span>{step.title}</span>
                  <time dateTime={step.at}>
                    {new Date(step.at).toLocaleTimeString(interfaceLocale(), {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit'
                    })}
                  </time>
                </div>
                <span>{interfaceCopy(statusCopy[step.status]!)}</span>
                {step.reason && reasonCopy[step.reason] ? (
                  <p>{interfaceCopy(reasonCopy[step.reason]!)}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
