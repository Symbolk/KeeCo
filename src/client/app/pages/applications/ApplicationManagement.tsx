import { ApplicationMaintenance } from './ApplicationMaintenance';
import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { applicationsApi } from '@keeco/shared/api/applications';
import type { AppDetail, AppInstallation, AppInstallationDetail } from '@keeco/contracts';
import { Button, ContentState, Disclosure } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import CapabilityAuthorizationPage from '../../permissions/CapabilityAuthorizationPage';
import { ApplicationConnections } from './ApplicationConnections';
import { CapabilityDetailHeader } from './ApplicationDetail';
import { ApplicationMark } from './ApplicationMark';
import { ApplicationInstallation, ApplicationInstall } from './ApplicationInstallation';
import { applicationKinds, hostNames, installationLabel } from './presentation';
import './ApplicationManagement.css';

export function ApplicationManagement({
  detail,
  installations,
  installationError,
  installationsLoading,
  onRefresh,
  scope,
  onDetails,
  onInstallation,
  onInstalled,
  focusPermissions = false
}: {
  detail: AppDetail | AppInstallationDetail;
  installations: AppInstallation[];
  installationError: boolean;
  installationsLoading: boolean;
  onRefresh(): void;
  scope: readonly string[];
  onDetails(): void;
  onInstallation(row: AppInstallation): void;
  onInstalled?(row: AppInstallation): void;
  focusPermissions?: boolean;
}) {
  const permissionsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusPermissions) {
      permissionsHeading.current?.scrollIntoView?.({ block: 'start' });
      permissionsHeading.current?.focus();
    }
  }, [focusPermissions]);
  const { app, version } = detail,
    definition = version.definition;
  const installation = 'installation' in detail ? detail.installation : undefined;
  const skills = definition.capabilities.filter((capability) => capability.kind === 'instruction');
  const agentCapabilities = definition.components
    .filter((component) => component.driver === 'agent-adapter')
    .flatMap((component) =>
      ['run', 'status', 'reconcile'].map(
        (operation) => `external.${component.adapter}.${operation}`
      )
    );
  const permissionsAvailable =
    definition.kind === 'builtin' &&
    // These canonical applications have an application-scoped policy in the host.
    ['keeco.todos', 'keeco.notifications', 'keeco.files', 'keeco.documents', 'keeco.data'].includes(
      definition.key
    );
  const header = (actions?: ReactNode) => (
    <CapabilityDetailHeader
      logo={<ApplicationMark appKey={definition.key} driver={definition.components[0]?.driver} />}
      name={definition.meta.name}
      summary={definition.meta.summary}
      actions={
        <>
          <Button onClick={onDetails}>{copy('查看详情')}</Button>
          {actions}
        </>
      }
    />
  );
  return (
    <article className="capability-detail application-management">
      {installation ? (
        <ApplicationInstallation
          installation={installation}
          showCapabilities={false}
          showStatus={false}
          canActivate={!version.revokedAt}
          scope={scope}
          renderHeader={header}
        />
      ) : !installationsLoading &&
        !installationError &&
        !installations.length &&
        !version.revokedAt ? (
        <ApplicationInstall
          key={version.id}
          appId={app.id}
          version={version}
          scope={scope}
          onInstalled={onInstalled ?? onInstallation}
          renderHeader={header}
        />
      ) : (
        <>
          {header()}
          {installationsLoading ? (
            <ContentState title={copy('读取安装状态')} busy />
          ) : installationError ? (
            <ContentState
              title={copy('安装状态读取失败')}
              tone="error"
              actions={<Button onClick={onRefresh}>{copy('重试')}</Button>}
            />
          ) : (
            installations.length > 0 && (
              <section className="application-section">
                <h2>{copy('选择安装')}</h2>
                <ul className="application-records">
                  {installations.map((row) => (
                    <li className="application-installation-choice" key={row.id}>
                      <span>
                        {copy(hostNames[row.target.host])} · {installationLabel(row)}
                      </span>
                      <Button onClick={() => onInstallation(row)}>{copy('管理')}</Button>
                    </li>
                  ))}
                </ul>
              </section>
            )
          )}
        </>
      )}
      {new Set(definition.components.map((component) => component.driver)).size > 1 && (
        <p>{copy('此安装中的技能和工具共享安装。停用、卸载或切换版本会同时影响它们。')}</p>
      )}
      {version.revokedAt && (
        <ContentState
          tone="error"
          title={copy('此应用版本已撤销')}
          description={copy('当前安装无法继续使用，请卸载或联系发布者。')}
        />
      )}
      {installation && (
        <ApplicationMaintenance
          key={installation.requestedVersionId}
          installation={installation}
          version={version}
          scope={scope}
        />
      )}
      {skills.length > 0 && (
        <section className="capability-detail-section" aria-label={copy('技能')}>
          <h2>
            {copy('技能')} <span className="application-section-count">{skills.length}</span>
          </h2>
          <div className="application-settings-panel">
            {skills.map((skill) => (
              <Disclosure className="application-skill" key={skill.key}>
                <Disclosure.Summary>
                  <div className="application-skill-heading">
                    <div className="application-skill-copy">
                      <h3>{skill.title}</h3>
                      <p>{skill.description}</p>
                    </div>
                    <span className="application-skill-state">
                      {copy(
                        version.revokedAt
                          ? '不可用'
                          : !installation
                            ? '未安装'
                            : installation.desiredState === 'disabled'
                              ? '已停用'
                              : installation.observedState === 'ready'
                                ? '随插件启用'
                                : '待就绪'
                      )}
                    </span>
                  </div>
                </Disclosure.Summary>
                <div className="application-skill-description">
                  <p>{skill.description}</p>
                  <p>
                    {copy(
                      '在会话中选择此技能后使用。技能提供任务指引，工具调用仍遵循各自的访问权限。'
                    )}
                  </p>
                </div>
              </Disclosure>
            ))}
          </div>
        </section>
      )}
      {installation &&
        definition.components.some((component) =>
          ['mcp', 'agent-adapter'].includes(component.driver)
        ) && (
          <ApplicationConnections
            installation={installation}
            version={version}
            scope={scope}
            showInstallationFailure={false}
          />
        )}
      <section
        className="capability-detail-section capability-permission-section"
        aria-label={copy('访问权限')}
      >
        <h2 ref={permissionsHeading} tabIndex={-1}>
          {copy('访问权限')}
        </h2>
        {permissionsAvailable ? (
          <CapabilityAuthorizationPage
            key={app.id}
            embedded
            compact
            systemScope
            applicationId={app.id}
          />
        ) : (
          <>
            {agentCapabilities.length > 0 && (
              <CapabilityAuthorizationPage
                key={`${app.id}:agents`}
                embedded
                compact
                systemScope
                capabilityIds={agentCapabilities}
              />
            )}
            {definition.components.some(
              (component) => !['skill', 'agent-adapter'].includes(component.driver)
            ) ? (
              installation ? (
                <ApplicationToolPermissions installation={installation} scope={scope} />
              ) : (
                <ContentState title={copy('安装后可管理访问权限')} />
              )
            ) : (
              !agentCapabilities.length && (
                <p>
                  {copy(
                    '此技能仅提供任务说明，无需单独授权。使用工具时，请在对应工具的设置中管理权限。'
                  )}
                </p>
              )
            )}
          </>
        )}
      </section>
      <section className="capability-detail-section" aria-label={copy('关于')}>
        <h2>{copy('关于')}</h2>
        <dl className="application-settings-panel application-about">
          <div>
            <dt>{copy('开发者')}</dt>
            <dd>{definition.meta.publisher.name}</dd>
          </div>
          <div>
            <dt>{copy('版本')}</dt>
            <dd>{definition.version}</dd>
          </div>
          <div>
            <dt>{copy('类别')}</dt>
            <dd>
              {definition.meta.categories.length
                ? definition.meta.categories.join('、')
                : copy(applicationKinds[definition.kind])}
            </dd>
          </div>
          {definition.origin && (
            <div>
              <dt>{copy('接入格式')}</dt>
              <dd>
                {definition.origin.format === 'agent-plugins'
                  ? 'Agent Plugins'
                  : definition.origin.format}{' '}
                · {definition.origin.specVersion}
              </dd>
            </div>
          )}
          <div>
            <dt>{copy('支持平台')}</dt>
            <dd>{definition.requirements.hosts.map((host) => copy(hostNames[host])).join('、')}</dd>
          </div>
          {definition.meta.publisher.homepage && (
            <div>
              <dt>{copy('开发者网站')}</dt>
              <dd>
                <a
                  href={definition.meta.publisher.homepage}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {definition.meta.publisher.homepage}
                </a>
              </dd>
            </div>
          )}
          {definition.meta.documentation && (
            <div>
              <dt>{copy('使用文档')}</dt>
              <dd>
                <a href={definition.meta.documentation} target="_blank" rel="noopener noreferrer">
                  {copy('查看使用文档')}
                </a>
              </dd>
            </div>
          )}
          {definition.meta.license && (
            <div>
              <dt>{copy('许可证')}</dt>
              <dd>{definition.meta.license}</dd>
            </div>
          )}
        </dl>
      </section>
    </article>
  );
}

