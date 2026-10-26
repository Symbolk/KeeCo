import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ExternalAgentModelSource } from './ExternalAgentModelSource';
import type { AuthorizedModel } from '../../shared/api/types';
import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import type { ExternalAgentAvailability, ExternalAgentProvider } from '@keeco/contracts';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
import { nativeAgentNames } from './nativeAgentCatalog';
import type { ExternalProjectGrant } from './ExternalProjectAccess';
import { externalAgentIcons } from '../../shared/assets/logos/coding-agents';
import './ExternalAgentAccessDialog.css';

interface ExecutionPermission {
  id: string;
  description: string;
  registered?: boolean;
  canAuthorize?: boolean;
  settingsRevision?: number;
  definitionDigest: string;
}

interface ProjectConsent {
  projectId?: string;
  sessionId?: string;
  originalPath?: string | null;
  grant?: ExternalProjectGrant;
  onChange: (grant: ExternalProjectGrant | undefined) => void;
}

function projectError(error: unknown) {
  return error instanceof ApiError ? error.message : '暂时无法读取目录授权，请重试。';
}

function directoryReference(project: ProjectConsent | undefined) {
  // A resumed native session retains its original working directory.
  return project?.sessionId
    ? { sessionId: project.sessionId }
    : project?.projectId
      ? { projectId: project.projectId }
      : {};
}

