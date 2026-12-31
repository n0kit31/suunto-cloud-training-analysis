import React, { useState } from 'react';
import type { MouseEvent, ReactNode, RefObject } from 'react';
import { ArrowLeft, CircleAlert, Clock3, Flag, MountainSnow, Plus, Road, Trees } from 'lucide-react';
import { isRaceOver } from '../../shared/races';
import type { Race } from '../../shared/races';
import { useResource } from './api';
import type { Status } from './api';
import { StatePanel } from './components';
import { distance, duration, missing, numeric } from './format';
import type { DateLabels } from './format';
import { useLanguage } from './i18n';
import { RaceForm } from './RaceForm';
import { countdown, goalDifference, goalText, raceDay, terrainLabels } from './race-format';
import type { Provider } from '../../shared/providers';

type Navigate = (event: MouseEvent<HTMLAnchorElement>) => void;

const terrainIcons = { road: Road, trail: Trees, mountain: MountainSnow };

function TerrainIcon({ terrain }: Pick<Race, 'terrain'>) {
  const { t } = useLanguage();
  const Icon = terrainIcons[terrain];
  const label = t(terrainLabels[terrain]);
  return <span className="sport-icon" role="img" aria-label={label} title={label}><Icon aria-hidden="true" /></span>;
}

function RaceRows({ races, navigate }: { races: Race[]; navigate: Navigate }) {
  const { language, t } = useLanguage();
  return (
    <ul className="races__list">
      {races.map((race) => {
        const past = isRaceOver(race);
        const elapsed = race.result?.elapsedSeconds;
        return (
          <li key={race.id} className={`terrain--${race.terrain}${race.main ? ' races__main' : ''}`}>
            <TerrainIcon terrain={race.terrain} />
            <div>
              <div className="races__top">
                <div className="races__title">
                  <a className="races__name" href={`/races/${encodeURIComponent(race.id)}`} onClick={navigate}>{race.name}</a>
                  {race.main && <span className="race-badge">{t('Główny')}</span>}
                </div>
                {!past && <span className="races__countdown">{countdown(race.daysUntil, t)}</span>}
              </div>
              <p className="races__meta">{(past ? [
                raceDay(race.date, language), distance(race.distanceM, language),
                elapsed == null ? t('Brak wyniku') : duration(elapsed), goalDifference(elapsed, race.goalSeconds, t),
              ] : [
                raceDay(race.date, language), distance(race.distanceM, language),
                race.ascentM != null && `+${numeric(race.ascentM, 'm', true, language)}`,
                t(terrainLabels[race.terrain]),
                race.goalSeconds != null && t('cel {time}', { time: goalText(race.goalSeconds) }),
              ]).filter((item) => typeof item === 'string').map((item) => item.replaceAll(' ', '\u00a0')).join('\u00a0· ')}</p>
              {!past && race.comment && <p className="races__comment">{race.comment}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The nearest race and the way to all of them, as one reading on the overview. */
export function NextRace({ revision, interval, navigate }: { revision: number; interval: number; navigate: Navigate }) {
  const { t } = useLanguage();
  const { data } = useResource<{ races: Race[] }>('/api/races', revision, interval);
  const next = data?.races.find((race) => !isRaceOver(race));
  if (!next) return (
    <div className="stat">
      <div>
        <p>{t('Najbliższy start')}</p>
        <strong>{missing}</strong>
        <a className="stat__races" href="/races" onClick={navigate}>{t(data ? 'Zaplanuj start' : 'Wszystkie starty')}</a>
      </div>
    </div>
  );

  return (
    <div className={`next-race terrain--${next.terrain}`}>
      <TerrainIcon terrain={next.terrain} />
      <p className="next-race__label">{t('Najbliższy start')} · <strong>{countdown(next.daysUntil, t)}</strong></p>
      <a className="next-race__name" href={`/races/${encodeURIComponent(next.id)}`} onClick={navigate}>{next.name}</a>
      <a className="stat__races next-race__all" href="/races" onClick={navigate}>{t('Wszystkie starty')}</a>
    </div>
  );
}

export function RacesPage({ headingRef, revision, interval, navigate, dates, timeZone, status, openProviderSettings, refresh, feedback }: {
  headingRef: RefObject<HTMLHeadingElement | null>; revision: number; interval: number; navigate: Navigate;
  dates: DateLabels; timeZone?: string; status?: Status; openProviderSettings: (provider: Provider) => void;
  refresh: () => void; feedback: ReactNode;
}) {
  const { t } = useLanguage();
  const [adding, setAdding] = useState(false);
  const { data, error, loading } = useResource<{ races: Race[] }>('/api/races', revision, interval);
  const upcoming = data?.races.filter((race) => !isRaceOver(race)) ?? [];
  const past = data?.races.filter(isRaceOver).reverse() ?? [];

  return (
    <>
      <a href="/" onClick={navigate} className="back-link">
        <ArrowLeft size={18} aria-hidden="true" /> {t('Wróć do listy aktywności')}
      </a>
      <div className="page-header">
        <h1 ref={headingRef} tabIndex={-1}>{t('Starty')}</h1>
        <div className="page-actions">
          <button type="button" className="button button--primary" aria-haspopup="dialog" onClick={() => setAdding(true)}>
            <Plus size={18} aria-hidden="true" /> {t('Dodaj start')}
          </button>
        </div>
      </div>
      {feedback}
      {loading && <StatePanel icon={<Clock3 size={23} aria-hidden="true" />} title="Wczytywanie startów…" />}
      {error && !data && <StatePanel icon={<CircleAlert size={23} aria-hidden="true" />} title={error}>
        <button type="button" className="button" onClick={refresh}>{t('Odśwież')}</button>
      </StatePanel>}
      {data && !data.races.length && <StatePanel icon={<Flag size={23} aria-hidden="true" />} title="Nie masz zaplanowanych startów.">
        <p>{t('Dodaj zawody, do których się przygotowujesz. AI uwzględni je w interpretacjach treningów i oceni Twoje przygotowania.')}</p>
      </StatePanel>}
      {data && data.races.length > 0 && <section className="panel" aria-labelledby="upcoming-heading">
        <div className="panel__header"><h2 id="upcoming-heading">{t('Nadchodzące')}</h2></div>
        <div className="panel__body">
          {upcoming.length ? <RaceRows races={upcoming} navigate={navigate} />
            : <p className="muted">{t('Brak nadchodzących startów.')}</p>}
        </div>
      </section>}
      {past.length > 0 && <section className="panel" aria-labelledby="past-heading">
        <div className="panel__header"><h2 id="past-heading">{t('Minione')}</h2></div>
        <div className="panel__body"><RaceRows races={past} navigate={navigate} /></div>
      </section>}
      {adding && <RaceForm dates={dates} timeZone={timeZone} status={status} openProviderSettings={openProviderSettings}
        onClose={() => setAdding(false)} onSaved={refresh} />}
    </>
  );
}
