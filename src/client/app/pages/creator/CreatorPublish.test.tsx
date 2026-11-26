import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreatorPublish, pluginListing, type PublishTarget } from './CreatorPublish';

const community = vi.hoisted(() => ({
  status: undefined as unknown,
  pending: false,
  failed: false,
  allowed: true,
  refetch: vi.fn(),
  // What the two community drawers receive in place of rendering.
  skill: null as Record<string, unknown> | null,
  capability: null as Record<string, unknown> | null
}));
vi.mock('@keeco/plugins/linkee-community/client', () => ({
  useCommunityConnection: () => ({
    data: community.status,
    isPending: community.pending,
    isError: community.failed,
    refetch: community.refetch
  }),
  useCommunityTime: () => Date.now(),
  canContribute: () => community.allowed,
  CommunityCapabilityContribution: (props: Record<string, unknown>) => {
    community.capability = props;
    return null;
  }
}));
vi.mock('@keeco/plugins/skills/client', () => ({
  SkillCommunityContribution: (props: Record<string, unknown>) => {
    community.skill = props;
    return null;
  }
}));

const linked = {
  enabled: true,
  attribution: '周鹏',
  account: { id: 'account-one', username: 'zhpeng' }
};
const skill: PublishTarget = { kind: 'skills', skillId: '01900000-0000-7000-8000-000000000953' };
const plugin: PublishTarget = {
  kind: 'plugins',
  name: '团队工具',
  key: 'team-tools',
  version: '0.2.0',
  summary: '整理团队常用的小工具'
};

function Path() {
  const location = useLocation();
  return <output aria-label="location">{location.pathname + location.search}</output>;
}
function mount(target: PublishTarget | null) {
  const onClose = vi.fn();
  const view = render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <MemoryRouter initialEntries={['/market/creator']}>
        <CreatorPublish target={target} onClose={onClose} />
        <Path />
      </MemoryRouter>
    </ConfigProvider>
  );
  return { onClose, ...view };
}
const drawer = () => within(screen.getByRole('dialog'));

beforeEach(() => {
  community.status = undefined;
  community.pending = false;
  community.failed = false;
  community.allowed = true;
  community.skill = null;
  community.capability = null;
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('starts a plugin listing from the work, keeping what the community rules take', () => {
  expect(
    pluginListing({ name: '团队工具', key: 'team-tools', version: '1.2.3-beta.1', summary: '' })
  ).toEqual({
    name: '团队工具',
    key: 'team-tools',
    version: '1.2.3-beta.1',
    summary: '团队工具',
    protocol: 'native'
  });
  const long = 'x'.repeat(150);
  expect(pluginListing({ name: long, key: 'Not A Key', version: '0.1', summary: long })).toEqual({
    name: 'x'.repeat(100),
    key: '',
    version: '1.0.0',
    // A summary is kept up to the community's own limit of 300 characters.
    summary: long,
    protocol: 'native'
  });
});

it('does nothing while no work is being published', () => {
  const { container } = mount(null);
  expect(container.querySelector('.ant-drawer')).toBeNull();
  expect(community.skill).toBeNull();
  expect(community.capability).toBeNull();
});

it('waits for the community status instead of guessing', () => {
  community.pending = true;
  const { container } = mount(skill);
  expect(container.querySelector('.ant-drawer')).toBeNull();
});

it('says the community is not enabled and offers the one step that changes it', async () => {
  community.status = { enabled: false };
  mount(plugin);
  expect((await drawer().findByRole('status')).textContent).toBe('请先在插件中心启用灵玑社区。');
  fireEvent.click(drawer().getByRole('button', { name: '前往灵玑社区' }));
  expect(screen.getByLabelText('location').textContent).toBe(
    '/market/plugins?plugin=' + encodeURIComponent('@keeco/plugins/linkee-community')
  );
});

it('says an account has to be linked and allowed to submit', async () => {
  community.status = linked;
  community.allowed = false;
  mount(skill);
  expect((await drawer().findByRole('status')).textContent).toBe('请先启用灵玑社区并关联账号。');
  expect(community.skill).toBeNull();
});

it('offers a retry when the status cannot be read', async () => {
  community.failed = true;
  mount(skill);
  expect((await drawer().findByRole('status')).textContent).toBe('无法读取灵玑社区状态');
  fireEvent.click(drawer().getByRole('button', { name: '重试' }));
  expect(community.refetch).toHaveBeenCalledOnce();
});

it('publishes a skill through the community drawer, opened on that skill', () => {
  community.status = linked;
  const { onClose } = mount(skill);
  expect(community.skill).toMatchObject({ skillId: skill.skillId, open: true });
  (community.skill!.onClose as () => void)();
  expect(onClose).toHaveBeenCalledOnce();
  expect(community.capability).toBeNull();
});

it('offers a plugin as a listing that starts from the work, signed by the linked account', () => {
  community.status = linked;
  mount(plugin);
  expect(community.capability).toMatchObject({
    kind: 'plugins',
    publisherId: 'account-one',
    attribution: '周鹏',
    open: true,
    defaults: {
      name: '团队工具',
      key: 'team-tools',
      version: '0.2.0',
      summary: '整理团队常用的小工具',
      protocol: 'native'
    }
  });
});
