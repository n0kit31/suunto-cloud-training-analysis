import React, { useState } from 'react';
import type { FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { messageFromError, remove, submitJson, useResource } from './api';
import { useLanguage } from './i18n';
import { ConnectionText, SecretInput } from './SecretInput';
import type { Connection } from './SecretInput';
import { defaultModels, providerNames } from '../../shared/providers';
import type { Provider } from '../../shared/providers';

type Settings = { configured: boolean; editable: boolean; connection?: Connection; model?: string; models?: string[] };
const keyUrls: Record<Provider, string> = {
  openai: 'https://platform.openai.com/api-keys',
  claude: 'https://platform.claude.com/settings/keys',
};

export function AISettings({ provider, onChange }: { provider: Provider; onChange: () => void }) {
  const { t } = useLanguage();
  const name = providerNames[provider];
  const settingsUrl = `/api/${provider}/settings`;
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState<Settings>();
  const [pending, setPending] = useState<'save' | 'remove' | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const settings = useResource<Settings>(settingsUrl, revision, 0);
  const data = saved ?? settings.data;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const apiKey = String(fields.get('apiKey') ?? '') || undefined;
    const chosen = String(fields.get('model') ?? '');
    const model = chosen && chosen !== data?.model ? chosen : undefined;
    if (!apiKey && !model) return setNotice({ text: 'Zapisany klucz API {provider} pozostaje bez zmian.' });
    setPending('save');
    setNotice(undefined);
    try {
      const result = await submitJson<Settings>(settingsUrl, { apiKey, model });
      form.reset();
      setSaved(result);
      setNotice({ text: apiKey ? 'Zapisano klucz API {provider}.' : 'Zapisano ustawienia {provider}.' });
      onChange();
    } catch (error) {
      setNotice({ text: messageFromError(error), error: true });
    } finally {
      setPending(null);
    }
  }

  async function deleteKey() {
    setPending('remove');
    setNotice(undefined);
    try {
      setSaved(await remove<Settings>(settingsUrl));
      setConfirmRemoval(false);
      setNotice({ text: 'Usunięto klucz API {provider} z aplikacji.' });
      onChange();
    } catch (error) {
      setNotice({ text: messageFromError(error), error: true });
    } finally {
      setPending(null);
    }
  }

  const connection = <ConnectionText connection={data?.connection} name={name}
    rejected="{provider} odrzuca ten klucz API. Sprawdź go i zapisz ponownie." />;

  return (
    <div className="panel__body">
      {settings.loading && <p role="status" className="settings-progress">
        <LoaderCircle className="spinning" size={18} aria-hidden="true" /> {t('Wczytywanie ustawień…')}
      </p>}
      {settings.error && <div className="settings-message" role="alert">
        <p>{t(settings.error)}</p>
        <button className="button" type="button" onClick={() => setRevision((value) => value + 1)}>{t('Ponów')}</button>
      </div>}
      {data?.editable && <form className="settings-form" onSubmit={(event) => void save(event)} autoComplete="off">
        <label>
          <span>{t('Klucz API {provider}', { provider: name })}</span>
          <SecretInput name="apiKey" saved={data.configured} maxLength={1024} connection={data.connection} />
        </label>
        {connection}
        {data.model && <>
          <label>
            <span>Model</span>
            <select key={data.model} name="model" defaultValue={data.model}>
              {[...new Set([data.model, ...data.models ?? []])].map((model) => <option key={model} value={model}>
                {model === defaultModels[provider] ? t('{model} (domyślny)', { model }) : model}
              </option>)}
            </select>
          </label>
          {data.models && !data.models.includes(data.model) && <p role="alert" className="text-error">
            {t('Ten klucz nie ma dostępu do modelu {model}. Wybierz inny i zapisz.', { model: data.model })}
          </p>}
          <p className="muted">
            {t('Listę modeli podaje {provider}, więc nowe pojawią się tu same. Droższy model zwiększa koszt każdej analizy.', { provider: name })}
          </p>
        </>}
        {provider === 'claude' && <p className="muted">
          {t('Tworząc klucz Claude, przypisz go do jednego obszaru roboczego.')}
        </p>}
        <div className="settings-footer">
          <a href={keyUrls[provider]} target="_blank" rel="noreferrer">
            {t('Utwórz klucz w {provider}', { provider: name })}
          </a>
          <button type="submit" className="button button--primary" disabled={Boolean(pending) || confirmRemoval}>
            {pending === 'save' && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
            {t(pending === 'save' ? 'Zapisywanie…' : 'Zapisz')}
          </button>
        </div>
        {data.configured && (confirmRemoval ? <div className="settings-removal" role="group" aria-label={t('Usuwanie klucza API')}>
          <p>{t('Usunąć zapisany klucz API {provider} z aplikacji?', { provider: name })}</p>
          <div className="settings-removal__actions">
            <button type="button" className="button" disabled={Boolean(pending)} onClick={() => setConfirmRemoval(false)}>{t('Anuluj')}</button>
            <button type="button" className="button button--primary" disabled={Boolean(pending)} onClick={() => void deleteKey()}>
              {pending === 'remove' && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
              {t('Usuń klucz')}
            </button>
          </div>
        </div> : <button type="button" className="button button--quiet settings-remove" disabled={Boolean(pending)}
          onClick={() => setConfirmRemoval(true)}>{t('Usuń zapisany klucz')}</button>)}
        {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-error' : undefined}>
          {t(notice.text, { provider: name })}
        </p>}
      </form>}
      {data && !data.editable && <>
        <p className="muted">
          {t(data.configured ? 'Klucz API {provider} jest ustawiony w konfiguracji workera.'
            : 'Klucz API {provider} ustawia się w konfiguracji workera.', { provider: name })}
        </p>
        {connection}
      </>}
    </div>
  );
}
