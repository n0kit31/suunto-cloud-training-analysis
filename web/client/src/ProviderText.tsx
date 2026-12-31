import React from 'react';
import { LoaderCircle, Whistle } from 'lucide-react';
import { providerNames } from '../../shared/providers';
import type { Provider } from '../../shared/providers';
import { errorLabel } from './api';
import type { DateLabels } from './format';
import { useLanguage } from './i18n';

// One provider's generated text. Without `action` it is read-only. `named` tells two cards on one page apart.
export function ProviderText({ provider, named, dates, status, result, error, pending, action, labels }: {
  provider: Provider;
  named: boolean;
  dates: DateLabels;
  status?: string;
  result: { text: string; createdAt: number; stale?: boolean } | null;
  error?: string | null;
  pending: boolean;
  action: { available: boolean; disabled: boolean; run: () => void; openSettings: () => void } | null;
  labels: { idle: string; busy: string; retry: string; waiting: string; failed: string; hint: string; missingKey: string; stale: string };
}) {
  const { t } = useLanguage();
  const name = providerNames[provider];
  const loading = status === 'queued' || status === 'running' || pending;
  const failed = status === 'failed';

  return (
    <section className="interpretation__provider" aria-labelledby={`interpretation-${provider}`}>
      <div className="interpretation__header">
        <div className="interpretation__coach">
          <span className="sport-icon"><Whistle aria-hidden="true" /></span>
          <h3 id={`interpretation-${provider}`}>{t('Trener')}{named && ` · ${name}`}</h3>
        </div>
        {action && (action.available ? <button type="button" className="button" onClick={action.run}
          disabled={action.disabled || loading}>
          {loading && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
          {t(loading ? labels.busy : failed ? labels.retry : labels.idle)}
        </button> : <button type="button" className="button" onClick={action.openSettings}>
          {t('Ustawienia {provider}', { provider: name })}
        </button>)}
      </div>
      {loading && <p className="muted" role="status">{t(labels.waiting)}</p>}
      {failed && <p className="text-error" role="alert">{t(errorLabel(error || labels.failed))}</p>}
      {result && <>
        <p className="interpretation__meta">
          <time dateTime={new Date(result.createdAt).toISOString()}>{dates.dateTime(result.createdAt)}</time>
          {result.stale && <span className="interpretation__stale">{t(labels.stale)}</span>}
        </p>
        <p className="interpretation__text">{result.text}</p>
      </>}
      {action && <p className="muted interpretation__hint">
        {t(action.available ? labels.hint : labels.missingKey, { provider: name })}
      </p>}
    </section>
  );
}
