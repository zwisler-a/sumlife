import { Link } from 'react-router';
import { t } from '../i18n';

// T17: like EmptyState, but with a real level-1 heading (every page has one, for screen reader
// navigation by headings).
export default function NotFoundPage() {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <h1 className="text-lg font-semibold">{t('common.notFoundTitle')}</h1>
      <p className="max-w-sm text-muted">{t('common.notFoundText')}</p>
      <Link
        to="/"
        className="min-h-tap rounded-xl bg-primary px-4 py-2.5 font-medium text-primary-fg"
      >
        {t('common.toHome')}
      </Link>
    </div>
  );
}
