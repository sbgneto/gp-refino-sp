/**
 * Entry do app no SharePoint. Monta o React dentro de um SHADOW DOM, com o CSS
 * do Tailwind injetado lá dentro — assim o app fica ISOLADO dos estilos da
 * página do SharePoint (e vice-versa). O app não usa React portals, então os
 * modais (position:fixed) também vivem no shadow root e pegam o CSS.
 *
 * Carregue na página (Script Editor) com:
 *   <div id="gp-pessoal-root"></div>
 *   <script src="/teams/<SITE>/SiteAssets/gp-pessoal.js"></script>
 */
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '../../components/ConfirmProvider';
import { ToastProvider } from '../../components/ToastProvider';
import { AppSharePoint } from './AppSharePoint';
// eslint-disable-next-line import/no-unresolved
import cssText from '../index.css?inline';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5 * 60 * 1000, gcTime: 30 * 60 * 1000, retry: false, refetchOnWindowFocus: false } },
});

function montar() {
  const host = document.getElementById('gp-pessoal-root');
  if (!host) {
    const aviso = document.createElement('div');
    aviso.textContent = 'GP Pessoal: falta o <div id="gp-pessoal-root"></div> na página.';
    aviso.style.cssText = 'color:#b91c1c;font-family:sans-serif;padding:12px';
    document.body.appendChild(aviso);
    return;
  }
  if ((host as HTMLElement & { _gpMontado?: boolean })._gpMontado) return;
  (host as HTMLElement & { _gpMontado?: boolean })._gpMontado = true;

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = cssText as unknown as string;
  shadow.appendChild(style);
  const app = document.createElement('div');
  shadow.appendChild(app);

  createRoot(app).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ConfirmProvider>
          <ToastProvider>
            <Suspense fallback={null}>
              <AppSharePoint />
            </Suspense>
          </ToastProvider>
        </ConfirmProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
else montar();
