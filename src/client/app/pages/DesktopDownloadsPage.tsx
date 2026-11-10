import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useId, useState } from 'react';
import { AndroidFilled, AppleFilled, LinuxOutlined } from '@ant-design/icons';
import { ArrowDown } from 'lucide-react';
import { Button, QRCode } from '@keeco/components/basic';
import {
  desktopCatalogUrl,
  desktopDownloadRoot,
  downloadPublisherPath,
  downloadPublisherSchema,
  type DownloadPublisher
} from '@keeco/contracts/download-publisher';
import { Navigate } from 'react-router-dom';
import { readHostBridge } from '../../shared/host/hostBridge';
import { parseDesktopDownloads, type DesktopDownload } from '../../shared/host/desktopDownloads';
import './DesktopDownloadsPage.css';

export default function DesktopDownloadsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return readHostBridge() ? (
    <Navigate to="/settings?section=about" replace />
  ) : (
    <WebDownloadsPage />
  );
}

function WebDownloadsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [publisher, setPublisher] = useState<DownloadPublisher | null>(null);
  const [downloads, setDownloads] = useState<DesktopDownload[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setFailed(false);
    const options = {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)])
    } as const;
    setPublisher(null);
    async function load() {
      const configuration = await fetch(downloadPublisherPath, options);
      if (!configuration.ok) throw new Error('download_publisher_unavailable');
      const { publisher: value } = await configuration.json();
      if (value === null || abort.signal.aborted) return [];
      const configured = downloadPublisherSchema.parse(value);
      setPublisher(configured);
      const response = await fetch(desktopCatalogUrl(configured), options);
      if (!response.ok) throw new Error('download_catalog_unavailable');
      const raw = await response.text();
      if (raw.length > 32 * 1024) throw new Error('download_catalog_invalid');
      return parseDesktopDownloads(JSON.parse(raw), configured);
    }
    void load()
      .then((items) => {
        if (!abort.signal.aborted) setDownloads(items);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [attempt]);

  return (
    <section className="desktop-downloads" aria-label={interfaceCopy('下载应用')}>
      <header>
        <h1>{interfaceCopy('下载应用')}</h1>
      </header>
      {loading ? (
        <p role="status">{interfaceCopy('正在获取可用版本…')}</p>
      ) : failed ? (
        <div role="alert">
          <p>{interfaceCopy('暂时无法获取下载链接。')}</p>
          <Button type="text" onClick={() => setAttempt((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
          {publisher && (
            <a
              className="desktop-downloads-link"
              href={desktopDownloadRoot(publisher)}
              target="_blank"
              rel="noreferrer"
            >
              {interfaceCopy('下载目录')}
            </a>
          )}
        </div>
      ) : !publisher ? (
        <p role="status">{interfaceCopy('此服务未配置应用下载。')}</p>
      ) : downloads.length === 0 ? (
        <p role="status">{interfaceCopy('暂未发布安装包。')}</p>
      ) : (
        <div className="desktop-downloads-list">
          {(['win32', 'darwin', 'linux'] as const).map((platform) => (
            <PlatformDownloadCard
              key={platform}
              platform={platform}
              downloads={downloads.filter((item) => item.platform === platform)}
            />
          ))}
        </div>
      )}
      {publisher && publisher.mobilePlatforms.length > 0 && (
        <div className="mobile-downloads-list" aria-label={interfaceCopy('手机客户端下载')}>
          {publisher.mobilePlatforms.map((platform) => {
            const title = platform === 'android' ? 'Android' : 'iOS';
            const url = `${publisher.origin}/downloads/mobile/${platform}/`;
            return (
              <article className="mobile-downloads-card" key={platform}>
                {platform === 'android' ? (
                  <AndroidFilled className="desktop-downloads-icon" aria-hidden />
                ) : (
                  <AppleFilled className="desktop-downloads-icon" aria-hidden />
                )}
                <h2>
                  {title}
                  {interfaceCopy(' 客户端')}
                </h2>
                <span className="desktop-downloads-unavailable">
                  {interfaceCopy('测试版与安装说明')}
                </span>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={interfaceCopy('{{v0}} 发布页', { v0: title })}
                >
                  <QRCode value={url} size={132} />
                </a>
                <p>{interfaceCopy('扫码查看发布状态')}</p>
                <a className="mobile-downloads-link" href={url} target="_blank" rel="noreferrer">
                  {interfaceCopy('在手机上查看')}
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
  downloads
}: {
  platform: 'win32' | 'darwin' | 'linux';
  downloads: DesktopDownload[];
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const optionsId = useId();
  const title = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux';
  return (
    <div
      className={`desktop-downloads-card${open ? ' is-open' : ''}`}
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
        {platform === 'darwin' ? (
          <AppleFilled className="desktop-downloads-icon" aria-hidden />
        ) : platform === 'linux' ? (
          <LinuxOutlined className="desktop-downloads-icon" aria-hidden />
        ) : (
          <svg className="desktop-downloads-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#f25022" d="M1 1h10v10H1z" />
            <path fill="#7fba00" d="M13 1h10v10H13z" />
            <path fill="#00a4ef" d="M1 13h10v10H1z" />
            <path fill="#ffb900" d="M13 13h10v10H13z" />
          </svg>
        )}
        <span>
          {title}
          {interfaceCopy(' 客户端')}
        </span>
      </Button>
      <div className="desktop-downloads-options" id={optionsId} hidden={!open}>
        <span className="desktop-downloads-platform">{title}</span>
        {downloads.length ? (
          downloads.map((item) => (
            <a
              key={item.arch}
              className="desktop-downloads-link"
              href={item.url}
              target="_blank"
              rel="noreferrer"
            >
              {platform === 'darwin'
                ? item.arch === 'arm64'
                  ? interfaceCopy('Apple 芯片')
                  : interfaceCopy('Intel 芯片')
                : `${title} ${item.arch}`}
              <ArrowDown size={14} aria-hidden />
            </a>
          ))
        ) : (
          <span className="desktop-downloads-unavailable">{interfaceCopy('暂未提供')}</span>
        )}
      </div>
    </div>
  );
}
