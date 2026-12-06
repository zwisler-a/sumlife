import type { ReactNode } from 'react';
import { EmptyState } from './ui';

/** Skeleton page used by T01 placeholders until the owning feature task replaces it. */
export function PlaceholderPage({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      <EmptyState title={title} description={text} />
      {children}
    </div>
  );
}