/** Preparing a directory does not grant access. Both scopes require explicit consent. */
export function ExternalAgentAccessDialog({
  provider,
  agent,
  loading,
  error,
  project,
  onAuthorized,
  models = [],
  onRefresh,
  onClose
}: {
  provider: ExternalAgentProvider;
  agent: ExternalAgentAvailability | undefined;
  loading: boolean;
  error?: string;
  project?: ProjectConsent;
  onAuthorized?: () => void;
  models?: AuthorizedModel[];
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);
  const [permission, setPermission] = useState<ExecutionPermission>();
  const [permissionLoading, setPermissionLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState(project?.grant);
  const [directoryLoading, setDirectoryLoading] = useState(
    !!project?.projectId || !!project?.sessionId || !!project?.grant
  );
  const [directoryFailure, setDirectoryFailure] = useState('');
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const projectRef = useRef(project);
  projectRef.current = project;
  const initialDirectory = useRef<Promise<{ grant: ExternalProjectGrant | null }> | undefined>(
    undefined
  );
  const requiresAuthorization = agent?.state === 'authorization-required';
  const ready = !!agent?.available || requiresAuthorization;
  const name = agent?.name ?? nativeAgentNames[provider];
  const projectBase = `/api/v1/external-agents/${provider}/projects`;

  useEffect(() => {
    if (!requiresAuthorization) return;
    let active = true;
    setPermission(undefined);
    setPermissionLoading(true);
    void apiGet<{ capabilities: ExecutionPermission[] }>(
      '/api/v1/account/capability-authorizations'
    )
      .then((result) => {
        if (!active) return;
        const current = result.capabilities.find((item) => item.id === `external.${provider}.run`);
        setPermission(current);
        if (!current || current.registered === false || current.canAuthorize === false)
          setFailure('当前无法授权这项能力，请检查能力与授权设置。');
      })
      .catch(() => {
        if (active) setFailure('授权信息读取失败，请重试。');
      })
      .finally(() => {
        if (active) setPermissionLoading(false);
      });
    return () => {
      active = false;
    };
  }, [provider, requiresAuthorization, revision]);

  // Imported conversations already have a trusted host-owned directory reference.
  // Resolve it immediately instead of asking the user to click "use original directory".
  useEffect(() => {
    const current = projectRef.current;
    if (!current?.projectId && !current?.sessionId && !current?.grant) return;
    let active = true;
    initialDirectory.current ??=
      current.grant?.state === 'active'
        ? apiGet(`${projectBase}/${current.grant.id}`)
        : apiCommand(`${projectBase}/choose`, directoryReference(current));
    void initialDirectory.current
      .then((result) => {
        if (active) {
          setGrant(result.grant ?? undefined);
          if (result.grant?.state !== 'active') projectRef.current?.onChange(undefined);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setGrant(undefined);
          projectRef.current?.onChange(undefined);
          setDirectoryFailure(projectError(error));
        }
      })
      .finally(() => {
        if (active) setDirectoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectBase]);

  async function chooseDirectory() {
    if (working.current) return;
    working.current = true;
    setDirectoryLoading(true);
    setDirectoryFailure('');
    try {
      const result = await apiCommand<{ grant: ExternalProjectGrant | null }>(
        `${projectBase}/choose`,
        directoryReference(project)
      );
      if (result.grant) setGrant(result.grant);
    } catch (error) {
      setGrant(undefined);
      setDirectoryFailure(projectError(error));
    } finally {
      working.current = false;
      setDirectoryLoading(false);
    }
  }

  async function authorize() {
    if (
      working.current ||
      busy ||
      loading ||
      directoryLoading ||
      permissionLoading ||
      failure ||
      error ||
      !ready ||
      directoryFailure ||
      (project && grant?.state !== 'pending' && grant?.state !== 'active') ||
      (requiresAuthorization &&
        (!permission || permission.registered === false || permission.canAuthorize === false))
    )
      return;
    working.current = true;
    setBusy(true);
    let directorySaved = grant?.state === 'active';
    try {
      // Keep any successful scope visible if the second operation fails. Never claim atomicity.
      if (project && grant?.state === 'pending') {
        try {
          const result = await apiCommand<{ grant: ExternalProjectGrant }>(
            `${projectBase}/${grant.id}/approve`,
            {}
          );
          if (!mounted.current) return;
          setGrant(result.grant);
          project.onChange(result.grant);
          directorySaved = true;
        } catch (error) {
          setDirectoryFailure(projectError(error));
          return;
        }
      } else if (project && grant?.state === 'active') project.onChange(grant);
      if (requiresAuthorization && permission) {
        await apiCommand('/api/v1/account/capability-settings/batch', {
          enabled: true,
          items: [
            {
              capability: permission.id,
              revision: permission.settingsRevision ?? 0,
              definitionDigest: permission.definitionDigest
            }
          ]
        });
        window.dispatchEvent(new Event('keeco:authorizations-changed'));
      }
      await onRefresh();
      if (mounted.current) {
        onAuthorized?.();
        onClose();
      }
    } catch {
      setPermission(undefined);
      setFailure(
        directorySaved
          ? '目录已授权，但智能体授权未能确认。请重新检查后重试；也可以撤销目录授权。'
          : '未能确认授权结果，请重新检查后再试。'
      );
      await onRefresh();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function revokeDirectory() {
    if (!grant || working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const result = await apiCommand<{ grant: ExternalProjectGrant }>(
        `${projectBase}/${grant.id}/revoke`,
        {}
      );
      setGrant(result.grant);
      project?.onChange(undefined);
      setDirectoryFailure('');
    } catch (error) {
      setDirectoryFailure(projectError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const checking = busy || loading || permissionLoading || directoryLoading;
  const alreadyAuthorized = !requiresAuthorization && (!project || grant?.state === 'active');
  return (
    <Modal
      title={
        <span className="agent-consent-title">
          <img src={externalAgentIcons[provider]} alt="" />
          {name}
          {interfaceCopy(' 使用授权')}
        </span>
      }
      overlaySize="compact"
      centered
      open
      onCancel={() => {
        if (!busy && !directoryLoading) onClose();
      }}
      closable={!busy && !directoryLoading}
      mask={{ closable: !busy && !directoryLoading }}
      keyboard={!busy && !directoryLoading}
      footer={
        <>
          <Button type="text" disabled={checking} onClick={onClose}>
            {interfaceCopy('取消')}
          </Button>
          {(failure || error || directoryFailure || !ready) && (
            <Button
              type="text"
              disabled={checking}
              onClick={() => {
                setFailure('');
                setRevision((value) => value + 1);
                void onRefresh();
                if (
                  project &&
                  (directoryFailure || grant?.state !== 'active') &&
                  (project.projectId || project.sessionId)
                )
                  void chooseDirectory();
              }}
            >
              {interfaceCopy('重新检查')}
            </Button>
          )}
          {ready && (
            <Button
              type="text"
              color="primary"
              loading={busy}
              disabled={
                checking ||
                !!failure ||
                !!error ||
                !!directoryFailure ||
                (requiresAuthorization &&
                  (!permission ||
                    permission.canAuthorize === false ||
                    permission.registered === false)) ||
                (!!project && grant?.state !== 'pending' && grant?.state !== 'active')
              }
              onClick={() => void authorize()}
            >
              {alreadyAuthorized ? interfaceCopy('完成') : interfaceCopy('授权并继续')}
            </Button>
          )}
        </>
      }
    >
      <section className="agent-consent-section" aria-label={interfaceCopy('智能体授权范围')}>
        <h3>
          {interfaceCopy('任务执行')}
          {agent?.available ? interfaceCopy(' · 已授权') : ''}
        </h3>
        <p>
          {interfaceCopy('任务由 ')}
          {name}
          {interfaceCopy(' 的模型服务处理，可能产生费用。可随时在“能力与授权”中撤销。')}
        </p>
        {!ready && (
          <p role="status">
            {loading
              ? interfaceCopy('正在检查连接…')
              : error || agent?.message || interfaceCopy('暂未获取到连接状态，请重新检查。')}
          </p>
        )}
      </section>
      {project && (
        <section className="agent-consent-section" aria-label={interfaceCopy('本地文件夹授权范围')}>
          <h3>
            {interfaceCopy('访问本地文件夹')}
            {grant?.state === 'active' ? interfaceCopy(' · 已授权') : ''}
          </h3>
          {(grant?.path || project.originalPath) && (
            <p className="agent-consent-path">{grant?.path || project.originalPath}</p>
          )}
          <p>{interfaceCopy('仅允许当前会话读取此目录，文件修改仍需在 KeeCo 中审批。')}</p>
          {directoryLoading && <p role="status">{interfaceCopy('正在检查本地文件夹…')}</p>}
          {directoryFailure && <p role="alert">{directoryFailure}</p>}
          {grant?.state === 'active' ? (
            <Button type="text" disabled={checking} onClick={() => void revokeDirectory()}>
              {interfaceCopy('撤销目录授权')}
            </Button>
          ) : (
            !project.sessionId &&
            !project.projectId && (
              <Button type="text" disabled={checking} onClick={() => void chooseDirectory()}>
                {grant?.state === 'pending'
                  ? interfaceCopy('更换目录')
                  : interfaceCopy('选择本地文件夹')}
              </Button>
            )
          )}
          {grant?.state === 'revoked' && <p>{interfaceCopy('目录授权已撤销。')}</p>}
        </section>
      )}
      {(provider === 'deepseek-harness' ||
        provider === 'openclaw' ||
        provider === 'hermes-agent') && (
        <details
          className="agent-consent-section"
          onToggle={(event) => setModelSettingsOpen(event.currentTarget.open)}
        >
          <summary>{interfaceCopy('模型设置')}</summary>
          {modelSettingsOpen && (
            <ExternalAgentModelSource provider={provider} models={models} disabled={checking} />
          )}
        </details>
      )}
      {permissionLoading && <p role="status">{interfaceCopy('正在读取授权范围…')}</p>}
      {failure && <p role="alert">{failure}</p>}
    </Modal>
  );
}
