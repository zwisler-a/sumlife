import type { ReactNode } from 'react';
import { Modal } from './Modal';

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  hideTitle?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
};

/** Bottom sheet (mobile-first modal anchored to the bottom edge). */
export function Sheet(props: SheetProps) {
  return <Modal placement="bottom" {...props} />;
}
