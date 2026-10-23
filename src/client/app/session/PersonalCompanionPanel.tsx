import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { personalCompanionApi } from './personalCompanionApi';
import './personalCompanion.css';

export function PersonalCompanionPanel({ sessionId }: { sessionId: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    let pending = false;
    const visit = (retry = false) => {
      if (pending) return;
      pending = true;
      void personalCompanionApi
        .visit(Intl.DateTimeFormat().resolvedOptions().timeZone, retry)
        .then((result) => {
          if (active) setError(result.status === 'failed' ? '问候未完成，可以重试。' : '');
        })
        .catch(() => {
          if (active) setError('问候暂时未能发出，可以继续聊天。');
        })
        .finally(() => {
          pending = false;
        });
    };
    visit(reload > 0);
    const focus = () => visit();
    const visible = () => {
      if (document.visibilityState === 'visible') visit();
    };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [sessionId, reload]);
  if (!error) return null;
  return (
    <section className="personal-companion-panel" aria-label={interfaceCopy('交心')}>
      <p role="alert">
        {error}{' '}
        <ControlButton className="sess-text-button" onClick={() => setReload((value) => value + 1)}>
          {interfaceCopy('重试')}
        </ControlButton>
      </p>
    </section>
  );
}
