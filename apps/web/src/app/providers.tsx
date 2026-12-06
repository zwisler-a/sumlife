import type { ReactNode } from 'react';
import { ToastProvider } from '../components/ui';
import { AddSheetProvider } from './AddSheetContext';
import { DataProvider } from '../data/DataProvider';

/** App-wide providers. Feature tasks may wrap additional providers here (additive). */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <DataProvider>
      <ToastProvider>
        <AddSheetProvider>{children}</AddSheetProvider>
      </ToastProvider>
    </DataProvider>
  );
}
