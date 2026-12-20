import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type AddSheetTab = 'recent' | 'search' | 'barcode' | 'photo' | 'text';
/** Text and Foto are used most, so they come first; Text is the default tab. */
export const ADD_SHEET_TABS: readonly AddSheetTab[] = [
  'text',
  'photo',
  'search',
  'recent',
  'barcode',
];
export const DEFAULT_ADD_SHEET_TAB: AddSheetTab = 'text';

export type AddSheetRequest = {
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

/** Opens the add sheet (Text · Foto · Suche · Zuletzt with Vorlagen · Barcode), e.g. for a specific date. */
export function useAddSheet(): AddSheetContextValue {
  const ctx = useContext(AddSheetContext);
  if (!ctx) throw new Error('useAddSheet must be used inside <AddSheetProvider>');
  return ctx;
}
