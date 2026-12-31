import React from 'react';
import { CircleCheck } from 'lucide-react';
import { useLanguage } from './i18n';

export type Connection = 'ok' | 'rejected' | 'unknown';

// A key or password field. The server never returns a saved value, so asterisks only show that one exists.
export function SecretInput({ name, saved, maxLength, connection }: {
  name: string; saved: boolean; maxLength: number; connection?: Connection;
}) {
  const { t } = useLanguage();
  const connected = saved && connection === 'ok';
  return <span className={connected ? 'key-field key-field--connected' : 'key-field'}>
    <input name={name} type="password" autoComplete="new-password" maxLength={maxLength} required={!saved}
      placeholder={saved ? '****************' : undefined}
      aria-description={saved ? t('Zapisany · wpisz, aby zmienić') : undefined} />
    {connected && <CircleCheck size={20} aria-hidden="true" />}
  </span>;
}

export function ConnectionText({ connection, name, rejected }: { connection?: Connection; name: string; rejected: string }) {
  const { t } = useLanguage();
  if (!connection) return null;
  const [style, text] = connection === 'ok' ? ['text-success', 'Połączono z {provider}.']
    : connection === 'rejected' ? ['text-error', rejected] : ['muted', 'Nie udało się potwierdzić połączenia z {provider}.'];
  return <p role="status" className={style}>{t(text, { provider: name })}</p>;
}
