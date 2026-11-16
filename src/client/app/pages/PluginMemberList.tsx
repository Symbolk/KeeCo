import { ListItemButton } from '@keeco/components/basic/ListItemButton';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, BookOpen, ChevronRight } from 'lucide-react';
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

type Kind = 'agent' | 'skill';

export function PluginMemberList({
  pkg,
  kind,
  members
}: {
  pkg: PluginPackage;
  kind: Kind;
  members: PluginMember[];
}) {
  const language = useInterfaceLanguage();
  const Icon = kind === 'skill' ? BookOpen : Bot;
  const [selected, setSelected] = useState<PluginMember>();
  return (
    <>
      <ul className="plugin-member-list" data-kind={kind}>
        {members.map((member) => (
          <li key={member.key}>
            <ListItemButton
              variant="navigation"
              className="plugin-member-open"
              onClick={() => setSelected(member)}
            >
              <span className="plugin-member-mark">
                <Icon size={19} aria-hidden />
              </span>
              <span className="plugin-member-copy">
                <strong>{localText(member.name, language)}</strong>
                {localText(member.summary, language) && (
                  <span>{localText(member.summary, language)}</span>
                )}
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
  const Icon = kind === 'skill' ? BookOpen : Bot;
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
            <Icon size={22} aria-hidden />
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
  const key = member.key.replace(kind === 'skill' ? /^skill:/ : /^agent:/, '');
  const folder = (kind === 'skill' ? 'skills/' : 'agents/') + key + '/';
  const files = (pkg.documentationFiles ?? []).filter((file) =>
    (file.documentPath ?? file.path).startsWith(folder)
  );
  const path = folder + (kind === 'skill' ? 'SKILL.md' : 'AGENT.md');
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
      if (kind === 'agent') {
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
