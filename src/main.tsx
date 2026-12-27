import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './hooks/useAuthEntitlement.tsx';
import { installNativeApiFetchInterceptor, isNativeCapacitor } from './lib/apiBase.ts';
import './index.css';

installNativeApiFetchInterceptor();

if (import.meta.env.PROD && !isNativeCapacitor()) {
  registerSW({ immediate: true });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const reg of registrations) {
        const url = reg.active?.scriptURL || reg.installing?.scriptURL || '';
        if (url.includes('dev-sw') || isNativeCapacitor()) {
          void reg.unregister();
        }
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AuthProvider>
      <App />
    </AuthProvider>
  </ErrorBoundary>
);
