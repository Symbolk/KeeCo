import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useId, useState } from 'react';
import { ArrowDown, ChevronDown } from 'lucide-react';
import { Button, ContentState, QRCode } from '@keeco/components/basic';
import { desktopDownloadRoot } from '@keeco/contracts/download-publisher';
import { useApplicationDownloads } from '../../shared/host/useApplicationDownloads';
import { mobileReleaseUrl, type DesktopDownload } from '../../shared/host/desktopDownloads';
import {
  downloadArchLabel,
  DownloadPlatformIcon,
  downloadPlatformNames
} from '../components/DownloadPlatformIcon';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import './DesktopDownloadsPage.css';

function formatInstallerSize(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 'GB' : 'MB';
  return `${(bytes / (unit === 'GB' ? 1024 ** 3 : 1024 ** 2)).toLocaleString(undefined, {
    maximumFractionDigits: 1
  })} ${unit}`;
}

/** Badges the visitor's own platform; the badge repeats the card title, so it stays aria-hidden. */
function detectDesktopPlatform(): 'win32' | 'darwin' | 'linux' | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return null;
  if (/Mac/i.test(ua)) return navigator.maxTouchPoints > 1 ? null : 'darwin';
  if (/Win/i.test(ua)) return 'win32';
  if (/Linux|X11/i.test(ua) && !/Android/i.test(ua)) return 'linux';
  return null;
}

export default function DesktopDownloadsPage() {
  const settingsLayout = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { publisher, downloads, loading, failed, retry } = useApplicationDownloads(true);
  const currentPlatform = detectDesktopPlatform();

  return (
    <section className="desktop-downloads" aria-label={interfaceCopy('下载应用')}>
      {!settingsLayout && (
        <header>
          <h1>{interfaceCopy('下载应用')}</h1>
        </header>
      )}
      {loading ? (
        <ContentState busy title={interfaceCopy('正在获取可用版本…')} />
      ) : failed ? (
        <ContentState
          tone="error"
          title={interfaceCopy('暂时无法获取下载链接。')}
          actions={
            <>
              <Button type="primary" onClick={retry}>
                {interfaceCopy('重试')}
              </Button>
              {publisher && (
                <a href={desktopDownloadRoot(publisher)} target="_blank" rel="noreferrer">
                  {interfaceCopy('下载目录')}
                </a>
              )}
            </>
          }
        />
      ) : !publisher || downloads.length === 0 ? (
        <ContentState
          title={interfaceCopy('暂无可下载版本')}
          description={interfaceCopy('你可以继续使用当前应用，安装包发布后会显示在这里。')}
        />
      ) : (
        <div className="desktop-downloads-body">
          <p className="desktop-downloads-latest">
            {interfaceCopy('最新版本 v{{v0}}', {
              v0: downloads.reduce(
                (latest, item) => (item.version > latest ? item.version : latest),
                downloads[0]?.version ?? ''
              )
            })}
          </p>
          <div className="desktop-downloads-list">
            {(['win32', 'darwin', 'linux'] as const).map((platform) => (
              <PlatformDownloadCard
                key={platform}
                platform={platform}
                downloads={downloads.filter((item) => item.platform === platform)}
                current={currentPlatform === platform}
              />
            ))}
          </div>
        </div>
      )}
      {publisher && publisher.mobilePlatforms.length > 0 && (
        <div className="mobile-downloads-list" aria-label={interfaceCopy('手机客户端下载')}>
          {publisher.mobilePlatforms.map((platform) => {
            const title = downloadPlatformNames[platform];
            const notesUrl = mobileReleaseUrl(publisher, platform);
            const directUrl =
              platform === 'android'
                ? publisher.androidApkPath && publisher.origin + publisher.androidApkPath
                : publisher.iosTestFlightUrl;
            const action =
              platform === 'android'
                ? interfaceCopy('扫码下载 APK')
                : interfaceCopy('扫码加入 TestFlight');
            return (
              <article className="mobile-downloads-card" key={platform}>
                <span className="desktop-downloads-face-icon" aria-hidden="true">
                  <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
                </span>
                <h2>
                  {title}
                  {interfaceCopy(' 客户端')}
                </h2>
                {directUrl ? (
                  <a className="mobile-downloads-link mobile-downloads-qr" href={directUrl}>
                    <QRCode value={directUrl} size={132} />
                    <span>{action}</span>
                  </a>
                ) : (
                  <span className="desktop-downloads-unavailable">
                    {platform === 'ios'
                      ? interfaceCopy('暂无 TestFlight 邀请链接')
                      : interfaceCopy('暂未提供')}
                  </span>
                )}
                <a
                  className="mobile-downloads-link"
                  href={notesUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {interfaceCopy('安装说明')}
                </a>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PlatformDownloadCard({
  platform,
  downloads,
  current
}: {
  platform: 'win32' | 'darwin' | 'linux';
  downloads: DesktopDownload[];
  current: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const optionsId = useId();
  const title = downloadPlatformNames[platform];
  const latest = downloads.reduce<DesktopDownload | null>(
    (newest, item) => (!newest || item.version > newest.version ? item : newest),
    null
  );
  return (
    <div
      className={`desktop-downloads-card${open ? ' is-open' : ''}${current ? ' is-current' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
      }}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.currentTarget.querySelector('button')?.focus();
          setOpen(false);
        }
      }}
    >
      <Button
        className="desktop-downloads-face"
        htmlType="button"
        aria-expanded={open}
        aria-controls={optionsId}
        onClick={() => setOpen(true)}
      >
        <span className="desktop-downloads-face-icon">
          <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
        </span>
        <span className="desktop-downloads-face-title">
          {title}
          {interfaceCopy(' 客户端')}
        </span>
        {current && (
          <span className="desktop-downloads-current" aria-hidden="true">
            {interfaceCopy('当前平台')}
          </span>
        )}
        {latest && (
          <span className="desktop-downloads-face-version" aria-hidden="true">
            v{latest.version}
          </span>
        )}
        <ChevronDown size={14} aria-hidden="true" className="desktop-downloads-face-chevron" />
      </Button>
      <div className="desktop-downloads-options" id={optionsId} hidden={!open}>
        <span className="desktop-downloads-platform">{title}</span>
        {downloads.length ? (
          downloads.map((item) => (
            <div className="desktop-downloads-option" key={item.arch}>
              <a
                className="desktop-downloads-link"
                href={item.url}
                target="_blank"
                rel="noreferrer"
              >
                {platform === 'win32' ? `${title} ` : ''}
                {downloadArchLabel(item)}
                <ArrowDown size={14} aria-hidden />
              </a>
              {/* Supplementary metadata; the arch label above stays the link's name. */}
              <span className="desktop-downloads-option-meta" aria-hidden="true">
                v{item.version} · {formatInstallerSize(item.bytes)}
              </span>
            </div>
          ))
        ) : (
          <span className="desktop-downloads-unavailable">{interfaceCopy('暂未提供')}</span>
        )}
      </div>
    </div>
  );
}
