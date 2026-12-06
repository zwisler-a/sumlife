import type { ReactNode } from 'react';
import { ToastProvider } from '../components/ui';
import { AddSheetProvider } from './AddSheetContext';

/** App-wide providers. Feature tasks may wrap additional providers here (additive). */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <AddSheetProvider>{children}</AddSheetProvider>
    </ToastProvider>
  );
}
