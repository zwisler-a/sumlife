import { useEffect, type ReactNode } from 'react';
import { pb } from '../api/pocketbase';
import { installDebugHandle } from './debug';
import { initDataSession, signOut } from './session';

/** Opens the signed-in user's local database and starts syncing (wrapped in AppProviders). */
export function DataProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const manager = initDataSession(pb);
    installDebugHandle(manager, () => signOut(pb));
  }, []);
  return children;
}
