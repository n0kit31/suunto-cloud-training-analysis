import { useLanguage } from './i18n';
import React, { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { errorLabel } from './api';
import type { SyncResult } from './api';

export type SyncNotice = {
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
  count?: number;
  reason?: string;
  changes?: { added: number; updated: number };
};

export function syncOutcome(result: SyncResult): SyncNotice {
  const changes = result.added + result.updated ? { added: result.added, updated: result.updated } : undefined;
  if (result.status === 'failed') {
    const reason = result.error && result.error !== 'The workout could not be analyzed.'
      ? errorLabel(result.error) : undefined;
    return { tone: 'error', text: 'Synchronizacja z Suunto nie powiodła się.', reason };
  }
  if (result.failed) {
    return { tone: 'warning', text: 'Nie udało się przeanalizować wszystkich treningów. Liczba błędów ({count}).',
      count: result.failed, changes };
  }
  return {
    tone: 'success',
    changes,
    text: changes
      ? 'Synchronizacja zakończona.'
      : 'Synchronizacja zakończona. Brak nowych lub zmienionych treningów.',
  };
}

const icons = { info: Info, success: CircleCheck, warning: CircleAlert, error: CircleAlert };

export function SyncMessage({ notice }: { notice: SyncNotice }) {
  const { t } = useLanguage();
  return <>{t(notice.text, notice.count === undefined ? undefined : { count: notice.count })}
    {notice.reason && <> {t(notice.reason)}</>}
    {notice.changes && <> {t('Dodano {added}, zaktualizowano {updated}.', notice.changes)}</>}</>;
}

const fadeMs = 220; // The same time as the transition in styles.css.

export function SyncToast({ notice, dismiss }: { notice: SyncNotice | null; dismiss: () => void }) {
  const { t } = useLanguage();
  const slot = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  // The last notice stays on screen while it fades out.
  const [shown, setShown] = useState<SyncNotice | null>(null);
  // A mouse that moves over the notice pauses it. One that rests where the notice opens, as after a click
  // on the sync button, does not: browsers report it too when the page moves under it, at the same place.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const mouse = useRef<{ x: number; y: number } | null>(null);
  // The notice opens and closes only on screen. Above the visible part it would move the page the reader is on.
  if (inView && notice && notice !== shown) setShown(notice);
  // A newer notice that waits off screen keeps the previous one open, so nothing moves there.
  const open = notice !== null && shown !== null;

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(slot.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (notice) return;
    // The pointer and the focus leave a removed notice without an event.
    setHovered(false);
    setFocused(false);
    // A timer, not transitionend: with reduced motion there is no transition to wait for.
    const timer = window.setTimeout(() => setShown(null), fadeMs);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!notice || notice !== shown || paused || !inView) return;
    const delay = shown.tone === 'error' || shown.tone === 'warning' ? 8_000 : 5_000;
    const timer = window.setTimeout(dismiss, delay);
    return () => window.clearTimeout(timer);
  }, [notice, shown, paused, inView, dismiss]);

  const Icon = shown && icons[shown.tone];
  return (
    <div ref={slot} className={`sync-toast-slot${open ? ' sync-toast-slot--open' : ''}`}
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse') return;
        const { clientX: x, clientY: y } = event;
        if (mouse.current && (mouse.current.x !== x || mouse.current.y !== y)) setHovered(true);
        mouse.current = { x, y };
      }}
      onPointerLeave={() => { mouse.current = null; setHovered(false); }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <div>
        {shown && Icon && <div className={`sync-toast sync-toast--${shown.tone}`}>
          <div className="sync-toast__message" role={shown.tone === 'error' ? 'alert' : 'status'}>
            <Icon size={20} aria-hidden="true" />
            <p><SyncMessage notice={shown} /></p>
          </div>
          <button type="button" className="sync-toast__close" aria-label={t("Zamknij powiadomienie")} onClick={dismiss}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>}
      </div>
    </div>
  );
}
