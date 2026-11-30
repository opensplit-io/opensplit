import { Link } from '@tanstack/react-router';
import { useT } from '../lib/i18n';

export function NotFoundPage() {
  const t = useT();
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 text-center">
      <p className="text-5xl">🧭</p>
      <h1 className="text-xl font-semibold">{t('notFound.title', 'This page does not exist')}</h1>
      <Link to="/" className="text-sm font-medium text-brand-600 hover:underline dark:text-brand-200">
        {t('notFound.home', 'Go to the dashboard')}
      </Link>
    </div>
  );
}
