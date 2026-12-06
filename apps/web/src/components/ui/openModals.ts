import { useSyncExternalStore } from 'react';

/**
 * Counts open modals (Sheet, Dialog) so other overlays can move out of their way:
 * the toast stack moves to the top edge while a modal is open (ADR-0054).
 */
let openCount = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Registers one open modal; returns the function that unregisters it. */
export function registerOpenModal(): () => void {
  openCount += 1;
  emit();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    openCount -= 1;
    emit();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => openCount > 0;

/** True while at least one modal is open. */
export function useAnyModalOpen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
