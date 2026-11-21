import { useEffect, useState } from 'react';
import {
  desktopCatalogUrl,
  downloadPublisherPath,
  downloadPublisherSchema,
  type DownloadPublisher
} from '@keeco/contracts/download-publisher';
import { parseDesktopDownloads, type DesktopDownload } from './desktopDownloads';

export function useApplicationDownloads(includeDesktop: boolean) {
  const [publisher, setPublisher] = useState<DownloadPublisher | null>(null);
  const [downloads, setDownloads] = useState<DesktopDownload[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    const timeout = setTimeout(() => abort.abort(), 15_000);
    setLoading(true);
    setFailed(false);
    const options = {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: abort.signal
    } as const;
    setPublisher(null);
    setDownloads([]);
    async function load() {
      const configuration = await fetch(downloadPublisherPath, options);
      if (!configuration.ok) throw new Error('download_publisher_unavailable');
      const { publisher: value } = await configuration.json();
      if (value === null || abort.signal.aborted) return [];
      const configured = downloadPublisherSchema.parse(value);
      setPublisher(configured);
      if (!includeDesktop) return [];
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
        if (active) setFailed(true);
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(timeout);
      abort.abort();
    };
  }, [attempt, includeDesktop]);

  return { publisher, downloads, loading, failed, retry: () => setAttempt((value) => value + 1) };
}