/** Load the current installation's real exports before exposing their shared permission controls. */
function ApplicationToolPermissions({
  installation,
  scope
}: {
  installation: AppInstallation;
  scope: readonly string[];
}) {
  const capabilities = useQuery({
    queryKey: [...scope, 'permission-capabilities', installation.id, installation.controlRevision],
    queryFn: ({ signal }) => applicationsApi.permissionCapabilities(installation.id, signal)
  });
  if (capabilities.isPending) return <ContentState busy title={copy('读取工具权限')} />;
  if (capabilities.isError)
    return (
      <ContentState
        tone="error"
        title={copy('工具权限读取失败')}
        actions={<Button onClick={() => void capabilities.refetch()}>{copy('重试')}</Button>}
      />
    );
  const ids = capabilities.data
    .filter((capability) => capability.kind === 'action' || capability.kind === 'resource')
    .map((capability) => `app.${capability.id}`);
  if (!ids.length) return <ContentState title={copy('连接服务并选择工具后，可在此管理权限')} />;
  return (
    <CapabilityAuthorizationPage
      key={ids.join(':')}
      embedded
      compact
      systemScope
      capabilityIds={ids}
      hideUnusedHistory
      descriptions={Object.fromEntries(
        capabilities.data.map((capability) => [`app.${capability.id}`, capability.description])
      )}
    />
  );
}
