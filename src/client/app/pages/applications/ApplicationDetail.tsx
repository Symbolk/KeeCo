import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppDetail, AppInstallation, AppInstallationDetail } from '@keeco/contracts';
import { Button, ContentState } from '@keeco/components/basic';
import { Check, MessageCircle, Settings } from 'lucide-react';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { ApplicationMark } from './ApplicationMark';
import { applicationKinds, hostNames, installationLabel } from './presentation';
import './CapabilityDetail.css';

export function CapabilityDetailHeader({
  logo,
  name,
  summary,
  publisher,
  actions
}: {
  logo: ReactNode;
  name: string;
  summary: string;
  publisher?: string;
  actions: ReactNode;
}) {
  return (
    <header className="capability-detail-header">
      <div className="capability-detail-identity">
        <span className="capability-detail-logo">{logo}</span>
        <div>
          <h1>{name}</h1>
          {publisher && <p className="capability-detail-publisher">{publisher}</p>}
          <p>{summary}</p>
        </div>
      </div>
      <div className="capability-detail-actions">{actions}</div>
    </header>
  );
}

export function ApplicationDetail({
  detail,
  installations,
  statusUnknown,
  management,
  onManage,
  onDetails
}: {
  detail: AppDetail | AppInstallationDetail;
  installations: AppInstallation[];
  statusUnknown: boolean;
  management: boolean;
  onManage(): void;
  onDetails(): void;
}) {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const { version } = detail,
    definition = version.definition;
  const selected =
    'installation' in detail
      ? detail.installation
      : installations.length === 1
        ? installations[0]
        : undefined;
  const canUse =
    !statusUnknown &&
    selected?.desiredState === 'enabled' &&
    selected.observedState === 'ready' &&
    selected.effective?.versionId === version.id &&
    !version.revokedAt &&
    definition.entrypoints.some((entry) => entry.action === 'use-in-session');
  return (
    <article className="capability-detail">
      <CapabilityDetailHeader
        logo={<ApplicationMark appKey={definition.key} driver={definition.components[0]?.driver} />}
        name={definition.meta.name}
        summary={definition.meta.summary}
        publisher={management ? undefined : definition.meta.publisher.name}
        actions={
          management ? (
            <Button onClick={onDetails}>{copy('查看详情')}</Button>
          ) : (
            <>
              <Button icon={<Settings size={16} />} onClick={onManage}>
                {copy('管理')}
              </Button>
              {canUse && (
                <Button
                  type="primary"
                  icon={<MessageCircle size={16} />}
                  onClick={() =>
                    navigate('/agent', { state: { applicationInstallationId: selected.id } })
                  }
                >
                  {copy('立即试用')}
                </Button>
              )}
              {!statusUnknown && !selected && !installations.length && !version.revokedAt && (
                <Button type="primary" onClick={onManage}>
                  {copy('安装')}
                </Button>
              )}
            </>
          )
        }
      />
      {!management && (
        <>
          {version.revokedAt && (
            <ContentState
              tone="error"
              title={copy('此应用版本已撤销')}
              description={copy('当前安装无法继续使用，请卸载或联系发布者。')}
            />
          )}
          {definition.meta.description && (
            <p className="capability-detail-description">{definition.meta.description}</p>
          )}
          <section className="capability-detail-section" aria-label={copy('功能')}>
            <h2>{copy('功能')}</h2>
            <ul className="capability-feature-list">
              {(expanded ? definition.capabilities : definition.capabilities.slice(0, 4)).map(
                (capability) => (
                  <li key={capability.key}>
                    <Check size={18} aria-hidden />
                    <div>
                      <h3>
                        {capability.kind === 'discovery'
                          ? copy('连接后发现功能')
                          : capability.title}
                      </h3>
                      <p>
                        {capability.kind === 'discovery'
                          ? capability.exports.mode === 'allowlist'
                            ? capability.exports.names.join('、')
                            : copy('可用功能由连接的服务提供。')
                          : capability.description}
                      </p>
                    </div>
                  </li>
                )
              )}
            </ul>
            {definition.capabilities.length > 4 && (
              <Button aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                {expanded
                  ? copy('收起功能')
                  : copy('查看全部 {{v0}} 项功能', { v0: definition.capabilities.length })}
              </Button>
            )}
            {!definition.capabilities.length && <p>{copy('此版本尚未声明可用功能。')}</p>}
          </section>
          <section className="capability-detail-section" aria-label={copy('信息')}>
            <h2>{copy('信息')}</h2>
            <dl className="capability-detail-facts">
              <div>
                <dt>{copy('发布者')}</dt>
                <dd>{definition.meta.publisher.name}</dd>
              </div>
              <div>
                <dt>{copy('版本')}</dt>
                <dd>{definition.version}</dd>
              </div>
              <div>
                <dt>{copy('应用类型')}</dt>
                <dd>{copy(applicationKinds[definition.kind])}</dd>
              </div>
              <div>
                <dt>{copy('支持平台')}</dt>
                <dd>
                  {definition.requirements.hosts.map((host) => copy(hostNames[host])).join('、')}
                </dd>
              </div>
              {selected && (
                <div>
                  <dt>{copy('安装状态')}</dt>
                  <dd>{installationLabel(selected)}</dd>
                </div>
              )}
              {definition.meta.publisher.homepage && (
                <div>
                  <dt>{copy('网站')}</dt>
                  <dd>
                    <a
                      href={definition.meta.publisher.homepage}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {copy('开发者网站')}
                    </a>
                  </dd>
                </div>
              )}
              {definition.meta.documentation && (
                <div>
                  <dt>{copy('使用文档')}</dt>
                  <dd>
                    <a
                      href={definition.meta.documentation}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {copy('使用文档')}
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
        </>
      )}
    </article>
  );
}
