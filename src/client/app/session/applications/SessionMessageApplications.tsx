import { appSessionSnapshotsSchema } from '@keeco/contracts';
import { ConversationDisclosure } from '@keeco/components/advanced/ConversationContent';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './sessionMessageApplications.css';
import { useRemoteSession } from '../SessionAccess';

/** Historical presentation only: no catalogue requests and no executable grants. */
export function SessionMessageApplications({ value }: { value: unknown }) {
  useInterfaceLanguage();
  const remote = useRemoteSession();
  if (value === undefined) return null;
  const parsed = appSessionSnapshotsSchema.safeParse(value);
  if (!parsed.success) return <p role="status">{copy('应用记录无法读取，请刷新会话重试。')}</p>;
  if (!parsed.data.length) return null;
  return (
    <ConversationDisclosure className="session-message-applications">
      <ConversationDisclosure.Summary>
        {copy('本轮应用')} · {parsed.data.map((app) => app.name).join('、')}
      </ConversationDisclosure.Summary>
      <p>{copy('发送时选择的功能，实际调用见过程记录。')}</p>
      <ul>
        {parsed.data.map((app) => (
          <li key={app.installationId}>
            <strong>{app.name}</strong> · {copy('版本')} {app.version}
            {!remote && (
              <a
                className="session-message-application-link"
                href={`/market?app=${app.appId}&installation=${app.installationId}&tab=installation`}
              >
                {copy('查看应用')}
              </a>
            )}
            <ul aria-label={copy('{{v0}}的所选功能', { v0: app.name })}>
              {app.capabilities.map((capability) => (
                <li key={capability.id}>{capability.title}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </ConversationDisclosure>
  );
}
