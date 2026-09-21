import { useMemo, useState } from 'react';
import { App, Button, Popconfirm, Radio } from 'antd';
import { Copy } from 'lucide-react';
import {
  useMyExternalIdentities,
  useIssueChannelBinding,
  useUnbindMyExternalIdentity
} from '@tlaic/shared/hooks';
import { formatFullDateTime } from '@tlaic/shared/domain';

type ChannelProvider = 'wechat' | 'telegram';

const PROVIDER_OPTIONS: Array<{ value: ChannelProvider; label: string }> = [
  { value: 'wechat', label: '微信公众号' },
  { value: 'telegram', label: 'Telegram' }
];

function providerLabel(provider: string): string {
  return PROVIDER_OPTIONS.find((item) => item.value === provider)?.label ?? provider;
}

function providerInstruction(provider: ChannelProvider, code: string): string {
  if (provider === 'wechat') return `在微信公众号会话中回复：绑定 ${code}`;
  return `在 Telegram 中向机器人发送：/start ${code}`;
}

export default function ProfileChannelBindingsSection() {
  const { message } = App.useApp();
  const bindings = useMyExternalIdentities();
  const unbind = useUnbindMyExternalIdentity();
  const issue = useIssueChannelBinding();
  const [provider, setProvider] = useState<ChannelProvider>('wechat');
  const issued = issue.data
    ? { provider, code: issue.data.code, expiresInSeconds: issue.data.expiresInSeconds }
    : undefined;

  const channelRows = useMemo(() => {
    return (bindings.data?.items ?? [])
      .filter((item) => item.provider === 'wechat' || item.provider === 'telegram')
      .map((item) => ({
        key: item.id,
        provider: item.provider as ChannelProvider,
        openId: item.displayNameSnapshot || item.openId,
        boundAt: item.boundAt
      }));
  }, [bindings.data]);

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      message.success('绑定码已复制');
    } catch {
      message.error('复制失败，请手动复制');
    }
  }

  return (
    <form
      className="app-settings-form tlaic-appearance"
      aria-label="渠道绑定"
      onSubmit={(event) => event.preventDefault()}
    >
      <section className="tlaic-appearance-row-panel">
        <div className="tlaic-appearance-row">
          <div className="tlaic-appearance-row-heading">
            <strong>获取绑定码</strong>
            <small>10 分钟有效，只能用一次。</small>
          </div>
          <div className="app-settings-bind-controls">
            <Radio.Group
              className="tm-option-switch"
              options={PROVIDER_OPTIONS}
              value={provider}
              optionType="button"
              disabled={issue.isPending}
              onChange={(event) => {
                issue.reset();
                setProvider(event.target.value as ChannelProvider);
              }}
            />
            <Button
              type="primary"
              loading={issue.isPending}
              onClick={() => {
                issue.reset();
                issue.mutate(provider);
              }}
            >
              生成绑定码
            </Button>
          </div>
          {issued ? (
            <div className="app-settings-bind-code">
              <div className="app-settings-bind-code-row">
                <code>{issued.code}</code>
                <Button
                  size="small"
                  icon={<Copy size={14} />}
                  onClick={() => void copyCode(issued.code)}
                >
                  复制
                </Button>
              </div>
              <small>
                {providerLabel(issued.provider)} · {Math.floor(issued.expiresInSeconds / 60)}{' '}
                分钟内有效
              </small>
              <p>{providerInstruction(issued.provider, issued.code)}</p>
            </div>
          ) : null}
        </div>
      </section>
      <section className="tlaic-appearance-row-panel">
        <div className="tlaic-appearance-row">
          <div className="tlaic-appearance-row-heading">
            <strong>已绑定</strong>
          </div>
          {bindings.isLoading ? (
            <p className="app-settings-form-lead">正在读取…</p>
          ) : channelRows.length ? (
            <ul className="app-settings-bound-list">
              {channelRows.map((row) => (
                <li key={row.key}>
                  <div>
                    <strong>{providerLabel(row.provider)}</strong>
                    <small>{row.openId}</small>
                    {row.boundAt ? <small>{formatFullDateTime(row.boundAt)}</small> : null}
                  </div>
                  <Popconfirm
                    title="解绑后该渠道不能再触发智能体。"
                    onConfirm={() => unbind.mutate(row.provider)}
                    okText="解绑"
                    cancelText="取消"
                  >
                    <Button
                      danger
                      size="small"
                      loading={unbind.isPending && unbind.variables === row.provider}
                    >
                      解绑
                    </Button>
                  </Popconfirm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="app-settings-form-lead">还没有绑定渠道。</p>
          )}
        </div>
      </section>
    </form>
  );
}
