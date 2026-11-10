import type { ReactNode } from 'react';
import { ConfigProvider } from '../basic';
import './ManagementList.css';

/** Management list surface: shared toolbar, table controls and pagination chrome.
 * The page supplies columns, permissions, query state and actions. */
export function ManagementList({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider
      theme={{
        token: { controlInteractiveSize: 16 },
        components: { Table: { headerBorderRadius: 0 } }
      }}
    >
      <div className="keeco-management-list">{children}</div>
    </ConfigProvider>
  );
}

/** Keep the supplied design's column proportions when the list grows wider. */
export function managementListColumnWidth(designWidth: number): string {
  return `${(designWidth / 1152) * 100}%`;
}

export function ManagementListSortIcon({ sortOrder }: { sortOrder?: string | null }) {
  return (
    <span className="keeco-management-list-sort" data-active={Boolean(sortOrder)} aria-hidden>
      {sortOrder === 'ascend' ? '↑' : sortOrder === 'descend' ? '↓' : '↕'}
    </span>
  );
}
