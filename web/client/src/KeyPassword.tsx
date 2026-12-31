import React, { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { messageFromError, remove, submitJson } from './api';
import { useLanguage } from './i18n';

const texts = {
  locked: ['Zapisane klucze są zaszyfrowane. Podaj hasło, aby je odblokować do następnego restartu aplikacji.', 'Odblokuj'],
  none: ['Ustaw hasło, które zaszyfruje klucze Suunto, OpenAI i Claude. Aplikacja go nie zapisuje, więc po każdym jej restarcie podasz je ponownie. Zapamiętaj je: zapomnianego hasła nie da się odzyskać.', 'Ustaw hasło'],
  unlocked: ['Klucze są zaszyfrowane Twoim hasłem. Nowe hasło nie wymaga ponownego wpisywania kluczy.', 'Zmień hasło'],
} as const;

/** Unlocks the saved keys, or sets or changes the password that encrypts them. */
export function KeyPassword({ protection, onChange, onUnlocked, onSaved }: {
  protection: keyof typeof texts; onChange: () => void; onUnlocked: () => void; onSaved: () => void;
}) {
  const { t } = useLanguage();
  const [pending, setPending] = useState<'save' | 'reset' | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const noticeText = useRef<HTMLParagraphElement>(null);
  // The first password replaces the form with the one for changing it, which would drop the focus.
  useEffect(() => { if (notice && !notice.error) noticeText.current?.focus(); }, [notice]);
  const locked = protection === 'locked';
  const [description, label] = texts[protection];

  async function run(kind: 'save' | 'reset', operation: () => Promise<unknown>, done: () => void) {
    setPending(kind);
    setNotice(undefined);
    try {
      await operation();
      done();
      onChange();
    } catch (error) {
      setNotice({ text: messageFromError(error), error: true });
    } finally {
      setPending(null);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const [password, repeated, current] = ['password', 'repeated', 'current'].map((name) => String(fields.get(name) ?? ''));
    if (!locked && password !== repeated) return setNotice({ text: 'Hasła się różnią.', error: true });
    void run('save', () => submitJson(locked ? '/api/password/unlock' : '/api/password',
      protection === 'unlocked' ? { password, current } : { password }), () => {
      form.reset();
      if (locked) onUnlocked();
      else {
        onSaved();
        setNotice({ text: 'Zapisano nowe hasło.' });
      }
    });
  }

  const field = (name: string, text: string, isNew: boolean) => <label>
    <span>{t(text)}</span>
    <input name={name} type="password" autoComplete={isNew ? 'new-password' : 'current-password'}
      minLength={isNew ? 12 : undefined} maxLength={256} required />
  </label>;

  return (
    <div className="panel__body">
      <form key={protection} className="settings-form" onSubmit={save}>
        <p className="muted">{t(description)}</p>
        {/* Password managers file the password under this name. */}
        <input type="text" name="username" autoComplete="username" value="Suunto Cloud" readOnly hidden />
        {protection === 'unlocked' && field('current', 'Obecne hasło', false)}
        {field('password', locked ? 'Hasło' : 'Nowe hasło (co najmniej 12 znaków)', !locked)}
        {!locked && field('repeated', 'Powtórz nowe hasło', true)}
        <div className="settings-footer settings-footer--end">
          <button type="submit" className="button button--primary" disabled={Boolean(pending) || confirmReset}>
            {pending === 'save' && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
            {t(label)}
          </button>
        </div>
        {locked && (confirmReset ? <div className="settings-removal" role="group" aria-label={t('Zapomniane hasło')}>
          <p>{t('Bez hasła nie da się odczytać zapisanych kluczy. Usunąć je i ustawić nowe hasło? Klucze wpiszesz ponownie i jeszcze raz zalogujesz się do Suunto. Treningi, starty i interpretacje zostaną.')}</p>
          <div className="settings-removal__actions">
            <button type="button" className="button" disabled={Boolean(pending)} onClick={() => setConfirmReset(false)}>{t('Anuluj')}</button>
            <button type="button" className="button button--primary" disabled={Boolean(pending)}
              onClick={() => void run('reset', () => remove('/api/password'), () => setConfirmReset(false))}>
              {pending === 'reset' && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
              {t('Usuń klucze')}
            </button>
          </div>
        </div> : <button type="button" className="button button--quiet settings-remove" disabled={Boolean(pending)}
          onClick={() => setConfirmReset(true)}>{t('Nie pamiętam hasła')}</button>)}
      </form>
      {notice && <p ref={noticeText} tabIndex={-1} role={notice.error ? 'alert' : 'status'}
        className={`settings-notice${notice.error ? ' text-error' : ''}`}>{t(notice.text)}</p>}
    </div>
  );
}
