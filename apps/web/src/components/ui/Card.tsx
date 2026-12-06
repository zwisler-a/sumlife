import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type CardProps = HTMLAttributes<HTMLElement> & {
  title?: string;
  actions?: ReactNode;
  as?: 'section' | 'div' | 'article';
};

export function Card({
  title,
  actions,
  as: Tag = 'section',
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <Tag
      className={cn('rounded-card border border-border bg-surface p-4 shadow-sm', className)}
      {...rest}
    >
      {(title || actions) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="min-w-0 text-lg font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </Tag>
  );
}
