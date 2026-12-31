import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from './i18n';
import { AISettings } from './AISettings';
import { KeyPassword } from './KeyPassword';
import type { Status } from './api';
import { SuuntoSettings } from './SuuntoSettings';
import { providers, providerNames } from '../../shared/providers';
import type { Provider } from '../../shared/providers';

export type SettingsSection = 'suunto' | 'password' | Provider;

export function AppSettings({ initialSection, protection, authorized, onClose, onChange }: {
  initialSection: SettingsSection; protection: Status['keyProtection']; authorized: boolean; onClose: () => void; onChange: () => void;
}) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState(initialSection);
  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
  }, []);

  const passwordOnly = protection === 'locked' || protection === 'none';

  return (
    <dialog ref={dialog} className="settings-dialog" aria-labelledby="app-settings-title" onClose={onClose}>
      <div className="panel__header">
        <h2 id="app-settings-title">{t('Ustawienia aplikacji')}</h2>
        <button type="button" className="button button--quiet settings-close" aria-label={t('Zamknij ustawienia')}
          onClick={() => dialog.current?.close()}>
          <X size={19} aria-hidden="true" />
        </button>
      </div>
      {!passwordOnly && <div className="settings-sections" role="group" aria-label={t('Sekcje ustawień')}>
        <button type="button" className="button" aria-pressed={section === 'suunto'}
          onClick={() => setSection('suunto')}>Suunto</button>
        {providers.map((provider) => <button key={provider} type="button" className="button"
          aria-pressed={section === provider} onClick={() => setSection(provider)}>{providerNames[provider]}</button>)}
        <button type="button" className="button" aria-pressed={section === 'password'}
          onClick={() => setSection('password')}>{t('Hasło')}</button>
      </div>}
      {passwordOnly || section === 'password'
        ? <KeyPassword protection={protection ?? 'unlocked'} onChange={onChange} onUnlocked={() => dialog.current?.close()}
          onSaved={() => setSection('password')} />
        : section === 'suunto' ? <SuuntoSettings authorized={authorized} />
        : <AISettings key={section} provider={section} onChange={onChange} />}
    </dialog>
  );
}
