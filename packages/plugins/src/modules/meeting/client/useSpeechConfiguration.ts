import { useEffect, useState } from 'react';
import {
  ASR_PREFERENCE_CHANGED,
  fetchAsrPreference
} from '@keeco/plugins/builtin/speech/client/api/asrStream';

export type SpeechConfiguration = 'loading' | 'configured' | 'missing' | 'browser' | 'unavailable';

/** Only readiness is retained here; credentials remain owned by the shared settings surface. */
export function useSpeechConfiguration(subjectId: string | undefined, visible: boolean) {
  const [status, setStatus] = useState<SpeechConfiguration>('loading');
  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    setStatus('loading');
    const refresh = async () => {
      const request = ++revision;
      try {
        const preference = await fetchAsrPreference();
        if (cancelled || request !== revision) return;
        setStatus(
          preference.mode !== 'stream'
            ? 'browser'
            : preference.configured
              ? 'configured'
              : 'missing'
        );
      } catch {
        if (!cancelled && request === revision) setStatus('unavailable');
      }
    };
    if (subjectId && visible) {
      void refresh();
      window.addEventListener(ASR_PREFERENCE_CHANGED, refresh);
      window.addEventListener('focus', refresh);
    }
    return () => {
      cancelled = true;
      window.removeEventListener(ASR_PREFERENCE_CHANGED, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [subjectId, visible]);
  return status;
}
