import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { useAnyModalOpen } from './openModals';

export type ToastOptions = {
  message: string;
  /** Optional action button, e.g. "Rückgängig". */
  action?: { label: string; onAction: () => void };
  variant?: 'info' | 'success' | 'error';
  /** Auto-dismiss after ms (default 5000, LOG-8 undo window). */
  duration?: number;
};

type ToastItem = ToastOptions & { id: number };

type ToastContextValue = {
  show: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export const DEFAULT_TOAST_DURATION = 5000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const show = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    // A new plain confirmation replaces older plain confirmations, so quick repeat logging
    // shows one toast instead of a growing stack. Toasts with an action (undo) and errors stay.
    setToasts((list) => [
      ...(isPlainConfirmation(options) ? list.filter((t) => !isPlainConfirmation(t)) : list),
      { ...options, id },
    ]);
    return id;
  }, []);
  // While a sheet or dialog is open, the stack moves to the top edge so it does not cover the
  // sheet's content (ADR-0054).
  const modalOpen = useAnyModalOpen();

  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        data-placement={modalOpen ? 'top' : 'bottom'}
        className={cn(
          'pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4',
          modalOpen ? 'top-[calc(env(safe-area-inset-top)+0.75rem)]' : 'bottom-24',
        )}
      >
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} onDismiss={() => dismiss(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function isPlainConfirmation(toast: ToastOptions): boolean {
  return !toast.action && toast.variant !== 'error';
}

function ToastView({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  // Keep the timer stable across re-renders (e.g. when the stack moves to the top), so moving
  // a toast does not restart its countdown.
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    const timer = setTimeout(
      () => onDismissRef.current(),
      toast.duration ?? DEFAULT_TOAST_DURATION,
    );
    return () => clearTimeout(timer);
  }, [toast.duration]);

  return (
    <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto flex w-full max-w-content items-center gap-3 rounded-xl px-4 py-2 shadow-lg',
        toast.variant === 'error' ? 'bg-danger text-danger-fg' : 'bg-fg text-bg',
      )}
    >
      <span className="flex-1">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="min-h-tap rounded-lg px-3 font-semibold underline"
          onClick={() => {
            toast.action?.onAction();
            onDismiss();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
