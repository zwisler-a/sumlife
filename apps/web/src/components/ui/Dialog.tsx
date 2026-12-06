import type { ReactNode } from 'react';
import { Modal } from './Modal';

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons, e.g. Abbrechen / Löschen. */
  footer?: ReactNode;
  className?: string;
};

/** Centered modal dialog for confirmations and short forms. */
export function Dialog(props: DialogProps) {
  return <Modal placement="center" {...props} />;
}
