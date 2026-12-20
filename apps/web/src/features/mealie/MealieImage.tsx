import { useEffect, useState } from 'react';
import type { MealieImageSize } from '@sumlife/shared';
import { cn } from '../../components/ui';
import { fetchMealieImage } from './mealieApi';

/** A recipe image loaded through Sumlife's image proxy; a neutral tile when there is none. */
export function MealieImage({
  id,
  hasImage,
  size,
  className,
}: {
  id: string;
  hasImage: boolean;
  size: MealieImageSize;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!hasImage) return;
    const controller = new AbortController();
    let url: string | null = null;
    fetchMealieImage(id, size, controller.signal).then(
      (u) => {
        url = u;
        setSrc(u);
      },
      () => setSrc(null),
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, size, hasImage]);
  return src ? (
    <img src={src} alt="" className={cn('rounded-xl object-cover', className)} />
  ) : (
    <div aria-hidden="true" className={cn('rounded-xl bg-surface-2', className)} />
  );
}
