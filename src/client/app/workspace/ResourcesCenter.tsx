import type { ReactNode } from 'react';
import { Tabs } from '@keeco/components/basic';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ResourcesCenter.css';

import { materialSections, materialSection } from './MaterialsNavigation';
export function ResourcesCenter({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const section = materialSection(location.pathname, location.search);
  const shellNavigation = useDesktopWindow()?.navigationProvided === true;
  return (
    <div className="resources-center">
      {section !== 'all' && (
        <h1 className="resources-center-heading">
          {interfaceCopy(materialSections.find((item) => item.key === section)!.label)}
        </h1>
      )}
      {shellNavigation ? null : (
        <Tabs
          aria-label={interfaceCopy('资料分类')}
          activeKey={section}
          items={materialSections.map((item) => ({
            key: item.key,
            label: interfaceCopy(item.label)
          }))}
          onChange={(key) => {
            const next = materialSections.find((item) => item.key === key);
            if (next) navigate(next.href);
          }}
        />
      )}
      <div className="resources-center-content">{children}</div>
    </div>
  );
}
