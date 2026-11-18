import { useState } from 'react';
import './HomeLayoutSettings.css';
import { Select } from '@keeco/components/basic';
import {
  AppearanceRow,
  appearanceSelectProps
} from '@keeco/components/advanced/AppearanceSettings';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';

export function HomeLayoutSettings() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const subjectId = authSubjectId(user);
  const [mode, setMode] = useHomeDisplayMode(subjectId);
  const [error, setError] = useState(false);
  const save = (action: () => void) => {
    try {
      action();
      setError(false);
    } catch {
      setError(true);
    }
  };
  return (
    <AppearanceRow id="settings-home-layout" title={interfaceCopy('首页布局')}>
      <div className="home-layout-controls">
        <Select
          {...appearanceSelectProps}
          aria-label={interfaceCopy('首页布局')}
          value={mode}
          options={[
            { value: 'list', label: interfaceCopy('列表') },
            { value: 'cards', label: interfaceCopy('卡片') }
          ]}
          onChange={(value) => save(() => setMode(value))}
        />
        {error && <p role="alert">{interfaceCopy('首页布局保存失败，请重试。')}</p>}
      </div>
    </AppearanceRow>
  );
}
