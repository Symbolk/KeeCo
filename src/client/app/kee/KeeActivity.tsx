import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure, Select } from '@keeco/components/basic';
import {
  ConversationActivity,
  CollaborationRecords,
  Observations,
  modeName
} from './KeeActivityRecords';
import { readKeePages, keeReadMessage, keePublicIdentity } from '@keeco/contracts';
import { KeeSharedMemory } from './KeeSharedMemory';
import { applicationCatalog } from '@keeco/shared/applications/catalog';
import { useMemo, useState } from 'react';
import { SyncSettings } from './KeeSyncSettings';
import { SharedGuidance } from './KeeSharedGuidance';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { adaptiveRefetchInterval } from '@keeco/shared/hooks/adaptiveRefetchInterval';
import { Button } from '@keeco/components/basic/Controls';
import type {
  KeeSnapshotRef,
  KeeActivity,
  KeeCollaborationReceipt,
  KeeEvent,
  KeeOutboundActivity,
  KeeSharedSession,
  KeeObservationMode
} from '@keeco/contracts';
import { useRemoteSessionGroups } from '../session/useRemoteSessionGroups';
import { peerSessionStatus } from '@keeco/plugins/connections/client/peerSessionPresentation';
import { nativeLinkSettings } from '../pages/ProfileDeviceConnections';
import { ReadError } from './KeeSessionFeed';

const keeActivityRefetchInterval = adaptiveRefetchInterval({ activeMs: 6000, maxMs: 30_000 });
const keeRemoteSessionRefetchInterval = adaptiveRefetchInterval<
  | KeeSharedSession
  | {
      records: KeeCollaborationReceipt[];
      identity?: string;
      subjectId?: string;
      snapshots?: KeeSnapshotRef[];
    }
>({
  activeMs: 6000,
  maxMs: 30_000,
  isActive: (data) =>
    Boolean(data && 'events' in data && data.events.some((event) => event.state === 'pending'))
});

export function EnterpriseKeeHome({ scope, sessionId }: { scope: string; sessionId?: string }) {
  const data = useQuery({
    queryKey: ['enterprise-kee-home', scope],
    queryFn: () =>
      apiCommand<{
        subjectId: string | null;
        records: KeeCollaborationReceipt[];
        snapshots: KeeSnapshotRef[];
      }>('/api/v1/account/kee/home', {}),
    gcTime: 0,
    refetchInterval: keeActivityRefetchInterval,
    retry: false
  });
  const records = data.data?.records.filter((r) => !sessionId || r.sessionId === sessionId) ?? [];
  const mine = records.filter((r) => r.subjectId === data.data?.subjectId);
  const others = records.filter((r) => r.subjectId !== data.data?.subjectId);
  return (
    <section className="kee-reader">
      <h2>企业协作记录</h2>
      {data.isError ? (
        <ReadError retry={() => void data.refetch()} />
      ) : data.isPending ? (
        <StatusNotice as="p" tone="loading" role="status">
          正在读取…
        </StatusNotice>
      ) : (
        <>
          {data.data.subjectId && (
            <p>
              {applicationCatalog.kee.name} · {data.data.subjectId}
            </p>
          )}
          <KeeSharedMemory
            scope={scope}
            snapshots={(data.data.snapshots ?? []).filter(
              (r) => !sessionId || r.sessionId === sessionId
            )}
            load={(s, part, signal) =>
              apiCommand(
                '/api/v1/account/kee/snapshot',
                { stream: s.stream, revision: s.revision, sessionId: s.sessionId, part },
                { signal }
              )
            }
          />
          <h3>我的 Kee 在企业中的记录</h3>
          <CollaborationRecords own rows={mine} />
          {others.length > 0 && (
            <section>
              <h3>其他智能体的协作记录</h3>
              <CollaborationRecords rows={others} />
            </section>
          )}
        </>
      )}
    </section>
  );
}

