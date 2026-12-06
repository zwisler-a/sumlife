import { t } from '../../i18n';
import { cn } from './cn';

export type SpinnerProps = { size?: 'sm' | 'md' | 'lg'; label?: string; className?: string };

const sizes = { sm: 'size-4 border-2', md: 'size-6 border-2', lg: 'size-10 border-4' };

export function Spinner({ size = 'md', label, className }: SpinnerProps) {
  return (
    <span role="status" className={cn('inline-flex items-center', className)}>
      <span
        aria-hidden="true"
        className={cn(
          'animate-spin rounded-full border-current border-r-transparent',
          sizes[size],
        )}
      />
      <span className="sr-only">{label ?? t('common.loading')}</span>
    </span>
  );
}
