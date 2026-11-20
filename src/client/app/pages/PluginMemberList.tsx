import { ResourceIconImage } from '@keeco/shared/icons/ResourceIconImage';
import { PluginMemberTags } from './PluginMemberTags';
import { useNavigate, useLocation } from 'react-router-dom';
import { pluginMemberHref } from './capabilities/capabilityNavigation';
import { ListItemButton } from '@keeco/components/basic/ListItemButton';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, ChevronRight, Workflow } from 'lucide-react';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Button, ContentState, Modal } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { apiGet, apiErrorFromResponse, apiResponse } from '@keeco/shared/api/client';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginDocumentation } from './PluginDocumentation';
import {
  localText,
  pluginName,
  type PluginMember,
  type PluginPackage
} from './pluginLibraryPresentation';

type Kind = 'agent' | 'skill' | 'workflow';

export function PluginMemberList({
  pkg,
  kind,
  members,
  installationId
}: {
  pkg: PluginPackage;
  kind: Kind;
  installationId?: string | undefined;
  members: PluginMember[];
}) {
  const language = useInterfaceLanguage();
  const Icon = kind === 'skill' ? spectrumIcons.skill : kind === 'workflow' ? Workflow : Bot;
  const [selected, setSelected] = useState<PluginMember>();
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <ul className="plugin-member-list" data-kind={kind}>
        {members.map((member) => (
          <li key={member.key}>
            <ListItemButton
              variant="navigation"
              className="plugin-member-open"
              onClick={() => {
                if (kind === 'skill' || !pkg.resource)
                  navigate(
                    pluginMemberHref(pkg.packageKey, kind, {
                      installation: installationId,
                      member: member.key,
                      digest: pkg.digest
                    }),
                    {
                      state: {
                        memberReturn: location.pathname + location.search,
                        catalogState: location.state
                      }
                    }
                  );
                else setSelected(member);
              }}
            >
              <span className="plugin-member-mark">
                <ResourceIconImage src={member.icon} size={19}>
                  <Icon size={19} aria-hidden />
                </ResourceIconImage>
              </span>
              <span className="plugin-member-copy">
                <strong>{localText(member.name, language)}</strong>
                {localText(member.summary, language) && (
                  <span>{localText(member.summary, language)}</span>
                )}
                <PluginMemberTags tags={member.localizedTags} />
              </span>
              <ChevronRight className="plugin-member-arrow" size={16} aria-hidden />
            </ListItemButton>
          </li>
        ))}
      </ul>
      {selected && (
        <MemberDetail
          key={selected.key}
          member={selected}
          pkg={pkg}
          kind={kind}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
}

function MemberDetail({
  member,
  pkg,
  kind,
  onClose
}: {
  member: PluginMember;
  pkg: PluginPackage;
  kind: Kind;
  onClose(): void;
}) {
  const language = useInterfaceLanguage();
  const name = localText(member.name, language);
  const summary = localText(member.summary, language);
  const Icon = kind === 'skill' ? spectrumIcons.skill : Bot;
  return (
    <Modal
      open
      onCancel={onClose}
      footer={null}
      overlaySize="form"
      className="plugin-member-dialog"
      title={
        <div className="plugin-member-heading" data-kind={kind}>
          <span className="plugin-member-mark">
            <ResourceIconImage src={member.icon} size={22}>
              <Icon size={22} aria-hidden />
            </ResourceIconImage>
          </span>
          <div>
            <span className="plugin-member-context">
              {pluginName(pkg, language)} · {copy(kind === 'skill' ? '技能详情' : '智能体详情')}
            </span>
            <h2>{name}</h2>
          </div>
        </div>
      }
    >
      {summary && <p className="plugin-member-summary">{summary}</p>}
      <PluginMemberTags tags={member.localizedTags} />
      <PluginMemberContent member={member} pkg={pkg} kind={kind} />
    </Modal>
  );
}

export function PluginMemberContent({
  member,
  pkg,
  kind
}: {
  member: PluginMember;
  pkg: PluginPackage;
  kind: Kind;
}) {
  const language = useInterfaceLanguage();
  const name = localText(member.name, language);
  const key = member.key.replace(new RegExp('^' + kind + ':'), '');
  const folder = kind + 's/' + key + '/';
  const files = (pkg.documentationFiles ?? []).filter((file) =>
    (file.documentPath ?? file.path).startsWith(folder)
  );
  const path =
    folder + (kind === 'skill' ? 'SKILL.md' : kind === 'agent' ? 'AGENT.md' : 'README.md');
  const hasFile = files.some((file) => (file.documentPath ?? file.path) === path);
  const artifact = member.documentArtifactId;
  const { user } = useAuth();
  const document = useQuery({
    queryKey: [
      'plugin-member-document',
      authSubjectId(user),
      user?.tenantId,
      pkg.packageId,
      pkg.digest,
      member.key,
      artifact
    ],
    enabled: !!artifact && !hasFile && !member.instruction,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (kind !== 'skill') {
        const response = await apiResponse(
          '/api/v1/artifacts/' + encodeURIComponent(artifact!) + '/content',
          { signal }
        );
        if (!response.ok) throw await apiErrorFromResponse(response);
        return response.text();
      }
      const result = await apiGet<{ content: string }>(
        `/api/v1/standard-plugins/packages/${encodeURIComponent(pkg.packageId)}/skill-document`,
        { signal, query: { component: member.key } }
      );
      return result.content;
    }
  });
  const markdown = member.instruction || document.data;
  return hasFile || markdown ? (
    <PluginDocumentation
      files={hasFile ? files : []}
      initialPath={path}
      markdown={markdown}
      presentation="reading"
      documentTitle={name}
    />
  ) : artifact ? (
    <ContentState
      busy={document.isPending}
      tone={document.isError ? 'error' : undefined}
      title={copy(document.isError ? '无法读取资源说明' : '正在读取文档')}
      actions={
        document.isError && <Button onClick={() => void document.refetch()}>{copy('重试')}</Button>
      }
    />
  ) : (
    <dl className="plugin-member-facts">
      <dt>{copy('组件标识')}</dt>
      <dd>
        <code>{member.key}</code>
      </dd>
      {member.source && (
        <>
          <dt>{copy('来源')}</dt>
          <dd>
            <code>{member.source}</code>
          </dd>
        </>
      )}
      {pkg.originalVersion && (
        <>
          <dt>{copy('插件版本')}</dt>
          <dd>{pkg.originalVersion}</dd>
        </>
      )}
    </dl>
  );
}
