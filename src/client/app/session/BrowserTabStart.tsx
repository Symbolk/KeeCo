import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useRef, useState } from 'react';
import { BrowserToolbar } from '@keeco/components/advanced/BrowserToolbar';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { googleSearchUrl } from '@keeco/shared/browserAddress';
import googleWordmark from '@keeco/shared/assets/logos/google-wordmark.png';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';
import './InteractionView.css';

export function BrowserTabStart({
  onOpen,
  sessionId
}: {
  sessionId?: string | undefined;
  onOpen: (resource: InteractionResourceSummary) => boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const mounted = useRef(false);
  const pending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const navigate = async (url: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const resource = await interactionsApi.launch({
        kind: 'browser',
        url,
        ...(sessionId ? { sessionId } : {})
      });
      if (!mounted.current || !onOpen({ ...resource, title: url, url }))
        await interactionsApi.stop(resource.resourceId, 'browser-tab-closed-during-launch');
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : interfaceCopy('网页打开失败'));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <section className="ix-browser-launcher" aria-label={interfaceCopy('浏览器窗口')}>
      <BrowserToolbar onNavigate={(url) => void navigate(url)} disabled={busy} newTab />
      <div className="ix-browser-home">
        <div className="ix-browser-home-content">
          <img
            className="ix-browser-google-logo"
            src={googleWordmark}
            alt="Google"
            width={272}
            height={92}
          />
          <form
            className="ix-browser-google-search"
            role="search"
            aria-label={interfaceCopy('Google 搜索')}
            onSubmit={(event) => {
              event.preventDefault();
              if (query.trim() && !busy) void navigate(googleSearchUrl(query));
            }}
          >
            <UnifiedSearchInput
              presentation="prominent"
              role="searchbox"
              variant="outlined"
              value={query}
              onChange={setQuery}
              allowClear={false}
              autoComplete="off"
              inputMode="search"
              enterKeyHint="search"
              disabled={busy}
              placeholder={interfaceCopy('在 Google 上搜索')}
              aria-label={interfaceCopy('Google 搜索')}
              searchLabel={interfaceCopy('使用 Google 搜索')}
              showSearchButton={!!query.trim()}
              onSearch={(text) => {
                if (text.trim()) void navigate(googleSearchUrl(text));
              }}
              onPressEnter={(event) => event.preventDefault()}
            />
          </form>
          {busy && (
            <StatusNotice as="p" tone="loading" className="ix-browser-start-hint" role="status">
              {interfaceCopy('正在打开…')}
            </StatusNotice>
          )}
          {error && (
            <StatusNotice as="p" tone="error" className="sess-ix-error" role="alert">
              {error}
            </StatusNotice>
          )}
        </div>
      </div>
    </section>
  );
}
