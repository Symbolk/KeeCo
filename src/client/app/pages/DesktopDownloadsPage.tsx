import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ArrowDownToLine } from 'lucide-react';
import { Button, ContentState } from '@keeco/components/basic';
import { desktopDownloadRoot } from '@keeco/contracts/download-publisher';
import { useApplicationDownloads } from '../../shared/host/useApplicationDownloads';
import { mobileInstallerUrl, type DesktopDownload } from '../../shared/host/desktopDownloads';
import {
  downloadArchLabel,
  DownloadPlatformIcon,
  downloadPlatformNames
} from '../components/DownloadPlatformIcon';
import { MobileDownloadCode } from '../components/MobileDownloadCode';
import './DesktopDownloadsPage.css';

function formatInstallerSize(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 'GB' : 'MB';
  return `${(bytes / (unit === 'GB' ? 1024 ** 3 : 1024 ** 2)).toLocaleString(undefined, {
    maximumFractionDigits: 1
  })} ${unit}`;
}

/** iPadOS can report a desktop Mac user agent. */
function detectDesktopPlatform(): 'win32' | 'darwin' | 'linux' | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return null;
  if (/Mac/i.test(ua)) return navigator.maxTouchPoints > 1 ? null : 'darwin';
  if (/Win/i.test(ua)) return 'win32';
  if (/Linux|X11/i.test(ua) && !/Android/i.test(ua)) return 'linux';
  return null;
}

export default function DesktopDownloadsPage() {
  useInterfaceLanguage();
  const { publisher, downloads, loading, failed, retry } = useApplicationDownloads();
  const currentPlatform = detectDesktopPlatform();

  return (
    <section className="desktop-downloads" aria-label={interfaceCopy('下载应用')}>
      <header>
        <h1>{interfaceCopy('下载应用')}</h1>
      </header>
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
            const url = mobileInstallerUrl(publisher, platform);
            return (
              <article className="mobile-downloads-card" key={platform}>
                <span className="desktop-downloads-face-icon" aria-hidden="true">
                  <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
                </span>
                <h2>
                  {title}
                  {interfaceCopy(' 客户端')}
                </h2>
                {url ? (
                  <MobileDownloadCode platform={platform} url={url} size={148} />
                ) : (
                  <span className="desktop-downloads-unavailable">{interfaceCopy('暂未提供')}</span>
                )}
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
  const title = downloadPlatformNames[platform];
  return (
    <article className={`desktop-downloads-card${current ? ' is-current' : ''}`}>
      <span className="desktop-downloads-face-icon" aria-hidden="true">
        <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
      </span>
      <h2>
        {title}
        {interfaceCopy(' 客户端')}
      </h2>
      {current && <span className="desktop-downloads-current">{interfaceCopy('当前平台')}</span>}
      {downloads.length ? (
        downloads.map((item) => {
          const arch = downloadArchLabel(item);
          return (
            <div className="desktop-downloads-option" key={item.arch}>
              <Button
                className="desktop-downloads-link"
                href={item.url}
                download
                target="_blank"
                rel="noreferrer"
                color="primary"
                variant="outlined"
                icon={<ArrowDownToLine size={14} aria-hidden />}
                aria-label={interfaceCopy('下载 {{v0}}', { v0: `${title} ${arch}` })}
              >
                {arch}
              </Button>
              <small className="desktop-downloads-option-meta">
                v{item.version} · {formatInstallerSize(item.bytes)}
              </small>
            </div>
          );
        })
      ) : (
        <span className="desktop-downloads-unavailable">{interfaceCopy('暂未提供')}</span>
      )}
    </article>
  );
}
