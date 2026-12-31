import React, { useRef, useState } from 'react';
import type { MouseEvent, ReactNode, RefObject } from 'react';
import { ArrowLeft, CircleAlert, Clock3, ExternalLink, LoaderCircle } from 'lucide-react';
import { providers, shownProviders } from '../../shared/providers';
import type { Provider } from '../../shared/providers';
import { isRaceOver } from '../../shared/races';
import type { RaceDetail as Data, RaceRun } from '../../shared/races';
import { messageFromError, remove, submitJson, useResource } from './api';
import type { Status } from './api';
import { Reading, StatePanel } from './components';
import { distance, duration, missing, numeric, pace } from './format';
import type { DateLabels } from './format';
import { useLanguage } from './i18n';
import { ProviderText } from './ProviderText';
import { RaceForm } from './RaceForm';
import { countdown, goalDifference, goalText, raceDay, runLabel, span, terrainLabels } from './race-format';

type Navigate = (event: MouseEvent<HTMLAnchorElement>) => void;
const workoutHref = (run: RaceRun) => `/workouts/${encodeURIComponent(run.id)}`;

function ResultCard({ race, dates, navigate, refresh }: { race: Data; dates: DateLabels; navigate: Navigate; refresh: () => void }) {
  const { language, t } = useLanguage();
  const current = race.resultMode === 'manual' ? race.result?.id ?? 'none' : race.resultMode;
  const [picked, setPicked] = useState<string>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const runs = useResource<{ runs: RaceRun[] }>(`/api/races/runs?date=${race.date}`, 0, 15_000);
  const listed = runs.data?.runs ?? [];
  const options = current === race.result?.id && !listed.some((run) => run.id === current) ? [race.result, ...listed] : listed;
  const value = picked ?? current;
  const difference = goalDifference(race.result?.elapsedSeconds, race.goalSeconds, t);

  async function save() {
    setPending(true);
    setNotice(undefined);
    try {
      const manual = value !== 'auto' && value !== 'none';
      await submitJson(`/api/races/${encodeURIComponent(race.id)}/result`,
        { mode: manual ? 'manual' : value, workoutId: manual ? value : null });
      setNotice({ text: 'Zapisano zmianę.' });
      refresh();
    } catch (error) {
      setNotice({ text: messageFromError(error), error: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="result-heading">
      <div className="panel__header"><h2 id="result-heading">{t('Wynik')}</h2></div>
      <div className="panel__body race-section">
        {race.result ? <>
          <p><span className="race-result">{duration(race.result.elapsedSeconds)}</span>{' '}
            <span className="muted">{t('Czas całkowity na mecie')}</span></p>
          {difference && <p>{difference}</p>}
          <a href={workoutHref(race.result)} onClick={navigate}>{t('Zobacz trening')}: {runLabel(race.result, dates, language)}</a>
        </> : <p className="muted">{t(race.resultMode === 'none' ? 'Ten start nie ma powiązanego treningu.' : 'Nie powiązano jeszcze żadnego treningu.')}</p>}
        <div className="race-select">
          <label>
            <span>{t('Powiązany trening')}</span>
            <select value={value} onChange={(event) => setPicked(event.target.value)}>
              <option value="auto">{t('Dobierz automatycznie')}</option>
              <option value="none">{t('Brak')}</option>
              {options.map((run) => <option key={run.id} value={run.id}>{runLabel(run, dates, language)}</option>)}
            </select>
          </label>
          <button type="button" className="button" disabled={pending || value === current} onClick={() => void save()}>
            {pending && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
            {t('Zmień')}
          </button>
        </div>
        {runs.error && <p className="text-error" role="alert">{t(runs.error)}</p>}
        {notice && <p className={notice.error ? 'text-error' : 'muted'} role={notice.error ? 'alert' : 'status'}>{t(notice.text)}</p>}
      </div>
    </section>
  );
}

function Reference({ race, run, dates, navigate }: { race: Data; run: RaceRun; dates: DateLabels; navigate: Navigate }) {
  const { language, t } = useLanguage();
  // After the race the result is compared with the earlier run, before it the goal is.
  const [time, faster, slower, equal] = race.result
    ? [race.result.elapsedSeconds, 'Wynik o {time} szybszy niż ten bieg', 'Wynik o {time} wolniejszy niż ten bieg', 'Wynik równy czasowi tego biegu']
    : [race.goalSeconds, 'Cel o {time} szybszy niż ten bieg', 'Cel o {time} wolniejszy niż ten bieg', 'Cel równy czasowi tego biegu'];
  const difference = time == null || run.elapsedSeconds == null ? null : Math.round(time - run.elapsedSeconds);
  return (
    <section className="panel" aria-labelledby="reference-heading">
      <div className="panel__header"><h2 id="reference-heading">{t('Bieg odniesienia')}</h2></div>
      <div className="panel__body race-section">
        <a href={workoutHref(run)} onClick={navigate}>{runLabel(run, dates, language)}</a>
        {difference !== null && <p>{t(difference < 0 ? faster : difference > 0 ? slower : equal,
          { time: span(Math.abs(difference)) })}</p>}
      </div>
    </section>
  );
}

function Assessments({ race, dates, status, openProviderSettings, pending, assess }: {
  race: Data; dates: DateLabels; status?: Status; openProviderSettings: (provider: Provider) => void;
  pending: string | null; assess: (provider: Provider) => void;
}) {
  const { t } = useLanguage();
  const past = isRaceOver(race);
  const hasText = (provider: Provider) => Boolean(race.assessments[provider].result);
  const shown = past ? providers.filter(hasText) : shownProviders(status?.interpretationAvailability, hasText);
  if (!shown.length) return null;
  return (
    <section className="panel interpretation" aria-labelledby="assessment-heading">
      <div className="panel__header"><h2 id="assessment-heading">{t('Ocena przygotowań')}</h2></div>
      <div className="panel__body interpretation__providers">
        {shown.map((provider) => {
          const { status: state, result, error } = race.assessments[provider];
          return <ProviderText key={provider} provider={provider} named={shown.length > 1} dates={dates} result={result} error={error}
            status={past ? undefined : state} pending={pending === `assess-${provider}`} action={past ? null : {
              available: status?.interpretationAvailability?.[provider] ?? false,
              disabled: Boolean(pending),
              run: () => assess(provider),
              openSettings: () => openProviderSettings(provider),
            }} labels={{
              idle: result ? 'Wygeneruj ponownie' : 'Oceń przygotowania',
              busy: 'Ocena w toku…',
              retry: 'Ponów ocenę',
              waiting: 'Ocena pojawi się po zakończeniu zadania.',
              failed: 'Nie udało się przygotować oceny.',
              hint: 'Po kliknięciu do {provider} trafią: nazwa, komentarz, cel, dystans, przewyższenie, teren, ważność i liczba dni do startu, bieg odniesienia oraz zestawienia treningów i wybrane biegi z maksymalnie 365 dni. Data, link, GPS i dane konta pozostaną lokalnie.',
              missingKey: 'Dodaj klucz API {provider}, aby oceniać przygotowania.',
              stale: 'Ocena sprzed zmiany startu',
            }} />;
        })}
      </div>
    </section>
  );
}

export function RaceDetail({ id, race, stale, loading, error, headingRef, navigate, dates, timeZone, status, openProviderSettings,
  pending, refresh, onDeleted, assess, feedback }: {
  id: string; race?: Data; stale: boolean; loading: boolean; error?: string; headingRef: RefObject<HTMLHeadingElement | null>;
  navigate: Navigate; dates: DateLabels; timeZone?: string; status?: Status; openProviderSettings: (provider: Provider) => void;
  pending: string | null; refresh: () => void; onDeleted: () => void; assess: (provider: Provider) => void; feedback: ReactNode;
}) {
  const { language, t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [deleteError, setDeleteError] = useState<string>();

  async function deleteRace() {
    setDeleting(true);
    setDeleteError(undefined);
    try {
      await remove(`/api/races/${id}`);
      onDeleted();
    } catch (failure) {
      setDeleteError(messageFromError(failure));
      setDeleting(false);
    }
  }

  const cards = race && [
    { label: 'Dystans', value: distance(race.distanceM, language) },
    { label: 'Przewyższenie', value: numeric(race.ascentM, 'm', true, language) },
    { label: 'Cel', value: race.goalSeconds == null ? missing : goalText(race.goalSeconds) },
    { label: 'Tempo docelowe', value: race.goalSeconds == null ? missing : pace(race.goalSeconds / (race.distanceM / 1000)) },
  ];

  return (
    <>
      <a href="/races" onClick={navigate} className="back-link">
        <ArrowLeft size={18} aria-hidden="true" /> {t('Wróć do startów')}
      </a>
      <div className="page-header">
        <div className="race-title">
          <div className="workout-heading">
            <h1 ref={headingRef} tabIndex={-1}>{race?.name ?? t('Start w zawodach')}</h1>
            {race?.main && <span className="race-badge">{t('Główny')}</span>}
          </div>
          {race && <div className="detail-meta">
            <time dateTime={race.date}>{raceDay(race.date, language)}</time>
            <span>{countdown(race.daysUntil, t)}</span>
            <span>{t(terrainLabels[race.terrain])}</span>
          </div>}
        </div>
        {race && <div className="page-actions">
          {/* The form starts from the loaded race, so it waits for the one saved a moment ago. */}
          <button type="button" className="button" aria-haspopup="dialog" aria-disabled={stale}
            onClick={() => { if (!stale) setEditing(true); }}>{t('Edytuj')}</button>
          <button ref={deleteButton} type="button" className="button" aria-expanded={confirming}
            onClick={() => setConfirming(true)}>{t('Usuń start')}</button>
        </div>}
      </div>
      {confirming && <div className="settings-removal race-removal" role="group" aria-label={t('Usuwanie startu')}>
        <p>{t('Usunąć ten start? Treningi zostaną w bibliotece.')}</p>
        <div className="settings-removal__actions">
          <button type="button" className="button" autoFocus disabled={deleting}
            onClick={() => { setConfirming(false); deleteButton.current?.focus(); }}>{t('Anuluj')}</button>
          <button type="button" className="button button--primary" disabled={deleting} onClick={() => void deleteRace()}>
            {deleting && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
            {t('Usuń start')}
          </button>
        </div>
        {deleteError && <p className="text-error" role="alert">{t(deleteError)}</p>}
      </div>}
      {feedback}
      {loading && <StatePanel icon={<Clock3 size={23} aria-hidden="true" />} title="Wczytywanie startu…" />}
      {!race && error && <StatePanel icon={<CircleAlert size={23} aria-hidden="true" />} title={error}>
        <button type="button" className="button" onClick={refresh}>{t('Odśwież')}</button>
      </StatePanel>}
      {race && cards && <>
        <dl className="metric-cards">
          {cards.map(({ label, value }) => <div className="metric-card" key={label}>
            <dt>{t(label)}</dt><dd><Reading text={value} /></dd>
          </div>)}
        </dl>
        {(race.daysUntil <= 0 || race.result) && <ResultCard key={race.date} race={race} dates={dates} navigate={navigate} refresh={refresh} />}
        {(race.comment || race.url) && <section className="panel">
          <div className="panel__body race-section race-section--top">
            {race.comment && <p className="race-comment">{race.comment}</p>}
            {race.url && <a className="race-link" href={race.url} target="_blank" rel="noreferrer">
              {t('Strona zawodów')} <ExternalLink size={15} aria-hidden="true" />
            </a>}
          </div>
        </section>}
        {race.reference && <Reference race={race} run={race.reference} dates={dates} navigate={navigate} />}
        <Assessments race={race} dates={dates} status={status} openProviderSettings={openProviderSettings}
          pending={pending} assess={assess} />
        {editing && <RaceForm race={race} dates={dates} timeZone={timeZone} status={status}
          openProviderSettings={openProviderSettings} onClose={() => setEditing(false)} onSaved={refresh} />}
      </>}
    </>
  );
}
