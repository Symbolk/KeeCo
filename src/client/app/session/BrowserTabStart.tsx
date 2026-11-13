import { useEffect, useRef, useState } from 'react';
import { BrowserToolbar } from '@keeco/components/advanced/BrowserToolbar';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';
import './InteractionView.css';

/** A browser starts at its address bar; resource discovery belongs to the session. */
export function BrowserTabStart({
  onOpen,
  sessionId
}: {
  sessionId?: string | undefined;
  onOpen: (resource: InteractionResourceSummary) => boolean;
}) {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const pending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const navigate = async () => {
    if (pending.current || !address.trim()) return;
    const url = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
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
      <BrowserToolbar
        address={address}
        onAddress={setAddress}
        onNavigate={() => void navigate()}
        disabled={busy}
        autoFocus
      />
      <p className="ix-browser-start-hint" role="status">
        {busy ? interfaceCopy('正在打开…') : interfaceCopy('输入网址')}
      </p>
      {error && (
        <p className="sess-ix-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
