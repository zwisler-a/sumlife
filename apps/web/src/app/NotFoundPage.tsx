import { Link } from 'react-router';
import { t } from '../i18n';
import { EmptyState } from '../components/ui';

export default function NotFoundPage() {
  return (
    <EmptyState
      title={t('common.notFoundTitle')}
      description={t('common.notFoundText')}
      action={
        <Link
          to="/"
          className="min-h-tap rounded-xl bg-primary px-4 py-2.5 font-medium text-primary-fg"
        >
          {t('common.toHome')}
        </Link>
      }
    />
  );
}
