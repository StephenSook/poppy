import '@poppy/ui/theme.css';
import '@poppy/ui/fonts.css';
import '@poppy/ui/motion.css';
import { bootArenaClient, createArenaQueryClient } from '@poppy/arena-web';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { router } from './router.tsx';

const queryClient = createArenaQueryClient();
const container = document.getElementById('root');
if (container === null) {
  throw new Error('Missing #root element');
}

if (bootArenaClient(import.meta.env.VITE_API_BASE_URL, container)) {
  createRoot(container).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
