import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Button, Drawer } from '@keeco/components/basic';
import { useNavigate } from 'react-router-dom';
import { type UseQueryResult } from '@tanstack/react-query';
import {
  CommunityCapabilityContribution,
  canContribute,
  useCommunityConnection,
  useCommunityTime,
  type Connection
} from '@keeco/plugins/linkee-community/client';
import { SkillCommunityContribution } from '@keeco/plugins/skills/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { capabilityHref } from '../capabilities/capabilityNavigation';

/** A work offered to the community: a skill with its files, or a plugin as a listing. */
export type PublishTarget =
  | { kind: 'skills'; skillId: string }
  | {
      kind: 'plugins';
      name: string;
      key: string;
      version: string | null;
      summary: string;
    };
type PluginWork = Omit<Extract<PublishTarget, { kind: 'plugins' }>, 'kind'>;

const communityPlugin = '@keeco/plugins/linkee-community';
const communityKey = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const communityVersion = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

/** Where a plugin's listing starts. What the community's rules do not take is left to fill in. */
export function pluginListing(plugin: PluginWork) {
  return {
    name: plugin.name.slice(0, 100),
    key: communityKey.test(plugin.key) ? plugin.key : '',
    version: plugin.version && communityVersion.test(plugin.version) ? plugin.version : '1.0.0',
    summary: (plugin.summary.trim() || plugin.name).slice(0, 300),
    protocol: 'native' as const
  };
}

function Blocked({
  notice,
  action,
  onClose
}: {
  notice: string;
  /** The one step that can unblock publishing. */
  action: { label: string; run(): void };
  onClose(): void;
}) {
  return (
    <Drawer
      open
      overlaySize="form"
      title={copy('发布')}
      onClose={onClose}
      footer={
        <Button type="primary" onClick={action.run}>
          {action.label}
        </Button>
      }
    >
      <StatusNotice as="p" tone="warning" role="status">
        {notice}
      </StatusNotice>
    </Drawer>
  );
}

/** Publishing a work today goes to the community, once it is enabled and the account may submit. */
export function CreatorPublish({
  target,
  onClose
}: {
  target: PublishTarget | null;
  onClose(): void;
}) {
  // The community is read while a work is being published, not on every visit to the works.
  const community = useCommunityConnection(!!target);
  if (!target) return null;
  return <Opened target={target} onClose={onClose} community={community} />;
}

function Opened({
  target,
  onClose,
  community
}: {
  target: PublishTarget;
  onClose(): void;
  community: UseQueryResult<Connection>;
}) {
  const go = useNavigate();
  const now = useCommunityTime();
  const status = community.data?.enabled ? community.data : null;
  const toCommunity = () =>
    go(capabilityHref(new URLSearchParams(), { plugin: communityPlugin }, '/market/plugins'));
  if (community.isPending && !community.data) return null;
  if (community.isError && !community.data)
    return (
      <Blocked
        notice={copy('无法读取灵玑社区状态')}
        action={{ label: copy('重试'), run: () => void community.refetch() }}
        onClose={onClose}
      />
    );
  if (!status)
    return (
      <Blocked
        notice={copy('请先在插件中心启用灵玑社区。')}
        action={{ label: copy('前往灵玑社区'), run: toCommunity }}
        onClose={onClose}
      />
    );
  if (!canContribute(status, target.kind, now))
    return (
      <Blocked
        notice={copy('请先启用灵玑社区并关联账号。')}
        action={{ label: copy('前往灵玑社区'), run: toCommunity }}
        onClose={onClose}
      />
    );
  if (target.kind === 'skills')
    return <SkillCommunityContribution skillId={target.skillId} open onClose={onClose} />;
  return (
    <CommunityCapabilityContribution
      kind="plugins"
      publisherId={status.account?.id ?? ''}
      attribution={status.attribution}
      defaults={pluginListing(target)}
      open
      onClose={onClose}
    />
  );
}
