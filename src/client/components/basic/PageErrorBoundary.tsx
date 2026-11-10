import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ContentState } from './ContentState';
import { Button } from './Controls';
import { RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportFrontendError } from '../../shared/telemetry/rum';

interface PageErrorBoundaryProps {
  children: ReactNode;
  /** Optional label shown in the error subtitle to help locate the failure. */
  pageLabel?: string;
  /** Navigation identity; changing it clears only a previously failed page. */
  resetKey?: string;
}

interface PageErrorBoundaryState {
  error: Error | null;
  // Bumped on retry to force remount of the children subtree.
  retryKey: number;
}

export function isPageModuleLoadError(error: Error): boolean {
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk .+ failed|error loading dynamically imported module|Unable to preload CSS for /i.test(
    error.message
  );
}

/**
 * Page-level error boundary that keeps the surrounding shell (sidebar,
 * header) intact when a page component throws during render.
 *
 * Unlike RouteErrorBoundary (a router errorElement that replaces the whole
 * view via useRouteError), this is a React class boundary wrapping a layout's
 * <Outlet/>. When a page throws, only the page area is replaced with a
 * recoverable error card — navigation and the rest of the shell keep working.
 */
export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = { error: null, retryKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<PageErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surface to the console so the operational detail is not lost; a
    // production telemetry hook could forward this further.
    console.error('PageErrorBoundary caught a render error', error, info.componentStack);
    reportFrontendError(error, 'page_boundary');
  }

  componentDidUpdate(previous: PageErrorBoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState((current) => ({ error: null, retryKey: current.retryKey + 1 }));
    }
  }

  private handleRetry = () => {
    // React.lazy caches rejected imports. Remounting the same lazy component
    // cannot recover after a deployment removes its chunk. Reload only on the
    // user's explicit action so an unrelated render error cannot lose drafts.
    if (this.state.error && isPageModuleLoadError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState((current) => ({ error: null, retryKey: current.retryKey + 1 }));
  };

  render(): ReactNode {
    const { error, retryKey } = this.state;
    if (!error) {
      // `display: contents` makes this wrapper vanish from the box tree so its
      // child participates directly in the parent's layout. Several layouts
      // (e.g. the employee shell) rely on a `height: 100%` chain flowing from
      // `.app-site-content` down through the page root to an inner
      // scroll region (`.market-main`, `.core-module-main`, ...). A plain
      // block wrapper would break that chain — its `height: auto` would
      // collapse the percentage resolution and silently disable scrolling.
      // `contents` keeps the key-based remount behavior while staying
      // transparent to layout.
      return (
        <div key={retryKey} style={{ display: 'contents' }}>
          {this.props.children}
        </div>
      );
    }
    const subtitle = this.props.pageLabel
      ? interfaceCopy('{{v0}} 发生异常。请重试，或联系管理员查看服务状态。', {
          v0: this.props.pageLabel
        })
      : interfaceCopy('页面发生异常。请重试，或联系管理员查看服务状态。');
    return (
      <ContentState
        layout="fill"
        tone="error"
        title={interfaceCopy('页面加载出错')}
        description={subtitle}
        actions={
          <Button variant="outlined" icon={<RefreshCw size={14} />} onClick={this.handleRetry}>
            {isPageModuleLoadError(error) ? interfaceCopy('重新加载页面') : interfaceCopy('重试')}
          </Button>
        }
      />
    );
  }
}
