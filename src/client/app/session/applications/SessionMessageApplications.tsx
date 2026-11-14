import { appSessionSnapshotsSchema, sessionPluginHistorySchema } from '@keeco/contracts';
import { ConversationDisclosure } from '@keeco/components/advanced/ConversationContent';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './sessionMessageApplications.css';

/** Historical presentation only: no catalogue requests and no executable grants. */
export function SessionMessageApplications({ value }: { value: unknown }) {
  useInterfaceLanguage();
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

export function SessionMessagePlugins({ value }: { value: unknown }) {
  useInterfaceLanguage();
  if (value === undefined) return null;
  const result = sessionPluginHistorySchema.safeParse(value);
  if (!result.success) return <p role="status">{copy('插件记录无法读取，请刷新会话重试。')}</p>;
  if (!result.data.length) return null;
  return (
    <ConversationDisclosure className="session-message-applications">
      <ConversationDisclosure.Summary>
        {copy('本轮插件')} · {result.data.map((row) => row.name).join('、')}
      </ConversationDisclosure.Summary>
      <ul>
        {result.data.map((row, index) => (
          <li key={index}>
            <strong>{row.name}</strong> · {copy('版本')} {row.version}
            {row.operations.length > 0 && (
              <ul>
                {row.operations.map((operation, i) => (
                  <li key={i}>{operation}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </ConversationDisclosure>
  );
}
