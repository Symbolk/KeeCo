import { useEffect, useRef, useState } from 'react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ContentState, Select } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import type { PluginPackage } from './pluginLibraryPresentation';

type SkillPackage =
  Pick<PluginPackage, 'packageId' | 'components'> | { skillId: string; revisionId: string };
const revisionKey = (detail?: SkillPackage) =>
  detail && ('packageId' in detail ? detail.packageId : detail.revisionId);
const skillComponents = (detail?: SkillPackage) =>
  detail && 'components' in detail
    ? detail.components.filter((c) => c.kind === 'agent-skill')
    : undefined;

const root = '/api/v1/standard-plugins/frameworks';
type Target = { key: string; label: string; projects: boolean };
type Project = { id: string; path: string };
type Candidate = {
  key: string;
  name: string;
  description: string;
  scope: string;
  pluginId: string | null;
  path: string;
  state: string;
  enabled: boolean;
};
const scopeLabel = (scope: string) =>
  copy(
    ({ repo: '项目', user: '用户', system: '系统', admin: '管理员' } as Record<string, string>)[
      scope
    ] ?? scope
  );
const stateLabel = (state: string) =>
  copy(
    (
      {
        installed: '已安装',
        unconfirmed: '已链接 · 请刷新或重启框架后检查',
        exported: '由 KeeCo 管理',
        updated: '有更新',
        unavailable: '无法读取',
        conflict: '同名位置已占用',
        previous: '已链接历史安装包',
        disabled: '已链接 · 框架中已停用',
        'keeco-only': '此版本依赖 KeeCo 运行环境，可在 KeeCo 会话中使用。',
        'other-version': '已链接其他版本'
      } as Record<string, string>
    )[state] ?? state
  );

export function FrameworkSkillDisclosure({
  owner,
  initiallyOpen,
  detail
}: {
  owner: string;
  initiallyOpen: boolean;
  detail?: SkillPackage | undefined;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (initiallyOpen) summary.current?.focus();
  }, [initiallyOpen]);
  return (
    <Disclosure open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <Disclosure.Summary ref={summary}>
        {copy(detail ? '链接到外部智能体' : '从外部智能体发现')}
      </Disclosure.Summary>
      {open && <FrameworkSkills owner={owner} detail={detail} />}
    </Disclosure>
  );
}

export function useSkillFrameworkTargets(owner?: string) {
  return useQuery({
    queryKey: ['skill-frameworks', owner],
    queryFn: ({ signal }) => apiGet<Target[]>(root, { signal }),
    enabled: !!owner?.startsWith('local-owner:'),
    retry: false
  });
}

