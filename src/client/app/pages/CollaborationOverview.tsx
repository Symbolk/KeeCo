import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  ArrowUpRight,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  CircleHelp,
  ShieldAlert,
  UserPlus
} from 'lucide-react';
import type { CollaborationRunView, MatterView } from '@keeco/shared/api';
import type { VisibleCollaborator } from './collaborationSideRail';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  collaborationOverviewProgress,
  collaborationWorkspaceReferences
} from './collaborationOverviewModel';

export interface CollaborationFocusItem {
  id: string;
  kind?: string;
  title: string;
  onSelect: () => void;
}

export function CollaborationOverview({
  collaborators,
  run,
  runScopeLabel,
  references,
  focusItems,
  matters = [],
  mattersLoading = false,
  mattersError = false,
  onCollaborators,
  onInvite,
  canInvite = true,
  onMatters,
  onOpenMatter,
  onArtifacts,
  onSources,
  onPreview
}: {
  collaborators: VisibleCollaborator[];
  run?: CollaborationRunView;
  runScopeLabel?: string;
  references: CollaborationReferenceItem[];
  focusItems: CollaborationFocusItem[];
  matters?: Array<Pick<MatterView, 'matterId' | 'title' | 'state'>>;
  mattersLoading?: boolean;
  mattersError?: boolean;
  onCollaborators: () => void;
  onInvite: () => void;
  canInvite?: boolean;
  onMatters: () => void;
  onOpenMatter?: (matterId: string) => void;
  onArtifacts: () => void;
  onSources: () => void;
  onPreview: (item: CollaborationReferenceItem) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const progress = collaborationOverviewProgress(run);
  const delivered = run?.status === 'succeeded';
  const { artifacts, sources } = collaborationWorkspaceReferences(references);
  return (
    <div className="collaboration-overview" aria-label={interfaceCopy('会话概览')}>
      {focusItems.some((item) => item.kind === 'approval') ? (
        <section className="collaboration-overview-card is-authorization">
          <header>
            <strong>
              <ShieldAlert size={16} aria-hidden />
              {interfaceCopy('待授权')}
            </strong>
          </header>
          <ul className="collaboration-overview-files">
            {focusItems
              .filter((item) => item.kind === 'approval')
              .map((item) => (
                <li key={item.id}>
                  <ControlButton htmlType="button" onClick={item.onSelect}>
                    <ShieldAlert size={15} aria-hidden />
                    <span>{item.title}</span>
                    <ChevronRight size={12} aria-hidden />
                  </ControlButton>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      <section className="collaboration-overview-card">
        <header>
          <ControlButton htmlType="button" onClick={onCollaborators}>
            {interfaceCopy('参与者 ')}
            <small>（{collaborators.length}）</small>
          </ControlButton>
          <ControlButton
            htmlType="button"
            onClick={onInvite}
            aria-label={interfaceCopy('邀请成员')}
            disabled={!canInvite}
          >
            <UserPlus size={13} aria-hidden />
            {interfaceCopy('邀请')}
          </ControlButton>
        </header>
        <ul className="collaboration-overview-people">
          {collaborators.slice(0, 4).map((person) => (
            <li key={person.id}>
              <span className={`collaboration-person-avatar is-${person.type}`} aria-hidden>
                {person.type === 'agent' ? (
                  <img src="/collaboration/keeco-ai-avatar.svg" alt="" />
                ) : (
                  person.name.slice(0, 1)
                )}
              </span>
              <span>
                <strong>{person.name}</strong>
                <small>
                  {person.pending
                    ? interfaceCopy('待加入')
                    : person.role === 'owner'
                      ? interfaceCopy('发起人')
                      : person.type === 'agent'
                        ? interfaceCopy('智能体')
                        : interfaceCopy('会话成员')}
                </small>
              </span>
            </li>
          ))}
        </ul>
        {collaborators.length > 4 ? (
          <ControlButton
            className="collaboration-overview-link"
            htmlType="button"
            onClick={onCollaborators}
          >
            {interfaceCopy('查看全部成员 ')}
            <ChevronRight size={12} aria-hidden />
          </ControlButton>
        ) : null}
      </section>
      <section className="collaboration-overview-card" data-progress-run-id={run?.runId}>
        <header>
          <strong>{interfaceCopy('工作进展')}</strong>
        </header>
        {runScopeLabel && run ? (
          <p className="collaboration-overview-task" title={run.goal.title}>
            <span>{runScopeLabel}</span>
            {run.goal.title}
          </p>
        ) : null}
        <div className="collaboration-overview-progress">
          <div
            className="collaboration-progress-ring"
            role={!delivered && progress.total ? 'progressbar' : 'status'}
            aria-label={delivered ? interfaceCopy('任务已交付') : interfaceCopy('已完成执行步骤')}
            aria-valuemin={!delivered && progress.total ? 0 : undefined}
            aria-valuemax={!delivered ? progress.total || undefined : undefined}
            aria-valuenow={!delivered && progress.total ? progress.completed : undefined}
            style={{
              background: `conic-gradient(#a58bdd ${delivered ? 360 : (progress.percent ?? 0) * 3.6}deg, #eeebf4 0deg)`
            }}
          >
            <span>
              {delivered ? (
                <Check size={19} aria-hidden />
              ) : progress.total ? (
                `${progress.completed}/${progress.total}`
              ) : (
                '—'
              )}
            </span>
          </div>
          <div>
            <strong>{progress.currentStep?.agentName || progress.label}</strong>
            <small>{progress.detail}</small>
            {progress.currentStep?.agentName ? <em>{progress.label}</em> : null}
          </div>
        </div>
      </section>
      {focusItems.some((item) => item.kind !== 'approval') ? (
        <section className="collaboration-overview-card is-attention">
          <header>
            <strong>
              {interfaceCopy('待补充信息')}{' '}
              <small>{focusItems.filter((item) => item.kind !== 'approval').length}</small>
            </strong>
          </header>
          <ul className="collaboration-overview-files">
            {focusItems
              .filter((item) => item.kind !== 'approval')
              .map((item) => (
                <li key={item.id}>
                  <ControlButton htmlType="button" onClick={item.onSelect}>
                    <CircleHelp size={15} aria-hidden />
                    <span>{item.title}</span>
                    <ChevronRight size={12} aria-hidden />
                  </ControlButton>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      <section className="collaboration-overview-card">
        <header>
          <strong>
            {interfaceCopy('关联事项 ')}
            <small>{matters.length || ''}</small>
          </strong>
          <ControlButton htmlType="button" onClick={onMatters}>
            {interfaceCopy('查看事项 ')}
            <ChevronRight size={12} aria-hidden />
          </ControlButton>
        </header>
        {mattersLoading || mattersError ? (
          <StatusNotice
            as="p"
            tone={mattersError ? 'warning' : 'loading'}
            className="collaboration-overview-empty"
          >
            {mattersError ? interfaceCopy('事项暂时无法读取') : interfaceCopy('正在读取关联事项…')}
          </StatusNotice>
        ) : matters.length ? (
          <ul className="collaboration-overview-files">
            {matters.slice(0, 2).map((matter) => (
              <li key={matter.matterId}>
                <ControlButton
                  htmlType="button"
                  onClick={() => (onOpenMatter ? onOpenMatter(matter.matterId) : onMatters())}
                >
                  <BriefcaseBusiness size={17} aria-hidden />
                  <span>
                    <strong>{matter.title}</strong>
                    <small>
                      {
                        {
                          draft: '草稿',
                          active: '进行中',
                          blocked: '受阻',
                          completed: '已验收',
                          cancelled: '已取消'
                        }[matter.state]
                      }{' '}
                      {interfaceCopy('· 目标与持续记忆')}
                    </small>
                  </span>
                  <ChevronRight size={12} aria-hidden />
                </ControlButton>
              </li>
            ))}
          </ul>
        ) : (
          <StatusNotice as="p" tone="info" className="collaboration-overview-empty">
            {interfaceCopy('需要持续跟进时，将成果整理为事项。')}
          </StatusNotice>
        )}
      </section>
      <section className="collaboration-overview-card">
        <header>
          <strong>
            {runScopeLabel ? interfaceCopy('本任务产物') : interfaceCopy('最新产物')}{' '}
            <small>{artifacts.length || ''}</small>
          </strong>
          <ControlButton htmlType="button" onClick={onArtifacts}>
            {interfaceCopy('查看全部 ')}
            <ChevronRight size={12} aria-hidden />
          </ControlButton>
        </header>
        {artifacts.length ? (
          <ul className="collaboration-overview-files">
            {artifacts
              .slice(-3)
              .reverse()
              .map((item) => (
                <li key={item.id}>
                  <ControlButton htmlType="button" onClick={() => onPreview(item)}>
                    <FileTypeIcon name={item.title} size={24} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.detail || item.summary || interfaceCopy('任务成果')}</small>
                    </span>
                    <ArrowUpRight size={12} aria-hidden />
                  </ControlButton>
                </li>
              ))}
          </ul>
        ) : (
          <StatusNotice as="p" tone="info" className="collaboration-overview-empty">
            {interfaceCopy('产物生成后会显示在这里')}
          </StatusNotice>
        )}
        {sources.length ? (
          <ControlButton
            className="collaboration-overview-link"
            htmlType="button"
            onClick={onSources}
          >
            {interfaceCopy('查看本次资料（')}
            {sources.length}）<ChevronRight size={12} aria-hidden />
          </ControlButton>
        ) : null}
      </section>
    </div>
  );
}
