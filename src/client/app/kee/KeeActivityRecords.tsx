import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import type { KeeActivity, KeeObservationMode, KeeCollaborationReceipt } from '@keeco/contracts';
export const modeName = (mode: KeeObservationMode, sourceUser = '你') =>
  mode === 'self' ? 'Kee 自己' : 'Kee 代表' + sourceUser;
const authorityNames = {
  membership: '会话成员资格',
  attention: '关注委托',
  decision: '决定核对权限'
};
export const formatTime = (stamp: string) => new Date(stamp).toLocaleString();
const stateNames: Record<string, string> = {
  participated: '已交付判断',
  quiet: '核对后未提醒',
  unknown: '结果待确认',
  failed: '核对失败',
  reading: '正在核对',
  pending: '等待核对'
};

export function Observations({
  rows,
  sourceUser = '你'
}: {
  rows: KeeActivity[];
  sourceUser?: string;
}) {
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(6);
  if (!rows.length)
    return (
      <StatusNotice as="p" tone="neutral">
        暂无核对记录。
      </StatusNotice>
    );
  const visible = rows.filter(
    (row) =>
      filter === 'all' ||
      filter ===
        (row.observation
          ? row.observation.representedUserId
            ? 'represent-owner'
            : 'self'
          : 'unknown')
  );
  return (
    <>
      <div className="kee-record-filters" role="group" aria-label="按观察身份查看">
        {(
          [
            ['all', '全部'],
            ['self', 'Kee 自己'],
            ['represent-owner', sourceUser === '你' ? '代表我' : '代表' + sourceUser],
            ['unknown', '身份未留存']
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            size="small"
            color={filter === id ? 'primary' : 'default'}
            variant={filter === id ? 'filled' : 'text'}
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(id);
              setLimit(6);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {!visible.length && <p>这个身份还没有核对记录。</p>}
      <ul className="kee-records kee-observations">
        {visible.slice(0, limit).map((row) => {
          const proof = row.observation,
            delivery = row.delivery;
          const progress =
            row.state === 'participated' && !delivery
              ? '已形成判断，交付待核实'
              : (stateNames[row.state] ?? row.state);
          return (
            <li key={row.attempt}>
              <Disclosure>
                <Disclosure.Summary className="kee-observation-summary">
                  <span>
                    <strong>{row.title}</strong>
                    <small>
                      <span data-known={!!proof}>
                        {proof
                          ? modeName(
                              proof.representedUserId ? 'represent-owner' : 'self',
                              sourceUser
                            )
                          : '观察身份未留存'}
                      </span>
                      {proof && <span>{authorityNames[proof.authorityKind]}</span>}
                      <span>{progress}</span>
                    </small>
                  </span>
                  <ChevronDown aria-hidden />
                </Disclosure.Summary>
                <dl className="kee-authority-facts">
                  <dt>进展</dt>
                  <dd>
                    {progress}
                    {delivery && ' · ' + formatTime(delivery.deliveredAt)}
                  </dd>
                  {proof && (
                    <>
                      <dt>观察依据</dt>
                      <dd>
                        {proof.authorityKind === 'membership'
                          ? 'Kee 是这场会话的成员，可用自己的身份查看。'
                          : proof.authorityKind === 'attention'
                            ? sourceUser + '委托 Kee 持续关注这件事。'
                            : sourceUser + '允许 Kee 核对这项决定。'}
                      </dd>
                      <dt>授权记录</dt>
                      <dd>
                        {authorityNames[proof.authorityKind]} <code>{proof.authorityId}</code>
                        {proof.membershipRevision !== null && ' · 版本 ' + proof.membershipRevision}
                      </dd>
                    </>
                  )}
                  {delivery && (
                    <>
                      <dt>交付身份</dt>
                      <dd>
                        {modeName(delivery.mode, sourceUser)}
                        {delivery.authorityId !== proof?.authorityId && (
                          <>
                            {' '}
                            · 授权 <code>{delivery.authorityId}</code>
                          </>
                        )}
                      </dd>
                    </>
                  )}
                  {!delivery && row.state === 'participated' && (
                    <>
                      <dt>交付身份</dt>
                      <dd>当时的凭据未留存</dd>
                    </>
                  )}
                </dl>
                {(proof || delivery) && (
                  <Disclosure className="kee-original-proof">
                    <Disclosure.Summary>查看原始凭据</Disclosure.Summary>
                    {proof && (
                      <>
                        <p>观察者 {proof.subjectId}</p>
                        {proof.representedUserId && <p>代表的用户 {proof.representedUserId}</p>}
                        {proof.observedAt && <p>观察时间 {formatTime(proof.observedAt)}</p>}
                      </>
                    )}
                    {row.instructionGrant && (
                      <p>
                        发起关注的设备 {row.instructionGrant.deviceId} · 设备授权{' '}
                        {row.instructionGrant.grantId} · 版本 {row.instructionGrant.revision}
                      </p>
                    )}
                    {delivery && (
                      <p>
                        执行者 {delivery.executorId} · 交付授权 {delivery.authorityId}
                      </p>
                    )}
                  </Disclosure>
                )}
              </Disclosure>
            </li>
          );
        })}
      </ul>
      {visible.length > limit && (
        <Button type="text" onClick={() => setLimit(limit + 10)}>
          再看 {Math.min(10, visible.length - limit)} 条
        </Button>
      )}
    </>
  );
}

export function CollaborationRecords({
  rows,
  own = false
}: {
  rows: KeeCollaborationReceipt[];
  own?: boolean;
}) {
  const { user } = useAuth();
  const actorName = (r: KeeCollaborationReceipt) =>
    r.mode === 'self'
      ? 'Kee 自己'
      : own || r.representedUserId === user?.id
        ? 'Kee 代表你'
        : 'Kee 代表企业成员';
  if (!rows.length)
    return (
      <StatusNotice as="p" tone="neutral">
        暂无协作记录。
      </StatusNotice>
    );
  return (
    <ul className="kee-records">
      {rows.map((r) => (
        <li key={r.id}>
          <Disclosure>
            <Disclosure.Summary>
              {r.record.title} · {r.record.operation === 'publish' ? '分享' : '观察'} ·{' '}
              {actorName(r)}
            </Disclosure.Summary>
            <p>
              {formatTime(r.recordedAt)} · Kee {r.subjectId}
            </p>
            {r.observedCount != null && <p>此次查看了 {r.observedCount} 条共享判断。</p>}
            {r.record.summary && <p>{r.record.summary}</p>}
            {r.record.methods.map((m) => (
              <p key={m.revision}>
                {m.active ? '采用的做法' : '曾用的做法'} · {m.guidance}
              </p>
            ))}
            <p>
              设备授权 <code>{r.grantId}</code> · 版本 {r.grantRevision}
            </p>
            {r.membershipId && (
              <p>
                会话成员资格 {r.membershipId} · 版本 {r.membershipRevision}
              </p>
            )}
            {r.representedUserId && <p>代表的企业成员 {r.representedUserId}</p>}
            {r.record.sourceMode && (
              <p>
                原判断由{r.record.sourceMode === 'self' ? 'Kee 自己' : 'Kee 代表来源用户'}交付 ·
                授权 {r.record.sourceAuthorityId}
              </p>
            )}
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

export function ConversationActivity({
  rows,
  sourceUser = '你'
}: {
  rows: import('@keeco/contracts').KeeRuntimeActivity[];
  sourceUser?: string;
}) {
  if (!rows.length) return null;
  return (
    <Disclosure>
      <Disclosure.Summary>私人对话中的操作 · {rows.length} 条</Disclosure.Summary>
      <ul className="kee-records">
        {rows.map((r) => (
          <li key={r.id}>
            <Disclosure>
              <Disclosure.Summary>
                {r.action} ·{' '}
                {r.authority ? modeName('represent-owner', sourceUser) : '执行身份未留存'}
              </Disclosure.Summary>
              <p>
                {formatTime(r.time)}
                {r.status &&
                  ' · ' +
                    ({ succeeded: '成功', failed: '失败', canceled: '已取消' }[r.status] ??
                      r.status)}
              </p>
              {r.authority && (
                <>
                  <p>
                    执行者 {r.authority.subjectId} · 代表 {r.authority.representedUserId}
                  </p>
                  <p>
                    原请求 {r.authority.inputId} · 运行授权 {r.authority.bindingId}
                  </p>
                  {r.authority.peerGrant && <p>设备授权 {r.authority.peerGrant}</p>}
                </>
              )}
              <p>运行记录 {r.runId}</p>
            </Disclosure>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
