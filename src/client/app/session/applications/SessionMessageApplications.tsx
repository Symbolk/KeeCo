import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { appSessionSnapshotsSchema, sessionPluginHistorySchema } from '@keeco/contracts';
import { SessionPluginReference } from '@keeco/components/advanced/SessionPluginReference';
import { ConversationDisclosure } from '@keeco/components/advanced/ConversationContent';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginIdentityIcon } from '../../plugins/catalog/PluginIdentityIcon';
import { Fragment, type ReactNode } from 'react';
import { pluginMentionRanges } from './pluginMentionRanges';
import './sessionMessageApplications.css';

/** Historical presentation only: no catalogue requests and no executable grants. */
export function SessionMessageApplications({ value }: { value: unknown }) {
  useInterfaceLanguage();
  if (value === undefined) return null;
  const parsed = appSessionSnapshotsSchema.safeParse(value);
  if (!parsed.success)
    return (
      <StatusNotice as="p" tone="warning" role="status">
        {copy('应用记录无法读取，请刷新会话重试。')}
      </StatusNotice>
    );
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

export function SessionMessagePluginText({ value, text }: { value: unknown; text: string }) {
  useInterfaceLanguage();
  if (value === undefined) return text;
  const result = sessionPluginHistorySchema.safeParse(value);
  if (!result.success)
    return (
      <>
        {text}
        <StatusNotice as="span" tone="warning" role="status">
          {copy('插件记录无法读取，请刷新会话重试。')}
        </StatusNotice>
      </>
    );
  if (!result.data.length) return text;
  const plugins = result.data;
  const ranges = pluginMentionRanges(
    text,
    plugins.map((row) => row.name)
  );
  function mention(index: number, label: string) {
    const row = plugins[index]!;
    return (
      <SessionPluginReference
        key={index}
        history
        label={label}
        info={{
          name: row.name,
          mark: row.product ? <PluginIdentityIcon product={row.product} /> : undefined,
          version: row.version,
          summary: row.product?.summary,
          publisher: row.product?.publisher,
          capabilities: row.operations.map((operation, index) => ({
            id: String(index),
            name: operation
          }))
        }}
      />
    );
  }
  const content: ReactNode[] = [];
  plugins.forEach((row, index) => {
    if (!ranges.some((range) => range.index === index))
      content.push(
        <Fragment key={'prefix' + index}>
          {mention(index, row.name.startsWith('@') ? row.name : '@' + row.name)}{' '}
        </Fragment>
      );
  });
  let offset = 0;
  for (const range of ranges) {
    content.push(
      text.slice(offset, range.start),
      mention(range.index, text.slice(range.start, range.end))
    );
    offset = range.end;
  }
  return (
    <>
      {content}
      {text.slice(offset)}
    </>
  );
}
