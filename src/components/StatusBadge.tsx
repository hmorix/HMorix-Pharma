import type { SyncStatus } from '../types';
import { t, type Lang } from '../i18n/translations';

export function StatusBadge({
  status,
  lang,
  isPhoto = false
}: {
  status: SyncStatus;
  lang: Lang;
  isPhoto?: boolean;
}) {
  if (status === 'synced') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
        {t(lang, 'synced')}
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
        <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
        {t(lang, 'failed')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />
      {isPhoto ? t(lang, 'notUploadedNoInternet') : t(lang, 'pending')}
    </span>
  );
}
