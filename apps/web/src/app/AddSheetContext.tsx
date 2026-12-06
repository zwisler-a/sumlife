import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Meal } from '@sumlife/shared';

export type AddSheetTab = 'recent' | 'search' | 'barcode' | 'photo' | 'text';
export const ADD_SHEET_TABS: readonly AddSheetTab[] = [
  'recent',
  'search',
  'barcode',
  'photo',
  'text',
];

export type AddSheetRequest = {
  meal?: Meal;
  date?: string;
  tab?: AddSheetTab;
  /** AI queue item to open in the Foto/Text tab (T11 "Analyse fertig" badge). */
  aiItemId?: string;
};

type AddSheetContextValue = {
  isOpen: boolean;
  request: AddSheetRequest;
  open: (request?: AddSheetRequest) => void;
  close: () => void;
};

const AddSheetContext = createContext<AddSheetContextValue | null>(null);

export function AddSheetProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const [request, setRequest] = useState<AddSheetRequest>({});
  const open = useCallback((req: AddSheetRequest = {}) => {
    setRequest(req);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ isOpen, request, open, close }), [isOpen, request, open, close]);
  return <AddSheetContext.Provider value={value}>{children}</AddSheetContext.Provider>;
}

/** Opens the add sheet (Zuletzt · Suche · Barcode · Foto · Text), e.g. for a specific meal. */
export function useAddSheet(): AddSheetContextValue {
  const ctx = useContext(AddSheetContext);
  if (!ctx) throw new Error('useAddSheet must be used inside <AddSheetProvider>');
  return ctx;
}
