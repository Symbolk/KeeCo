import type { ReactNode } from 'react';
import { useState } from 'react';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useLocation } from 'react-router-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ResourcesCenter.css';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';

import {
  MaterialsMobileHead,
  MaterialsNavigation,
  materialSections,
  materialSection
} from './MaterialsNavigation';
import { HeadingToolsContext } from './MaterialsCatalog';

export function ResourcesCenter({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const compact = useCompactViewport();
  const section = materialSection(location.pathname, location.search);
  const params = new URLSearchParams(location.search);
  const memoryDetail = section === 'memory' && params.has('scope');
  const showingDetail = (section === 'templates' && Boolean(params.get('id'))) || memoryDetail;
  const shellNavigation = useDesktopWindow()?.navigationProvided === true;
  const entry = materialSections.find((item) => item.key === section);
  const [toolsNode, setToolsNode] = useState<HTMLDivElement | null>(null);
  return (
    <div className="resources-center">
      <HeadingToolsContext.Provider value={toolsNode}>
        {!shellNavigation &&
          (compact ? (
            !memoryDetail && <MaterialsMobileHead current={section} />
          ) : (
            <MaterialsNavigation current={section} />
          ))}
        <div className="resources-center-main">
          {!compact && !showingDetail && (
            <header className="resources-heading">
              <h1>{interfaceCopy(entry?.label ?? (section === 'meetings' ? '会议' : '全部'))}</h1>
              <div className="resources-heading-tools" ref={setToolsNode} />
            </header>
          )}
          <div className="resources-center-content">{children}</div>
        </div>
      </HeadingToolsContext.Provider>
    </div>
  );
}
