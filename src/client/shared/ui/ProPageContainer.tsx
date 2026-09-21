import { PageContainer, type PageContainerProps } from '@ant-design/pro-components';
import type { ReactNode } from 'react';
import './ProPageContainer.css';

export type ProPageSurface = 'app' | 'admin';

export type ProPageContainerProps = Omit<
  PageContainerProps,
  'children' | 'title' | 'breadcrumb' | 'breadcrumbRender'
> & {
  children: ReactNode;
  surface?: ProPageSurface;
  /** Own vertical scrolling inside a fixed application shell. */
  scrollable?: boolean;
  /** Page identity is rendered by the active ProLayout shell. */
  title?: PageContainerProps['title'];
  breadcrumb?: PageContainerProps['breadcrumb'];
  breadcrumbRender?: PageContainerProps['breadcrumbRender'];
};

/**
 * Global Ant Design Pro v6 page frame shared by product and governance modules.
 * Governance shells own titles and breadcrumbs. Product pages may render their
 * own Pro page header through the same component.
 */
export function ProPageContainer({
  surface = 'app',
  ghost = true,
  className,
  children,
  scrollable = false,
  title,
  breadcrumb,
  breadcrumbRender,
  ...rest
}: ProPageContainerProps) {
  const shellOwnsHeader = surface === 'admin';

  return (
    <PageContainer
      ghost={ghost}
      className={[
        'pro-page-container',
        `${surface}-page-container`,
        surface === 'admin' && 'admin-ui-page',
        scrollable && 'app-page-container-scrollable',
        className
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
      title={shellOwnsHeader ? false : title}
      breadcrumb={shellOwnsHeader ? undefined : breadcrumb}
      breadcrumbRender={shellOwnsHeader ? false : breadcrumbRender}
    >
      {children}
    </PageContainer>
  );
}
