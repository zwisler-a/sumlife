import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n';
import { cn } from './cn';
import { registerOpenModal } from './openModals';

export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Visually hide the title (it stays the accessible name). */
  hideTitle?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  placement: 'bottom' | 'center';
  className?: string;
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal base for Sheet and Dialog: portal, focus trap, Escape and backdrop close,
 * focus restore, body scroll lock.
 */
export function Modal({
  open,
  onClose,
  title,
  hideTitle,
  children,
  footer,
  placement,
  className,
}: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    return registerOpenModal();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === firstItem) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && document.activeElement === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex bg-overlay',
        placement === 'bottom' ? 'items-end justify-center' : 'items-center justify-center p-4',
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'flex max-h-[90dvh] w-full flex-col bg-surface text-fg shadow-xl',
          placement === 'bottom'
            ? 'max-w-content rounded-t-3xl pb-[env(safe-area-inset-bottom)]'
            : 'max-w-md rounded-card',
          className,
        )}
      >
        <header className="flex items-center justify-between gap-2 px-4 pt-3">
          <h2 id={titleId} className={cn('text-lg font-semibold', hideTitle && 'sr-only')}>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="ml-auto inline-flex size-tap items-center justify-center rounded-full text-2xl leading-none text-muted hover:bg-surface-2"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && (
          <footer className="flex justify-end gap-2 border-t border-border p-4">{footer}</footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
