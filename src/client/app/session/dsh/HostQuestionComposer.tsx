import { useMemo, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionItemView } from '../types';
import { record } from '../callPresentation';
import { SKIPPED_QUESTION_ANSWER } from '../../genui/questionAnswer';
import { QuestionOptionPreview } from './QuestionOptionPreview';
import { QuestionComposer } from '@keeco/components/advanced/conversation/dsh/QuestionComposer';
import type {
  DraftState,
  PendingQuestion,
  QuestionCardSnapshot,
  QuestionComposerProps
} from '@keeco/components/advanced/conversation/dsh/contract';
import { zh, en } from '@keeco/components/advanced/conversation/dsh/locales';
import '@keeco/components/advanced/conversation/dsh/host.css';

/** DSH controls the flow; this boundary maps only durable identities and host I/O. */
export function HostQuestionComposer({
  questions,
  onAnswer
}: {
  questions: SessionItemView[];
  onAnswer: (answers: { item: SessionItemView; answer: string }[]) => void | Promise<void>;
}) {
  const { i18n } = useTranslation();
  const latest = useRef({ questions, onAnswer });
  latest.current = { questions, onAnswer };
  const key = questions.map((item) => item.itemId).join('|');
  const host = useMemo(() => {
    const storageKey = `keeco.question-draft:${key}`;
    let state: DraftState = { progressByRequest: {} };
    try {
      state = {
        progressByRequest: { [key]: JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') }
      };
    } catch {
      /* A broken draft never blocks the durable question. */
    }
    let card: QuestionCardSnapshot = {
      state: 'open',
      waitState: 'waiting',
      countdown: undefined,
      channel: 'rpc',
      closed: false
    };
    const listeners = new Set<() => void>();
    const notify = () => {
      for (const listener of listeners) listener();
    };
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
    const actions: QuestionComposerProps['actions'] = {
      replace(requestKey, progress) {
        state = { progressByRequest: { ...state.progressByRequest, [requestKey]: progress } };
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(progress));
        } catch {
          /* Storage unavailable: retain the live draft. */
        }
        notify();
      },
      clear(requestKey) {
        if (!(requestKey in state.progressByRequest)) return;
        const next = { ...state.progressByRequest };
        delete next[requestKey];
        state = { progressByRequest: next };
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* No persistent draft available. */
        }
        notify();
      },
      prune() {
        /* This host store belongs to this request and is disposed with its composer. */
      }
    };
    const settle = () => {
      card = { ...card, channel: 'none', closed: true };
      actions.clear(key);
      notify();
    };
    const submit = async (answers: { item: SessionItemView; answer: string }[]) => {
      try {
        await latest.current.onAnswer(answers);
      } catch (cause) {
        if (cause instanceof Error && cause.message === 'stale')
          throw new Error(interfaceCopy('这项确认已失效，任务可能已经结束。请刷新会话后继续。'), {
            cause
          });
        if (cause instanceof Error && cause.message === 'conflict')
          throw new Error(interfaceCopy('这项确认的状态已变更，请刷新后查看最新结果。'), { cause });
        throw cause;
      }
    };
    const pending: PendingQuestion = {
      key,
      questions: latest.current.questions.map((item) => {
        const payload = record(item.payload) ?? {};
        return {
          id: item.itemId,
          question:
            typeof payload.question === 'string' ? payload.question : interfaceCopy('需要你的补充'),
          ...(typeof payload.reason === 'string' ? { detail: payload.reason } : {}),
          multiSelect: payload.multiSelect === true,
          options: Array.isArray(payload.options)
            ? payload.options.flatMap((option) => {
                if (typeof option === 'string') return [{ label: option }];
                const value = record(option);
                return typeof value?.label === 'string'
                  ? [
                      {
                        label: value.label,
                        ...(typeof value.imageAttachmentId === 'string'
                          ? {
                              preview: (
                                <QuestionOptionPreview attachmentId={value.imageAttachmentId} />
                              )
                            }
                          : {}),
                        ...(typeof value.description === 'string'
                          ? { description: value.description }
                          : {})
                      }
                    ]
                  : [];
              })
            : []
        };
      }),
      review: undefined,
      dismissal: 'cancel',
      snapshot: () => card,
      liveKeys: () => [key],
      takeTime() {},
      engage() {},
      holdFocus() {},
      releaseFocus() {},
      async answer(value) {
        if (card.closed) return;
        await submit(
          value.answers.map((answer) => {
            const item = latest.current.questions.find(
              (candidate) => candidate.itemId === answer.id
            );
            if (!item)
              throw new Error(
                interfaceCopy('这项确认已失效，任务可能已经结束。请刷新会话后继续。')
              );
            return {
              item,
              answer:
                [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join('\n') ||
                SKIPPED_QUESTION_ANSWER
            };
          })
        );
        settle();
      },
      async dismiss() {
        if (card.closed) return;
        await submit(
          latest.current.questions.map((item) => ({ item, answer: SKIPPED_QUESTION_ANSWER }))
        );
        settle();
      }
    };
    return {
      pending,
      actions,
      useStore<T>(selector: (value: DraftState) => T) {
        return selector(useSyncExternalStore(subscribe, () => state));
      },
      useQuestionCard<T>(_key: string, selector: (value: QuestionCardSnapshot | undefined) => T) {
        return selector(useSyncExternalStore(subscribe, () => card));
      }
    };
  }, [key]);
  const t = (name: string, values?: Record<string, string | number>) => {
    const dictionary: Record<string, string> = i18n.language.startsWith('zh') ? zh : en;
    let text =
      dictionary[name] ??
      (
        {
          submit: interfaceCopy('回答'),
          submitting: interfaceCopy('正在提交'),
          copy: interfaceCopy('复制'),
          copied: interfaceCopy('已复制')
        } as Record<string, string>
      )[name] ??
      name;
    for (const [key, value] of Object.entries(values ?? {}))
      text = text.replace(`{${key}}`, String(value));
    return text;
  };
  if (!questions.length) return null;
  return (
    <div className="sess-dsh" data-question-composer>
      <QuestionComposer
        matched={host.pending}
        t={t}
        useStore={host.useStore}
        useQuestionCard={host.useQuestionCard}
        actions={host.actions}
      />
    </div>
  );
}
