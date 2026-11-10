import { useEffect, useState } from 'react';
import { Alert, Button } from '@keeco/components/basic';
import { AppearanceRow } from '@keeco/components/advanced/AppearanceSettings';
import {
  browserPushState,
  browserPushError,
  enableBrowserPush,
  disableBrowserPush,
  supportsBrowserPush
} from '@keeco/shared/notifications/browserPush';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function CompanionBrowserPush({
  accountId,
  enabled
}: {
  accountId: string;
  enabled: boolean;
}) {
  const [state, setState] = useState<Awaited<ReturnType<typeof browserPushState>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void browserPushState(accountId)
      .then((value) => {
        if (live) setState(value);
      })
      .catch(() => {
        if (live) setError('浏览器通知状态读取失败。');
      });
    return () => {
      live = false;
    };
  }, [accountId]);
  async function toggle() {
    if (!state?.publicKey) return;
    setBusy(true);
    setError('');
    try {
      if (state.enabled) await disableBrowserPush(accountId);
      else await enableBrowserPush(accountId, state.publicKey);
      setState(await browserPushState(accountId));
    } catch (error) {
      setError(browserPushError(error));
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setBusy(true);
    setError('');
    try {
      setState(await browserPushState(accountId));
    } catch {
      setError('浏览器通知状态读取失败。');
    } finally {
      setBusy(false);
    }
  }
  if (!state?.available)
    return error ? (
      <div>
        <Alert type="error" title={interfaceCopy(error)} />
        <Button type="text" loading={busy} onClick={() => void reload()}>
          {interfaceCopy('重试')}
        </Button>
      </div>
    ) : null;
  return (
    <AppearanceRow
      title={interfaceCopy('当前浏览器')}
      description={interfaceCopy(
        !supportsBrowserPush()
          ? '当前浏览器不支持后台通知。'
          : !enabled
            ? '先保存系统通知设置。'
            : state.lastStatus === 'failed'
              ? '最近一次推送失败。'
              : state.enabled
                ? '已启用'
                : '未启用'
      )}
    >
      <Button
        type="text"
        loading={busy}
        disabled={!supportsBrowserPush() || (!enabled && !state.enabled)}
        onClick={() => void toggle()}
      >
        {interfaceCopy(state.enabled ? '停用浏览器通知' : '启用浏览器通知')}
      </Button>
      {error && <Alert type="error" title={interfaceCopy(error)} />}
    </AppearanceRow>
  );
}
