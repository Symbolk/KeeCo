import { StatusNotice } from '@keeco/components/basic/StatusNotice';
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
import { applicationCatalog } from '../../shared/applications/catalog';
import {
  homeApplicationIds,
  useHomeApplications
} from '../../shared/systemAppearance/homeApplications';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';

export function HomeLayoutSettings() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const subjectId = authSubjectId(user);
  const [applications, setApplications] = useHomeApplications(subjectId);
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
          mode="multiple"
          aria-label={interfaceCopy('首页应用')}
          placeholder={interfaceCopy('仅显示欢迎语')}
          allowClear
          value={applications}
          options={homeApplicationIds.map((id) => ({
            value: id,
            label: applicationCatalog[id].name
          }))}
          onChange={(value) => save(() => setApplications(value))}
        />
        {applications.length > 0 && (
          <Select
            {...appearanceSelectProps}
            aria-label={interfaceCopy('应用排列方式')}
            value={mode}
            options={[
              { value: 'cards', label: interfaceCopy('卡片') },
              { value: 'list', label: interfaceCopy('列表') }
            ]}
            onChange={(value) => save(() => setMode(value))}
          />
        )}
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {interfaceCopy('首页布局保存失败，请重试。')}
          </StatusNotice>
        )}
      </div>
    </AppearanceRow>
  );
}
