import React, { useEffect } from 'react';
import '../css/custom.css';

const GLOBAL_SETTINGS_HREF = '/settings?section=appearance';

export default function DocsSettingsRedirect() {
  useEffect(() => {
    window.location.replace(GLOBAL_SETTINGS_HREF);
  }, []);

  return (
    <main className="docs-settings-redirect" aria-live="polite">
      <p>正在前往统一设置…</p>
      <a href={GLOBAL_SETTINGS_HREF}>立即前往</a>
    </main>
  );
}