export interface KeeHomeSource {
  identity: string;
  target: import('@keeco/contracts').KeeContribution['target'];
  label: string;
}
function targetKey(target: KeeHomeSource['target']) {
  return [target.targetDeviceId, target.pairingId, target.sessionId, target.grantId].join('/');
}
export function KeeConnections({
  scope,
  events,
  activity,
  native = false,
  pinned,
  onNativeSource
}: {
  scope: string;
  events: KeeEvent[];
  activity: KeeActivity[];
  native?: boolean;
  pinned?: KeeHomeSource | null;
  onNativeSource?: (source: KeeHomeSource | null) => void;
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState(pinned ? targetKey(pinned.target) : ''),
    [eventId, setEventId] = useState(''),
    [mode, setMode] = useState<KeeObservationMode>('represent-owner');
  const groups = useRemoteSessionGroups(0, true);
  const local = useQuery({
    queryKey: ['kee-connected-activity', scope],
    enabled: !native && !pinned,
    queryFn: ({ signal }) =>
      apiGet<{
        identity: string;
        outbound: KeeOutboundActivity[];
        runtime: import('@keeco/contracts').KeeRuntimeActivity[];
      }>('/api/v1/kee/connections/activity', { signal }),
    gcTime: 0,
    refetchInterval: keeActivityRefetchInterval,
    retry: false
  });
  const choices = useMemo(
    () =>
      (groups.isSuccess ? (groups.data?.groups ?? []) : []).flatMap((g) =>
        g.state === 'available'
          ? g.sessions
              .filter(
                (s) =>
                  s.actions.includes('kee.read') ||
                  s.actions.includes('kee.contribute') ||
                  s.actions.includes('kee.sync')
              )
              .map((s) => {
                const target = {
                  targetDeviceId: g.deviceId,
                  pairingId: s.pairingId ?? g.pairingId,
                  sessionId: s.id,
                  grantId: s.grantId
                };
                return {
                  key: targetKey(target),
                  target,
                  actions: s.actions,
                  label: g.label + ' · ' + s.title
                };
              })
          : []
      ),
    [groups.isSuccess, groups.data]
  );
  const effective = selected || (pinned ? targetKey(pinned.target) : '');
  const readableChoices = pinned ? choices.filter((c) => c.actions.includes('kee.read')) : choices;
  const choice = choices.find((c) => c.key === effective);
  const changeSource = useMutation({
    mutationFn: async (source: KeeHomeSource | null) => {
      if (native) {
        onNativeSource?.(source);
        return;
      }
      await apiCommand('/api/v1/kee/home-source', {
        source,
        expected: pinned ? { identity: pinned.identity, target: pinned.target } : null
      });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['kee-home-source', scope] })
  });
  const remote = useQuery({
    queryKey: ['kee-shared-session', scope, effective, pinned?.identity],
    enabled: !!choice?.actions.includes('kee.read'),
    gcTime: 0,
    retry: false,
    refetchInterval: keeRemoteSessionRefetchInterval,
    queryFn: async ({ signal }) => {
      const t = choice!.target;
      const challenge = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('');
      const r = await apiCommand<{
        status: number;
        transport: 'device' | 'enterprise';
        body:
          | KeeSharedSession
          | {
              records: KeeCollaborationReceipt[];
              identity?: string;
              subjectId?: string;
              snapshots?: KeeSnapshotRef[];
            };
      }>(
        '/api/v1/connectors/devices/lan/sessions-request',
        {
          version: 1,
          ...t,
          method: 'GET',
          path: '/api/v1/sessions/' + t.sessionId + '/kee',
          query: { challenge }
        },
        { signal }
      );
      if (r.status !== 200) throw new Error('当前授权无法读取此会话。');
      let verifiedBody = r.body;
      if (r.transport === 'device') {
        const { proof, ...document } = r.body as KeeSharedSession & { proof?: string };
        if (
          !keePublicIdentity.safeParse(document.identity).success ||
          document.subjectId !== document.identity!.split('.')[0] ||
          !proof
        )
          throw new Error('来源设备未提供 Kee 的身份证明。');
        const decode = (s: string) =>
          Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
            c.charCodeAt(0)
          );
        const key = await crypto.subtle.importKey(
          'spki',
          decode(document.identity!.split('.')[1]!),
          { name: 'Ed25519' },
          false,
          ['verify']
        );
        if (
          !(await crypto.subtle.verify(
            'Ed25519',
            key,
            decode(proof),
            new TextEncoder().encode(keeReadMessage(challenge, t, document))
          ))
        )
          throw new Error('来源身份校验失败。');
        verifiedBody = document;
      } else if (r.transport !== 'enterprise') throw new Error('无法核实连接来源。');
      if (
        pinned &&
        (verifiedBody.identity !== pinned.identity ||
          verifiedBody.subjectId !== pinned.identity.split('.')[0])
      )
        throw new Error('来源的 Kee 身份已更改。');
      if ('pages' in verifiedBody) {
        const content = (await readKeePages(
          (verifiedBody as KeeSharedSession & { pages: Parameters<typeof readKeePages>[0] }).pages,
          async (digest, index) => {
            const reply = await apiCommand<{
              status: number;
              transport: string;
              body: { data: string };
            }>(
              '/api/v1/connectors/devices/lan/sessions-request',
              {
                version: 1,
                ...t,
                method: 'GET',
                path: '/api/v1/sessions/' + t.sessionId + '/kee',
                query: { digest, part: String(index) }
              },
              { signal }
            );
            if (reply.status !== 200 || reply.transport !== r.transport)
              throw new Error('读取授权或内容已变化。');
            return reply.body.data;
          }
        )) as typeof verifiedBody;
        if (
          content.identity !== verifiedBody.identity ||
          content.subjectId !== verifiedBody.subjectId
        )
          throw new Error('来源身份已变化。');
        return content;
      }
      return verifiedBody;
    }
  });
  const action = useMutation({
    mutationFn: ({ operation }: { operation: 'publish' | 'observe' }) => {
      if (!choice) throw new Error('请选择会话。');
      return apiCommand<{ receipt: KeeCollaborationReceipt; records: KeeCollaborationReceipt[] }>(
        '/api/v1/kee/connections/collaborate',
        { target: choice.target, operation, mode, ...(operation === 'publish' ? { eventId } : {}) }
      );
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['kee-connected-activity', scope] }),
        client.invalidateQueries({ queryKey: ['kee-shared-session', scope] })
      ])
  });
  const retry = useMutation({
    mutationFn: (entry: KeeOutboundActivity) =>
      apiCommand('/api/v1/kee/connections/collaborate', {
        requestId: entry.id,
        operation: entry.record.operation,
        mode: entry.record.mode,
        target: entry.record.target,
        ...(entry.record.eventId ? { eventId: entry.record.eventId } : {})
      }),
    onSettled: () => client.invalidateQueries({ queryKey: ['kee-connected-activity', scope] })
  });
  const eligible = events.filter(
    (e) => e.delivery && e.attribution && e.evidence.length && !e.corrections?.length
  );
  return (
    <div className={choice || pinned || native ? 'kee-reader' : 'kee-reader kee-activity-layout'}>
      {!native && !pinned && (
        <section className="kee-activity-log">
          <h2>本机的观察与行动</h2>
          <Observations rows={activity} />
          {local.isSuccess && <ConversationActivity rows={local.data.runtime ?? []} />}
          {local.isError ? (
            <ReadError retry={() => void local.refetch()} />
          ) : (
            local.data && (
              <Disclosure>
                <Disclosure.Summary>Kee 的公开身份</Disclosure.Summary>
                <p>授权企业设备时可复制这段公开身份。</p>
                <code className="kee-public-identity">{local.data.identity}</code>
              </Disclosure>
            )
          )}
        </section>
      )}
      <div className="kee-connection-tools">
        <section>
          <h2>{pinned ? pinned.label : '设备与企业会话'}</h2>
          {pinned && (
            <>
              <p>当前 Kee · {pinned.identity.split('.')[0]}</p>
              <Button disabled={changeSource.isPending} onClick={() => changeSource.mutate(null)}>
                {native ? '重新选择来源' : '切换回本机 Kee'}
              </Button>
            </>
          )}
          {pinned && !choice && !groups.isFetching && (
            <StatusNotice as="p" tone="warning" role="status">
              来源设备或原授权当前不可用。
            </StatusNotice>
          )}
          {changeSource.isError && (
            <StatusNotice as="p" tone="error" role="alert">
              {changeSource.error.message}
            </StatusNotice>
          )}
          {groups.isError ? (
            <ReadError retry={() => void groups.refetch()} />
          ) : groups.isFetching && !choices.length ? (
            <StatusNotice as="p" tone="loading" role="status">
              正在读取已授权会话…
            </StatusNotice>
          ) : !choices.length &&
            !groups.data?.groups.some(
              (g) =>
                peerSessionStatus(g) &&
                g.sessionsState !== 'not-shared' &&
                g.sessionsState !== 'empty'
            ) ? (
            <p>当前没有授权共享 Kee 记录的会话。</p>
          ) : null}
          {groups.data?.groups
            .filter(
              (g) =>
                g.state !== 'available' ||
                g.sessionsState === 'partial' ||
                g.sessionsState === 'unavailable'
            )
            .map((g) => (
              <StatusNotice as="p" tone="info" key={g.deviceId} role="status">
                {g.label} · {peerSessionStatus(g)}
              </StatusNotice>
            ))}
          <div className="kee-connection-links">
            <Link to={nativeLinkSettings('device-link')}>设备连接</Link>
            <Link to={nativeLinkSettings('enterprise-link')}>企业连接</Link>
          </div>
          {readableChoices.length > 0 && (
            <label>
              {pinned ? '查看这个 Kee 的已授权会话' : '会话'}{' '}
              <Select
                value={choice?.key ?? ''}
                onChange={(value) => {
                  setSelected(value);
                  action.reset();
                }}
                aria-label={pinned ? '查看这个 Kee 的已授权会话' : '会话'}
                options={[
                  { value: '', label: '选择会话' },
                  ...readableChoices.map((c) => ({ value: c.key, label: c.label }))
                ]}
              />
            </label>
          )}
          {(!pinned || (choice && choice.key !== targetKey(pinned.target))) &&
            choice &&
            remote.isSuccess &&
            remote.data.identity &&
            remote.data.subjectId !== local.data?.identity.split('.')[0] && (
              <Button
                disabled={changeSource.isPending}
                onClick={() =>
                  changeSource.mutate({
                    target: choice.target,
                    identity: remote.data.identity!,
                    label: choice.label
                  })
                }
              >
                {pinned ? '设为默认查看的会话' : '在这台设备使用这个 Kee'}
              </Button>
            )}
          {choice?.actions.includes('kee.read') &&
            (remote.isError ? (
              <ReadError retry={() => void remote.refetch()} />
            ) : remote.data ? (
              'records' in remote.data ? (
                <>
                  <CollaborationRecords
                    rows={remote.data.records.filter(
                      (r) => !pinned || r.record.identity === pinned.identity
                    )}
                  />
                  <KeeSharedMemory
                    scope={scope + effective}
                    snapshots={(remote.data.snapshots ?? []).filter(
                      (r) => !pinned || r.subjectId === pinned.identity.split('.')[0]
                    )}
                    load={async (s, part, signal) => {
                      const t = choice.target;
                      const r = await apiCommand<{ status: number; body: { data: string } }>(
                        '/api/v1/connectors/devices/lan/sessions-request',
                        {
                          version: 1,
                          ...t,
                          method: 'GET',
                          path: '/api/v1/sessions/' + t.sessionId + '/kee/snapshot',
                          query: {
                            stream: s.stream,
                            part: String(part),
                            revision: String(s.revision)
                          }
                        },
                        { signal }
                      );
                      if (r.status !== 200) throw new Error('共享授权或版本已变化。');
                      return r.body;
                    }}
                  />
                </>
              ) : (
                <>
                  <p>来源 Kee · {remote.data.subjectId}</p>
                  {remote.data.memory?.text && (
                    <Disclosure>
                      <Disclosure.Summary>
                        会话记忆 · 版本 {remote.data.memory.revision}
                      </Disclosure.Summary>
                      <p className="kee-memory-text">{remote.data.memory.text}</p>
                    </Disclosure>
                  )}
                  {choice.actions.includes('kee.guide') && (
                    <SharedGuidance
                      key={choice.key}
                      data={remote.data}
                      send={async (body) => {
                        const t = choice.target;
                        const r = await apiCommand<{ status: number }>(
                          '/api/v1/connectors/devices/lan/sessions-request',
                          {
                            version: 1,
                            ...t,
                            method: 'POST',
                            path: '/api/v1/sessions/' + t.sessionId + '/kee/guidance',
                            query: {},
                            body: {
                              ...(body as Record<string, unknown>),
                              identity: remote.data.identity
                            }
                          }
                        );
                        if (r.status !== 200)
                          throw new Error('保存失败，请核对当前版本和设备授权。');
                        await remote.refetch();
                      }}
                    />
                  )}
                  <Observations rows={remote.data.activity} sourceUser="来源用户" />
                  <ConversationActivity rows={remote.data.runtime ?? []} sourceUser="来源用户" />
                  {remote.data.events
                    .filter((e) => e.state === 'participated')
                    .map((e) => (
                      <Disclosure key={e.id}>
                        <Disclosure.Summary>{e.title}</Disclosure.Summary>
                        <p>{e.summary}</p>
                        {e.methods?.map((m) => (
                          <p key={m.revision}>
                            {m.active ? '采用的做法' : '曾用的做法'} · {m.guidance}
                          </p>
                        ))}
                      </Disclosure>
                    ))}
                </>
              )
            ) : (
              <StatusNotice as="p" tone="loading" role="status">
                正在读取共享记录…
              </StatusNotice>
            ))}
          {choice?.actions.includes('kee.contribute') && !native && !pinned && (
            <>
              <label>
                此次使用的身份{' '}
                <Select
                  value={mode}
                  onChange={(value) => {
                    setMode(value as KeeObservationMode);
                    action.reset();
                  }}
                  aria-label="此次使用的身份"
                  options={[
                    { value: 'represent-owner', label: '代表我' },
                    { value: 'self', label: 'Kee 自己的会话成员身份' }
                  ]}
                />
              </label>
              <Button
                disabled={action.isPending}
                onClick={() => action.mutate({ operation: 'observe' })}
              >
                让 Kee 查看共享判断
              </Button>
              <label>
                分享给此会话的判断和做法{' '}
                <Select
                  value={eventId}
                  onChange={(value) => {
                    setEventId(value);
                    action.reset();
                  }}
                  aria-label="分享给此会话的判断和做法"
                  options={[
                    { value: '', label: '选择一条判断' },
                    ...eligible.map((e) => ({ value: e.id, label: e.title }))
                  ]}
                />
              </label>
              <Button
                disabled={action.isPending || !eligible.some((e) => e.id === eventId)}
                onClick={() => action.mutate({ operation: 'publish' })}
              >
                分享到此会话
              </Button>
              {action.isError && (
                <StatusNotice as="p" tone="error" role="alert">
                  {action.error.message}
                </StatusNotice>
              )}
              {action.isSuccess && (
                <>
                  <StatusNotice as="p" tone="info" role="status">
                    已收到协作回执。
                  </StatusNotice>
                  {action.data.records.length > 0 && (
                    <CollaborationRecords rows={action.data.records} />
                  )}
                </>
              )}
            </>
          )}
        </section>
        {!native && !pinned && (
          <SyncSettings
            scope={scope}
            events={events}
            target={choice?.actions.includes('kee.sync') ? choice.target : undefined}
          />
        )}
      </div>
      {!pinned && !native && local.isSuccess && local.data.outbound.length > 0 && (
        <section>
          <h2>我发起的跨端协作</h2>
          <CollaborationRecords
            own
            rows={local.data.outbound.flatMap((o) => (o.receipt ? [o.receipt] : []))}
          />
          {local.data.outbound
            .filter((o) => !o.receipt)
            .map((o) => (
              <p key={o.id}>
                {o.record.title} · {modeName(o.record.mode)} · 尚无回执 · 请求使用授权{' '}
                {o.record.target.grantId}{' '}
                <Button disabled={retry.isPending} onClick={() => retry.mutate(o)}>
                  按原请求重试
                </Button>
              </p>
            ))}
          {retry.isError && (
            <StatusNotice as="p" tone="error" role="alert">
              {retry.error.message}
            </StatusNotice>
          )}
        </section>
      )}
    </div>
  );
}
