import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState, type ReactNode } from 'react';
import { Alert, Button, Modal, Select } from '@keeco/components/basic';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import {
  pluginGovernanceApi,
  type GovernanceDetail,
  type PluginGovernanceChange,
  type TextPluginFields
} from '@keeco/shared/api/runtimePlugins';
const caseNames = { preserve: '保持原样', lower: '转为小写', upper: '转为大写' };
const activityText: Record<string, Record<string, string>> = {
  configure: {
    applied: '配置生效',
    pending: '配置已保存',
    'restart-required': '配置已保存，等待重启',
    failed: '配置保存失败',
    rejected: '配置已拒绝'
  },
  enable: {
    applied: '启用完成',
    pending: '启用请求已接受',
    failed: '启用失败',
    rejected: '启用已拒绝'
  },
  disable: {
    applied: '停用完成',
    pending: '停用请求已接受',
    failed: '停用失败',
    rejected: '停用已拒绝'
  },
  upgrade: { applied: '升级完成', pending: '升级请求已接受', failed: '升级失败' },
  recover: { applied: '恢复完成', pending: '恢复请求已接受', failed: '恢复失败' }
};
function activity(kind: string, result: string | null) {
  if (!result) return '处理中';
  return activityText[kind]?.[result] ?? result;
}
function stamp(value: string, clockOnly = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return clockOnly ? clock : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`;
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="keeco-plugin-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
function Values({ value, inline = false }: { value: TextPluginFields | null; inline?: boolean }) {
  if (!value)
    return (
      <StatusNotice as="p" tone="neutral">
        暂无可展示的配置值
      </StatusNotice>
    );
  if (inline)
    return (
      <>
        <p>字符规范化：{value.form}</p>
        <p>大小写：{caseNames[value.casing]}</p>
      </>
    );
  return (
    <dl>
      <Fact label="字符规范化">{value.form}</Fact>
      <Fact label="大小写">{caseNames[value.casing]}</Fact>
    </dl>
  );
}
export function PluginGovernanceDetail({
  data,
  tenantId,
  refresh,
  onBack,
  stale,
  refreshing,
  deny
}: {
  data: GovernanceDetail;
  tenantId: string;
  refresh: () => Promise<unknown>;
  onBack: () => void;
  stale: boolean;
  refreshing: boolean;
  deny: () => void;
}) {
  const { entry, configuration, history } = data;
  const [view, setView] = useState<'detail' | 'edit' | 'compare'>('detail');
  const [draft, setDraft] = useState<{ values: TextPluginFields; revision: number }>();
  const [confirm, setConfirm] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = Boolean(configuration?.savedAt && !configuration.matchesEffective);
  const blocked = busy || stale || !entry.manageable;
  async function change(command: PluginGovernanceChange, revision: number) {
    if (blocked) return;
    setBusy(true);
    setError('');
    try {
      await pluginGovernanceApi.change(
        tenantId,
        entry.key,
        revision,
        command,
        createClientIdempotencyKey('plugin-governance')
      );
      setConfirm(undefined);
      if (command.action === 'configure') {
        setDraft(undefined);
        setView('compare');
      }
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        deny();
        return;
      }
      setError(
        e instanceof ApiError && e.status === 409
          ? '插件状态已变化或操作未完成，请刷新并核对当前值。'
          : '操作结果未确认，请刷新状态。'
      );
    } finally {
      setBusy(false);
    }
  }
  const canEdit = entry.manageable && configuration?.desired && entry.controlVersion !== null;
  const lastConfig = history.find(
    (h) =>
      h.kind === 'configure' && ['applied', 'pending', 'restart-required'].includes(h.result ?? '')
  );
  return (
    <section className="keeco-plugin-detail" aria-busy={busy}>
      <header>
        <Button type="link" disabled={busy} onClick={onBack}>
          返回插件列表
        </Button>
        <h1>{entry.name}</h1>
        <Button type="link" loading={refreshing} disabled={busy} onClick={() => void refresh()}>
          刷新
        </Button>
        {view === 'detail' &&
          entry.manageable &&
          entry.controlVersion !== null &&
          (entry.status === '已加载' ? (
            <Button
              variant="outlined"
              disabled={blocked}
              onClick={() => setConfirm(entry.controlVersion!)}
            >
              停用
            </Button>
          ) : ['已停用', '加载失败', '未确认加载'].includes(entry.status) ? (
            <Button
              type="primary"
              disabled={blocked}
              onClick={() => void change({ action: 'enable' }, entry.controlVersion!)}
            >
              启用
            </Button>
          ) : null)}
      </header>
      <p className="keeco-plugin-meta">
        <span>{entry.status}</span>
        {view !== 'compare' && <span>{entry.source}</span>}
        <span>当前版本 {entry.version}</span>
        {view !== 'compare' && <span>{entry.enterprise ? '当前企业' : '当前服务'}</span>}
      </p>
      {error && <Alert type="error" title={error} />}
      {view === 'detail' ? (
        <>
          <dl>
            <Fact label="提供操作">
              {entry.textConfiguration
                ? 'text.normalize · 规范化 Unicode、空白与大小写'
                : entry.operations.join('、') || '未声明独立操作'}
            </Fact>
            <Fact label="资源权限">
              {entry.textConfiguration
                ? '无需访问外部资源'
                : entry.capabilities.length
                  ? entry.capabilities.join('、') + ' · 使用时校验原授权'
                  : '使用资源时校验原授权'}
            </Fact>
            <Fact label="依赖服务">{entry.dependencies.join('、') || '未提供依赖明细'}</Fact>
            <Fact label="选用范围">
              {entry.operations.length
                ? '仅在已选用本插件的会话中提供操作；资源访问仍校验原授权。'
                : entry.enterprise
                  ? '当前企业安装。资源访问仍校验原授权。'
                  : '当前服务的内置插件，由宿主管理。'}
            </Fact>
          </dl>
          <section>
            <h2>
              {configuration?.effective && entry.status === '已停用' ? '上次生效配置' : '当前配置'}
            </h2>
            <div className="keeco-plugin-config-row">
              {configuration ? (
                <Values value={configuration.effective} />
              ) : (
                <p>{entry.enterprise ? '此条目未提供可编辑的配置字段' : '由宿主管理'}</p>
              )}
              {pending && (
                <Button type="link" onClick={() => setView('compare')}>
                  已保存，待生效
                </Button>
              )}
              {canEdit && (
                <Button
                  type="link"
                  disabled={blocked}
                  onClick={() => {
                    setDraft({ values: configuration!.desired!, revision: entry.controlVersion! });
                    setError('');
                    setView('edit');
                  }}
                >
                  编辑配置
                </Button>
              )}
            </div>
          </section>
          <section>
            <h2>最近操作</h2>
            {history.length ? (
              <dl>
                {history.map((h, i) => (
                  <Fact key={i} label={stamp(h.at)}>
                    {activity(h.kind, h.result)} · {h.actor}
                  </Fact>
                ))}
              </dl>
            ) : (
              <StatusNotice as="p" tone="neutral">
                暂无可见操作记录
              </StatusNotice>
            )}
          </section>
          <section>
            <h2>技术详情</h2>
            <dl>
              <Fact label="插件标识">{entry.identifier}</Fact>
              <Fact label="运行条目">{entry.entryId}</Fact>
              <Fact label="当前观测">
                {entry.status === '已加载' && entry.operations.length
                  ? '插件已加载，操作已注册'
                  : entry.note
                    ? `${entry.situation}，${entry.note}`
                    : entry.situation}{' '}
                · {stamp(data.observedAt, true)}
              </Fact>
            </dl>
          </section>
        </>
      ) : view === 'edit' && draft && canEdit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void change({ action: 'configure', values: draft.values }, draft.revision);
          }}
        >
          <h2>配置</h2>
          <div className="keeco-plugin-edit">
            <label>
              字符规范化
              <Select
                aria-label="字符规范化"
                value={draft.values.form}
                options={['NFC', 'NFKC'].map((value) => ({ value, label: value }))}
                onChange={(form) => setDraft({ ...draft, values: { ...draft.values, form } })}
              />
            </label>
            <label>
              大小写
              <Select
                aria-label="大小写"
                value={draft.values.casing}
                options={Object.entries(caseNames).map(([value, label]) => ({ value, label }))}
                onChange={(casing) => setDraft({ ...draft, values: { ...draft.values, casing } })}
              />
            </label>
          </div>
          <h2>当前生效值</h2>
          <Values value={configuration?.effective ?? null} />
          {draft.revision !== entry.controlVersion && (
            <StatusNotice as="p" tone="error" role="alert">
              配置版本已变化。核对当前值后可按最新版本提交。{' '}
              <Button
                type="link"
                onClick={() => setDraft({ ...draft, revision: entry.controlVersion! })}
              >
                使用当前版本
              </Button>
            </StatusNotice>
          )}
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={blocked || draft.revision !== entry.controlVersion}
          >
            保存配置
          </Button>
          <Button type="text" disabled={busy} onClick={() => setView('detail')}>
            取消
          </Button>
        </form>
      ) : (
        <section>
          <StatusNotice as="div" tone="warning" className="keeco-plugin-notice" role="status">
            <strong>
              {entry.status === '已停用'
                ? '插件已停用'
                : pending
                  ? '配置已保存，尚未生效'
                  : configuration?.matchesEffective && entry.status === '已加载'
                    ? '配置已生效'
                    : '当前配置状态'}
            </strong>
            <p>
              {entry.status === '已停用'
                ? '当前服务没有运行此配置。'
                : pending
                  ? configuration?.pendingReason === 'restart'
                    ? '当前仍使用原配置。需要重启后才会使用已保存的配置。'
                    : configuration?.pendingReason === 'calls'
                      ? '当前仍使用原配置。正在等待已有调用结束，生效结果尚未确认。'
                      : '当前仍使用原配置。生效结果尚未确认。'
                  : configuration?.matchesEffective && entry.status === '已加载'
                    ? '当前服务正在使用已保存的配置。'
                    : entry.situation}
            </p>
          </StatusNotice>
          <h2>配置对照</h2>
          <div className="keeco-plugin-compare">
            <section>
              <h3>{entry.status === '已加载' ? '当前生效' : '上次生效'}</h3>
              <Values inline value={configuration?.effective ?? null} />
            </section>
            <section>
              <h3>已保存</h3>
              <Values inline value={configuration?.desired ?? null} />
            </section>
          </div>
          <dl>
            <Fact label="提交记录">
              {lastConfig
                ? stamp(lastConfig.at) + ' · ' + lastConfig.actor
                : configuration?.savedAt
                  ? stamp(configuration.savedAt)
                  : '暂无配置提交记录'}
            </Fact>
            {entry.status === '已加载' &&
              configuration?.matchesEffective &&
              configuration.effectiveAt && (
                <Fact label="生效时间">{stamp(configuration.effectiveAt)}</Fact>
              )}
          </dl>
          <Button type="link" loading={refreshing} onClick={() => void refresh()}>
            刷新状态
          </Button>
          <Button type="text" onClick={() => setView('detail')}>
            返回详情
          </Button>
        </section>
      )}
      <Modal
        open={confirm !== undefined}
        title={'停用' + entry.name + '？'}
        overlaySize="compact"
        okText="停用插件"
        cancelText="取消"
        confirmLoading={busy}
        okButtonProps={{ danger: true, disabled: blocked || confirm !== entry.controlVersion }}
        onCancel={() => !busy && setConfirm(undefined)}
        onOk={() => confirm !== undefined && void change({ action: 'disable' }, confirm)}
      >
        <StatusNotice as="p" tone="warning">
          停用当前企业的此项安装后，新调用将无法使用此插件。配置与历史记录保留。
        </StatusNotice>
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
      </Modal>
    </section>
  );
}
