import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { meetingJoinUrl, type AgendaEvent, type MeetingLaunchReceipt } from '@keeco/contracts';
import { Button } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api/client';

/** The trusted host launches clients; web-only deployments use the official invitation. */
export function OpenMeetingButton({
  eventId,
  disabled,
  nativeLaunch = false,
  directJoin = false,
  assertActive
}: {
  eventId: string;
  disabled: boolean;
  nativeLaunch?: boolean;
  directJoin?: boolean;
  assertActive: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState<string>();
  const [receipt, setReceipt] = useState<MeetingLaunchReceipt>();
  const active = useRef(true);
  const pending = useRef(false);
  const popup = useRef<Window | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      popup.current?.close();
      popup.current = null;
    };
  }, []);
  async function open() {
    if (disabled || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setFallback(undefined);
    setReceipt(undefined);
    try {
      assertActive();
      // Reserve during the user gesture so validation does not trigger popup blocking.
      try {
        popup.current = nativeLaunch ? null : window.open('about:blank', '_blank');
        if (popup.current) popup.current.opener = null;
      } catch {
        /* Desktop hosts may deny blank windows and open HTTPS externally instead. */
      }
      const { event, launch } = await apiCommand<{
        event: AgendaEvent;
        launch: MeetingLaunchReceipt | null;
      }>('/api/v1/meeting-agenda', {
        action: 'open-meeting',
        eventId
      });
      if (!active.current) return;
      assertActive();
      const url = event.joinUrl && meetingJoinUrl(event.joinUrl);
      if (!url) throw new Error('会议链接暂不可用，请刷新日程。');
      if (launch?.requested) {
        popup.current?.close();
        popup.current = null;
        setReceipt(launch);
        if (launch.target === 'client') setFallback(url);
        return;
      }
      if (popup.current && !popup.current.closed) {
        popup.current.location.replace(url);
        popup.current = null;
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
        // Browsers cannot reliably report whether an external client opened.
        setFallback(url);
      }
    } catch (cause) {
      popup.current?.close();
      popup.current = null;
      if (active.current)
        setError(
          cause instanceof Error &&
            !['Invalid request', 'Request could not be completed'].includes(cause.message)
            ? cause.message
            : '无法打开会议，请刷新日程后重试。'
        );
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <span className="meeting-agenda-launch">
      <Button
        type="text"
        className="meeting-agenda-open"
        icon={<ArrowUpRight size={16} aria-hidden="true" />}
        disabled={disabled}
        loading={busy}
        onClick={() => void open()}
      >
        打开会议
      </Button>
      {directJoin && !disabled && (
        <span className="meeting-agenda-launch-note">直接入会，音视频及录制按客户端设置</span>
      )}
      {error && !disabled && <span role="alert">{error}</span>}
      {receipt && !disabled && (
        <span role="status">
          {receipt.target === 'client'
            ? '已请求打开客户端'
            : receipt.target === 'web'
              ? '已打开官方网页'
              : '已请求打开会议'}
        </span>
      )}
      {fallback && !disabled && (
        <a
          href={fallback}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            try {
              assertActive();
            } catch {
              event.preventDefault();
              setError('日程插件已停用，请重新打开日程。');
            }
          }}
        >
          打开官方网页
        </a>
      )}
    </span>
  );
}