export function FrameworkSkills({
  owner,
  detail
}: {
  owner: string;
  detail?: SkillPackage | undefined;
}) {
  const targets = useSkillFrameworkTargets(owner);
  const components = skillComponents(detail);
  if (components && !components.length) return null;
  if (targets.isError)
    return (
      <p role="alert">
        {targets.error.message}{' '}
        <Button onClick={() => void targets.refetch()}>{copy('重试')}</Button>
      </p>
    );
  if (!detail && targets.isPending) return <ContentState busy title={copy('正在读取目录')} />;
  if (!detail && !targets.data?.length) return <ContentState title={copy('暂无可用的外部框架')} />;
  return (
    targets.data?.map((target) => (
      <FrameworkTarget
        key={JSON.stringify([target.key, revisionKey(detail)])}
        target={target}
        owner={owner}
        detail={detail}
      />
    )) ?? null
  );
}
function FrameworkTarget({
  target,
  owner,
  detail
}: {
  target: Target;
  owner: string;
  detail?: SkillPackage | undefined;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const pick = useMutation({
    mutationFn: () => apiCommand<Project | null>(root + '/project', {}),
    onSuccess: (value) => {
      if (value) setProject(value);
    }
  });
  const packageId = detail && 'packageId' in detail ? detail.packageId : undefined;
  const origin = useQuery({
    queryKey: ['skill-origin', owner, packageId],
    enabled: !!packageId,
    queryFn: () =>
      apiGet<{
        origin: {
          framework: string;
          scope: string;
          plugin: string | null;
          path: string | null;
        } | null;
      }>(root + '/origin/' + packageId)
  });
  const source = origin.data?.origin;
  return (
    <section className="capability-detail-section">
      <h2>{detail ? target.label : copy('从 {{name}} 发现技能', { name: target.label })}</h2>
      {source?.framework === target.key && (
        <p>
          {copy('发现来源')} · {target.label} · {scopeLabel(source.scope)} {source.plugin}{' '}
          {source.path && <code>{source.path}</code>}
        </p>
      )}
      <div className="application-form">
        <span>{project ? project.path : copy('本机用户目录')}</span>
        {target.projects && (
          <Button
            type="text"
            loading={pick.isPending}
            onClick={() => (project ? setProject(null) : pick.mutate())}
          >
            {copy(project ? '切换到用户目录' : '选择项目目录')}
          </Button>
        )}
        {pick.isError && <p role="alert">{pick.error.message}</p>}
      </div>
      <FrameworkActions
        key={project?.id ?? 'user'}
        owner={owner}
        target={target}
        project={project}
        detail={detail}
      />
    </section>
  );
}
function FrameworkActions({
  target,
  owner,
  project,
  detail
}: {
  target: Target;
  owner: string;
  project: Project | null;
  detail?: SkillPackage | undefined;
}) {
  const client = useQueryClient();
  const props = { framework: target.key, ...(project ? { projectId: project.id } : {}) };
  const components = skillComponents(detail) ?? [];
  const [component, setComponent] = useState(components[0]?.id ?? '');
  const link = (action: string) => {
    if (!detail) throw new Error(copy('技能版本不可用。'));
    if ('skillId' in detail)
      return apiCommand<{ state: string }>(root + '/authored/link', {
        ...props,
        ...detail,
        action
      });
    return apiCommand<{ state: string }>(root + '/link', {
      ...props,
      packageId: detail.packageId,
      component,
      action
    });
  };
  const statusKey = ['framework-link', owner, props, revisionKey(detail), component];
  const status = useQuery({
    queryKey: statusKey,
    enabled: !!detail,
    queryFn: () => link('status'),
    retry: false
  });
  const action = useMutation({
    mutationFn: (operation: string) => link(operation),
    onSuccess: (result) => {
      client.setQueryData(statusKey, result);
      void client.invalidateQueries({ queryKey: ['registered-skill-links', owner] });
    },
    onError: () => status.refetch()
  });
  const scan = useMutation({ mutationFn: () => apiCommand<Candidate[]>(root + '/scan', props) });
  const add = useMutation({
    mutationFn: (key: string) => apiCommand(root + '/import', { ...props, key }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['plugin-installations'] }),
        client.invalidateQueries({ queryKey: ['session-store-skills'] })
      ]);
      scan.mutate();
    }
  });
  const previous = useQuery({
    enabled: !detail,
    queryKey: ['framework-previous-links', owner, props],
    queryFn: () => apiCommand<{ key: string; name: string }[]>(root + '/previous-links', props),
    retry: false
  });
  const removePrevious = useMutation({
    mutationFn: (key: string) => apiCommand(root + '/previous-links/remove', { ...props, key }),
    onSuccess: () => previous.refetch()
  });
  const state = status.data?.state;
  const error =
    action.error ??
    add.error ??
    scan.error ??
    status.error ??
    previous.error ??
    removePrevious.error;
  return (
    <div className="application-form">
      {detail ? (
        <>
          {components.length > 1 && (
            <Select
              aria-label={copy('技能')}
              value={component}
              onChange={setComponent}
              options={components.map((c) => ({ value: c.id, label: c.name }))}
            />
          )}
          <div>
            {state && state !== 'available' && (
              <span role="status">
                {state === 'installed' ? copy('已链接') : stateLabel(state)}{' '}
              </span>
            )}
            {['installed', 'disabled', 'other-version', 'previous', 'unconfirmed'].includes(
              state ?? ''
            ) ? (
              <Button loading={action.isPending} onClick={() => action.mutate('remove')}>
                {copy('移除链接')}
              </Button>
            ) : (
              <Button
                disabled={state !== 'available'}
                loading={action.isPending}
                onClick={() => action.mutate('install')}
              >
                {copy('链接到 {{name}}', { name: target.label })}
              </Button>
            )}
            {(status.isError || state === 'unconfirmed') && (
              <Button onClick={() => void status.refetch()}>{copy('重试')}</Button>
            )}
          </div>
        </>
      ) : (
        <>
          <Button disabled={add.isPending} loading={scan.isPending} onClick={() => scan.mutate()}>
            {copy('扫描 {{name}}', { name: target.label })}
          </Button>
          {previous.data?.map((link) => (
            <div key={link.key}>
              <span>{link.name}</span>
              <Button
                disabled={removePrevious.isPending}
                onClick={() => removePrevious.mutate(link.key)}
              >
                {copy('移除旧链接')}
              </Button>
            </div>
          ))}
          {scan.data?.length === 0 && <p role="status">{copy('未发现技能')}</p>}
          {scan.data && (
            <ul className="plugin-features">
              {scan.data.map((row) => (
                <li key={row.key}>
                  <strong>{row.name}</strong>
                  {row.description && <p>{row.description}</p>}
                  <span>
                    {scopeLabel(row.scope)} · {row.path}
                    {row.pluginId ? ' · ' + row.pluginId : ''}
                  </span>
                  {!row.enabled && <span>{copy('框架中已停用')}</span>}
                  {['available', 'updated'].includes(row.state) ? (
                    <Button
                      disabled={add.isPending || scan.isPending}
                      loading={add.isPending && add.variables === row.key}
                      onClick={() => add.mutate(row.key)}
                    >
                      {copy(row.state === 'updated' ? '导入新版本' : '安装到 KeeCo')}
                    </Button>
                  ) : (
                    <span>{stateLabel(row.state)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p role="alert">{error.message}</p>}
    </div>
  );
}
