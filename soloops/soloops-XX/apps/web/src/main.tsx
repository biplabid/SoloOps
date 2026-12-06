import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { ApiError } from './lib/api';
import { DisplayProvider } from './lib/display';
import { ToastProvider } from './ui/toast';
import { Shell } from './Shell';
import { CommandPage } from './pages/Command';
import { StudioPage } from './pages/Studio';
import { PipelinePage } from './pages/Pipeline';
import { PlannerPage } from './pages/Planner';
import { FinancePage } from './pages/Finance';
import { TaxPage } from './pages/Tax';
import { SettingsPage } from './pages/Settings';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      // Retrying a 4xx never helps; network blips and 5xx get one more try.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 1,
    },
  },
});

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { index: true, element: <CommandPage /> },
      { path: 'studio', element: <StudioPage /> },
      { path: 'pipeline', element: <PipelinePage /> },
      { path: 'planner', element: <PlannerPage /> },
      { path: 'finance', element: <FinancePage /> },
      { path: 'tax', element: <TaxPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <CommandPage /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <DisplayProvider>
          <RouterProvider router={router} />
        </DisplayProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
