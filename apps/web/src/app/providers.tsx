import type { ReactNode } from 'react';
import { ToastProvider } from '../components/ui';
import { AddSheetProvider } from './AddSheetContext';
import { DataProvider } from '../data/DataProvider';
import { HealthConnectAutoSync } from '../features/health-connect/HealthConnectAutoSync';
import { UpdatePrompt } from './UpdatePrompt';

/** App-wide providers. Feature tasks may wrap additional providers here (additive). */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <DataProvider>
      <HealthConnectAutoSync />
      <ToastProvider>
        <AddSheetProvider>{children}</AddSheetProvider>
        <UpdatePrompt />
      </ToastProvider>
    </DataProvider>
  );
}
