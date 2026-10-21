import { Download, RotateCw } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { useDesktopUpdate } from '../../shared/host/useDesktopUpdate';
import { readHostBridge } from '../../shared/host/hostBridge';
import './DesktopUpdateButton.css';

export function DesktopUpdateButton({
  details = false,
  collapsed = false
}: {
  details?: boolean;
  collapsed?: boolean;
}) {
  const { state, act, pending, requestError, desktop } = useDesktopUpdate();
  if (!desktop) return null;
  if (!readHostBridge()?.getUpdate)
    return details ? <p>此版本不支持应用内更新，请下载新版安装包。</p> : null;
  if (!state)
    return details ? (
      <p role="status">{requestError ? '无法读取更新状态，请重新打开此页面。' : '正在读取版本…'}</p>
    ) : null;
  const visible =
    ['available', 'downloading', 'downloaded', 'installing'].includes(state.phase) ||
    (state.phase === 'error' && state.retry !== 'check');
  if (!details && !visible) return null;
  const install = state.phase === 'downloaded' || state.retry === 'install';
  const download = state.phase === 'available' || state.retry === 'download';
  const label =
    state.phase === 'downloading'
      ? `下载中 ${Math.floor(state.percent)}%`
      : state.phase === 'installing'
        ? '正在重启…'
        : state.phase === 'checking'
          ? '检查中…'
          : install
            ? state.phase === 'error'
              ? '重试安装'
              : '重启更新'
            : download
              ? state.phase === 'error'
                ? '重试下载'
                : '下载更新'
              : '检查更新';
  const disabled =
    pending || ['disabled', 'checking', 'downloading', 'installing'].includes(state.phase);
  const error = requestError
    ? '操作未完成，请重试。'
    : state.phase === 'error'
      ? state.retry === 'check'
        ? '检查更新失败，请稍后重试。'
        : state.retry === 'download'
          ? '下载失败，当前版本可继续使用。'
          : '安装未完成，请重试或重新打开应用。'
      : null;
  return (
    <div className={`desktop-update${details ? ' desktop-update-details' : ''}`}>
      {details && (
        <p>
          当前版本 {state.currentVersion}
          {state.version ? ` · 新版本 ${state.version}` : ''}
        </p>
      )}
      {state.phase === 'disabled' ? (
        <p role="status">
          {state.error === 'update_development_build'
            ? '开发环境使用工作区代码，不安装发布更新。'
            : '此安装包尚未配置更新通道，请下载新版安装包。'}
        </p>
      ) : (
        <Button
          type="text"
          className="desktop-update-action"
          aria-label={label}
          title={
            error ??
            (state.version
              ? `更新至 ${state.version}。${install ? '请先保存当前工作。' : ''}`
              : label)
          }
          disabled={disabled}
          onClick={() => void act(install ? 'install' : download ? 'download' : 'check')}
        >
          {install ? <RotateCw size={20} aria-hidden /> : <Download size={20} aria-hidden />}
          {!collapsed && <span>{label}</span>}
        </Button>
      )}
      {details && state.phase === 'idle' && <p role="status">当前没有可用更新。</p>}
      {details && state.mode === 'manual' && state.phase === 'available' && (
        <p role="status">下载后打开安装包完成更新。</p>
      )}
      {error && (
        <span className="desktop-update-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
