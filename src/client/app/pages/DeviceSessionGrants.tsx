import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { keePublicIdentity } from '@keeco/contracts';
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Disclosure, Form, Input, Modal, Select } from '@keeco/components/basic';
import { apiCommand } from '../../shared/api';
import { interfaceCopy } from '../../shared/interfaceCopy';
import { listSessions } from '../session/sessionApi';

type Action =
  | 'read'
  | 'input.submit'
  | 'control.stop'
  | 'approval.respond'
  | 'kee.read'
  | 'kee.contribute'
  | 'kee.sync';
type Grant = {
  id: string;
  expiresAt: string;
  session: { sessionIds: string[]; actions: Action[]; keeIdentity?: string };
};
const actions = [
  { value: 'read' as const, label: '读取', disabled: true },
  { value: 'input.submit' as const, label: '继续对话' },
  { value: 'control.stop' as const, label: '停止运行' },
  { value: 'approval.respond' as const, label: '响应审批' },
  { value: 'kee.sync' as const, label: '同步指定 Kee 的会话资料到我的账号' },
  { value: 'kee.read' as const, label: '读取会话中共享的 Kee 记录' },
  { value: 'kee.contribute' as const, label: '允许指定的 Kee 观察、分享判断和做法' }
];

/** The existing device authorization surface; no remote execution or transfer controls. */
export function DeviceSessionGrants({
  device,
  onClose
}: {
  device: { id: string; name: string } | null;
  onClose(): void;
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<Action[]>(['read']);
  const [keeIdentity, setKeeIdentity] = useState('');
  const [inviteRole, setInviteRole] = useState<'viewer' | 'editor'>('viewer');
  const [notice, setNotice] = useState('');
  const [ttl, setTtl] = useState(3600);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setSelected([]);
    setKeeIdentity('');
    setNotice('');
    setInviteRole('viewer');
    setAllowed(['read']);
    setTtl(3600);
    setError('');
  }, [device?.id]);
  const sessions = useInfiniteQuery({
    queryKey: ['session-grant-selection'],
    enabled: !!device,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      listSessions({ limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (page) => page.nextCursor ?? undefined
  });
  const grants = useQuery({
    queryKey: ['device-session-grants', device?.id],
    enabled: !!device,
    queryFn: () =>
      apiCommand<{ grants: Grant[] }>('/api/v1/account/device-access/session-grants', {
        deviceId: device!.id
      })
  });
  const choices =
    sessions.data?.pages
      .flatMap((page) => page.sessions)
      .map((session) => ({ value: session.id, label: session.title || interfaceCopy('新会话') })) ??
    [];
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      await grants.refetch();
      await client.invalidateQueries({ queryKey: ['peer-session-navigation'] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('授权未完成'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={interfaceCopy('会话授权')}
      open={!!device}
      overlaySize="standard"
      footer={null}
      confirmLoading={busy}
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      <p>{device?.name}</p>
      {notice && (
        <StatusNotice as="p" tone="info" role="status">
          {notice}
        </StatusNotice>
      )}
      {error && <Alert type="error" title={error} />}
      {(grants.isError || sessions.isError) && (
        <Alert
          type="warning"
          title={interfaceCopy('读取失败')}
          action={
            <Button
              type="text"
              onClick={() => {
                void grants.refetch();
                void sessions.refetch();
              }}
            >
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      <Form layout="vertical">
        <Form.Item label={interfaceCopy('会话')}>
          <Select
            mode="multiple"
            aria-label={interfaceCopy('会话')}
            value={selected}
            options={choices}
            loading={sessions.isPending}
            onChange={(value) => {
              if (value.length <= 32) setSelected(value);
              else setError(interfaceCopy('最多选择 32 个会话'));
            }}
          />
        </Form.Item>
        {sessions.hasNextPage && (
          <Button
            type="text"
            loading={sessions.isFetchingNextPage}
            onClick={() => void sessions.fetchNextPage()}
          >
            {interfaceCopy('更多会话')}
          </Button>
        )}
        <Form.Item label={interfaceCopy('权限')}>
          <Select
            mode="multiple"
            aria-label={interfaceCopy('权限')}
            value={allowed}
            options={actions.map((action) => ({ ...action, label: interfaceCopy(action.label) }))}
            onChange={(value) => setAllowed([...new Set<Action>(['read', ...value])])}
          />
        </Form.Item>
        {(allowed.includes('kee.contribute') || allowed.includes('kee.sync')) && (
          <Form.Item label="Kee 身份凭证">
            <Input
              aria-label="Kee 身份凭证"
              value={keeIdentity}
              onChange={(e) => setKeeIdentity(e.target.value.trim())}
              placeholder="从本人 Kee 主页复制公开身份"
            />
          </Form.Item>
        )}
        <Form.Item label={interfaceCopy('有效期')}>
          <Select
            aria-label={interfaceCopy('有效期')}
            value={ttl}
            onChange={setTtl}
            options={[
              { value: 3600, label: interfaceCopy('1 小时') },
              { value: 86400, label: interfaceCopy('24 小时') }
            ]}
          />
        </Form.Item>
      </Form>
      <p>{interfaceCopy('仅授权所选会话。附件及其他资源须另行授权。')}</p>
      <Button
        type="primary"
        loading={busy}
        disabled={
          !selected.length ||
          ((allowed.includes('kee.contribute') || allowed.includes('kee.sync')) &&
            !keePublicIdentity.safeParse(keeIdentity).success) ||
          grants.isPending ||
          grants.isError ||
          sessions.isError
        }
        onClick={() =>
          void run(async () => {
            await apiCommand('/api/v1/account/device-access/session-grant', {
              deviceId: device!.id,
              session: {
                sessionIds: selected,
                actions: allowed,
                ...(allowed.includes('kee.contribute') || allowed.includes('kee.sync')
                  ? { keeIdentity }
                  : {})
              },
              purpose: '会话访问',
              ttlSeconds: ttl
            });
            setSelected([]);
          })
        }
      >
        {interfaceCopy('授权')}
      </Button>
      {grants.data?.grants.map((grant) => (
        <section key={grant.id}>
          <p>
            {grant.session.sessionIds
              .map(
                (id) =>
                  choices.find((choice) => choice.value === id)?.label ??
                  interfaceCopy('已授权会话')
              )
              .join('、')}
          </p>
          <p>
            {grant.session.actions
              .map((action) => interfaceCopy(actions.find((item) => item.value === action)!.label))
              .join(' · ')}{' '}
            · {new Date(grant.expiresAt).toLocaleString()}
          </p>
          {grant.session.actions.includes('kee.contribute') && grant.session.keeIdentity && (
            <Disclosure>
              <Disclosure.Summary>邀请这个 Kee 以自己的身份参加会话</Disclosure.Summary>
              <p>Kee {grant.session.keeIdentity.split('.')[0]}</p>
              <label>
                成员权限{' '}
                <Select
                  value={inviteRole}
                  onChange={(value) => setInviteRole(value as 'viewer' | 'editor')}
                  aria-label="成员权限"
                  options={[
                    { value: 'viewer', label: '查看' },
                    { value: 'editor', label: '查看和发表判断' }
                  ]}
                />
              </label>
              {grant.session.sessionIds.map((id) => (
                <Button
                  key={id}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await apiCommand('/api/v1/sessions/' + encodeURIComponent(id) + '/members', {
                        principalType: 'agent',
                        principalId: grant.session.keeIdentity!.split('.')[0],
                        role: inviteRole,
                        historyGrant: false
                      });
                      setNotice('已更新会话成员，可在会话成员列表中核对。');
                    })
                  }
                >
                  邀请到{choices.find((c) => c.value === id)?.label ?? id}
                </Button>
              ))}
            </Disclosure>
          )}
          <Button
            type="text"
            disabled={busy}
            onClick={() =>
              void run(() =>
                apiCommand('/api/v1/account/device-access/revoke-session-grant', {
                  grantId: grant.id
                })
              )
            }
          >
            {interfaceCopy('撤销授权')}
          </Button>
        </section>
      ))}
    </Modal>
  );
}
