import { ApplicationUIProvider } from './plugins/runtime';
import 'reflect-metadata';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './queryClient';
import '@keeco/components/basic/reset.css';
import '../admin/styles.css';
import './styles.css';
import { setClientApp } from '@keeco/shared/api/runtime';
import { AuthProvider } from '@keeco/components/advanced/auth/AuthProvider';
import { BrandingProvider } from '@keeco/shared/branding/provider';
import { setupI18n } from '@keeco/shared/domain/i18n';
import { initFrontendTelemetry, reportFrontendError } from '@keeco/shared/telemetry';
import { productMeasurements } from '@keeco/shared/telemetry/product';
import { loadLocalBrowserGrant } from '../shared/auth/localBrowserSocket';
import { router } from './routes';

setClientApp('app');
setupI18n();
initFrontendTelemetry('app');
productMeasurements.beginVisit();
async function startApplication() {
  await loadLocalBrowserGrant();
  ReactDOM.createRoot(document.getElementById('root')!, {
    onUncaughtError: (error) => reportFrontendError(error, 'root', 'app'),
    onRecoverableError: (error) => reportFrontendError(error, 'react_recoverable', 'app')
  }).render(
    // The workflow editor still double-registers services under React StrictMode.
    // Re-enable StrictMode after that upstream lifecycle issue is resolved.
    <QueryClientProvider client={queryClient}>
      <BrandingProvider app="app">
        <AuthProvider>
          <ApplicationUIProvider synchronize>
            <RouterProvider router={router} />
          </ApplicationUIProvider>
        </AuthProvider>
      </BrandingProvider>
    </QueryClientProvider>
  );
}
void startApplication();
