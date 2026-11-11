import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ContentState } from '@keeco/components/basic/ContentState';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';

/** Composition availability is distinct from user authorization. */
export function HostFeatureBoundary({
  feature,
  children,
  actions
}: {
  feature: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return useHostFeature(feature) ? (
    children
  ) : (
    <ContentState layout="fill" title={interfaceCopy('当前入口不可用。')} actions={actions} />
  );
}

export function withHostFeature<P extends object>(Component: ComponentType<P>, feature: string) {
  return function HostFeaturePage(props: P) {
    return (
      <HostFeatureBoundary
        feature={feature}
        actions={<Link to="/session">{interfaceCopy('返回会话')}</Link>}
      >
        <Component {...props} />
      </HostFeatureBoundary>
    );
  };
}
