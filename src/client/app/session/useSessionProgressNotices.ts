import { localizedAssetField } from '@keeco/contracts';

import { useTranslation } from 'react-i18next';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionCreationView, SessionOptimizationView } from '@keeco/contracts';
import type { PreviewFile } from '@keeco/plugins/builtin/office/client/OfficePreview';
import { creationStateLabels } from './SessionCreationCards';
import { optimizationStateLabels } from './SessionOptimizationCards';

export type SessionProgressNotice = {
  key: string;
  title: string;
  detail: string;
  file?: PreviewFile;
  /** Semantic reminder identity; ordinary progress/version changes do not qualify. */
  attentionKey?: string;
};

const dismissalKey = (scope: string) => `keeco:session-progress-dismissed:v1:${scope}`;
function readDismissals(scope: string): Record<string, string | null> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(dismissalKey(scope)) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        ([key, token]) =>
          /^(creation|optimization|office):/.test(key) &&
          (token === null || typeof token === 'string')
      )
    );
  } catch {
    return {};
  }
}

function creationAttention(job: SessionCreationView): string | undefined {
  if (['awaiting_confirmation', 'partial'].includes(job.state) && !job.confirmation?.accepted)
    return `confirmation:${job.confirmation?.id ?? job.state}:${job.confirmation?.digest ?? ''}`;
  if (['published', 'failed', 'cancelled'].includes(job.state)) return `finished:${job.state}`;
}

function optimizationAttention(job: SessionOptimizationView): string | undefined {
  if (job.state === 'reviewing')
    return `review:${job.review?.id ?? ''}:${job.review?.digest ?? ''}`;
  if (['adopted', 'no_improvement', 'budget_exhausted', 'failed', 'cancelled'].includes(job.state))
    return `finished:${job.state}`;
}

function useJobChanges<T extends { id: string }>(
  scope: string,
  loaded: boolean,
  jobs: T[],
  onChange: (job: T, initial: boolean) => void
) {
  const baseline = useRef<{ scope: string; jobs: Map<string, string> } | undefined>(undefined);
  useEffect(() => {
    if (baseline.current?.scope !== scope) baseline.current = undefined;
    if (!loaded) return;
    const snapshots = jobs.map((job) => [job.id, JSON.stringify(job)] as const);
    if (!baseline.current) {
      baseline.current = { scope, jobs: new Map(snapshots) };
      jobs.forEach((job) => onChange(job, true));
      return;
    }
    for (let index = 0; index < jobs.length; index++) {
      const [id, snapshot] = snapshots[index]!;
      if (baseline.current.jobs.get(id) === snapshot) continue;
      baseline.current.jobs.set(id, snapshot);
      onChange(jobs[index]!, false);
    }
  }, [scope, loaded, jobs, onChange]);
}

export function useSessionProgressNotices({
  scope,
  creations,
  creationsLoaded,
  optimizations,
  optimizationsLoaded
}: {
  scope: string;
  creations: SessionCreationView[];
  creationsLoaded: boolean;
  optimizations: SessionOptimizationView[];
  optimizationsLoaded: boolean;
}) {
  const { i18n } = useTranslation();
  const initial = (scope: string) => ({
    scope,
    notices: [] as SessionProgressNotice[],
    dismissed: readDismissals(scope)
  });
  const [state, setState] = useState(() => initial(scope));
  if (state.scope !== scope) setState(initial(scope));
  useEffect(() => {
    if (state.scope !== scope) return;
    try {
      sessionStorage.setItem(dismissalKey(scope), JSON.stringify(state.dismissed));
    } catch {
      // Storage restrictions still allow dismissal for the current mounted visit.
    }
  }, [scope, state.scope, state.dismissed]);
  const add = useCallback(
    (notice: SessionProgressNotice, initial = false) => {
      setState((current) => {
        if (current.scope !== scope) return current;
        const muted = Object.hasOwn(current.dismissed, notice.key);
        const attention = notice.attentionKey ?? null;
        if (initial)
          return muted && current.dismissed[notice.key] !== attention
            ? { ...current, dismissed: { ...current.dismissed, [notice.key]: attention } }
            : current;
        const shouldShow =
          !muted ||
          current.notices.some((entry) => entry.key === notice.key) ||
          (attention !== null && attention !== current.dismissed[notice.key]);
        if (!shouldShow && attention === current.dismissed[notice.key]) return current;
        return {
          ...current,
          dismissed: muted ? { ...current.dismissed, [notice.key]: attention } : current.dismissed,
          notices: shouldShow
            ? [...current.notices.filter((entry) => entry.key !== notice.key), notice]
            : current.notices
        };
      });
    },
    [scope]
  );
  useJobChanges(scope, creationsLoaded, creations, (job, initial) => {
    if (!['agent-creator', 'skill-creator'].includes(job.command)) return;
    add(
      {
        key: `creation:${job.id}`,
        title:
          localizedAssetField(job.artifacts.at(-1), 'name', i18n.language) ||
          (job.command === 'agent-creator' ? '智能体创建' : '技能创建'),
        detail: creationStateLabels[job.state] ?? '处理中',
        attentionKey: creationAttention(job)
      },
      initial
    );
  });
  useJobChanges(scope, optimizationsLoaded, optimizations, (job, initial) =>
    add(
      {
        key: `optimization:${job.id}`,
        title: job.baseline?.name || (job.kind === 'agent' ? '智能体优化' : '技能优化'),
        detail: optimizationStateLabels[job.state],
        attentionKey: optimizationAttention(job)
      },
      initial
    )
  );
  const addOffice = useCallback(
    (file: PreviewFile) =>
      add({
        key: `office:${file.documentId}`,
        title: file.name,
        detail: '文档已生成',
        file
      }),
    [add]
  );
  const dismiss = useCallback(
    (key?: string) =>
      setState((current) =>
        current.scope !== scope
          ? current
          : {
              ...current,
              dismissed: {
                ...current.dismissed,
                ...Object.fromEntries(
                  current.notices
                    .filter((notice) => !key || notice.key === key)
                    .map((notice) => [notice.key, notice.attentionKey ?? null])
                )
              },
              notices: key ? current.notices.filter((notice) => notice.key !== key) : []
            }
      ),
    [scope]
  );
  const notices =
    state.scope === scope
      ? state.notices.map((notice) => {
          const creation = creations.find((job) => notice.key === `creation:${job.id}`);
          const optimization = optimizations.find((job) => notice.key === `optimization:${job.id}`);
          const title = creation
            ? localizedAssetField(creation.artifacts.at(-1), 'name', i18n.language) ||
              interfaceCopy(creation.command === 'agent-creator' ? '智能体创建' : '技能创建')
            : optimization
              ? optimization.baseline?.name ||
                interfaceCopy(optimization.kind === 'agent' ? '智能体优化' : '技能优化')
              : notice.title;
          return { ...notice, title, detail: interfaceCopy(notice.detail) };
        })
      : [];
  return { notices, addOffice, dismiss };
}
