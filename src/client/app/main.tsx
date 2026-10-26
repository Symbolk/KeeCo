import { ApplicationUIProvider } from './plugins/runtime';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { CommunityModelHubBootstrap } from '../shared/hooks/useCommunityModelHub';
import 'reflect-metadata';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@keeco/components/basic/reset.css';
import '../admin/styles.css';
import './styles.css';
import { setClientApp } from '@keeco/shared/api/runtime';
import { AuthProvider } from '@keeco/shared/auth/core';
import { BrandingProvider } from '@keeco/shared/branding/provider';
import { setupI18n } from '@keeco/shared/domain/i18n';
import { initFrontendTelemetry, reportFrontendError } from '@keeco/shared/telemetry';
import { router } from './routes';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false
    }
  }
});

setClientApp('app');
setupI18n();
initFrontendTelemetry('app');
async function startApplication() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('designSuite')) {
    const { installDesignSuite } = await import('./pages/dev/installDesignSuite');
    installDesignSuite();
  }
  ReactDOM.createRoot(document.getElementById('root')!, {
    onUncaughtError: (error) => reportFrontendError(error, 'root', 'app'),
    onRecoverableError: (error) => reportFrontendError(error, 'react_recoverable', 'app')
  }).render(
    // The workflow editor still double-registers services under React StrictMode.
    // Re-enable StrictMode after that upstream lifecycle issue is resolved.
    <QueryClientProvider client={queryClient}>
      <BrandingProvider app="app">
        <AuthProvider>
          <CommunityModelHubBootstrap />
          <ApplicationUIProvider synchronize>
            <RouterProvider router={router} />
          </ApplicationUIProvider>
          {import.meta.env.DEV && new URLSearchParams(location.search).has('designSuite') ? (
            <aside
              aria-label={interfaceCopy('设计联调数据')}
              style={{
                position: 'fixed',
                bottom: 8,
                left: 268,
                zIndex: 90,
                padding: '4px 9px',
                borderRadius: 6,
                fontSize: 'calc(11px * var(--tlaic-font-size-scale, 1))',
                color: '#687386',
                background: '#fff',
                border: '1px solid #e4e8ef',
                pointerEvents: 'none'
              }}
            >
              {interfaceCopy('设计联调 · 本地演示数据')}
            </aside>
          ) : null}
        </AuthProvider>
      </BrandingProvider>
    </QueryClientProvider>
  );
}
void startApplication();
