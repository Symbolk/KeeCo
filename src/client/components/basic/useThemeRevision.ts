import { useEffect, useState } from 'react';
import { THEME_CHANGE_EVENT } from '../../shared/themeDom';

export function useThemeRevision(): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const handleThemeChange = () => setRevision((current) => current + 1);
    window.addEventListener(THEME_CHANGE_EVENT, handleThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
  }, []);

  return revision;
}
