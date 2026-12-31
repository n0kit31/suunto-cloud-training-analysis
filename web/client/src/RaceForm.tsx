import React, { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { providers, providerNames } from '../../shared/providers';
import type { Provider } from '../../shared/providers';
import { raceLimits, raceUrl, terrains } from '../../shared/races';
import type { Race, RaceCourse, RaceFields, RaceLookup, RacePage, RaceRun, Terrain } from '../../shared/races';
import { messageFromError, putJson, request, submitJson, useResource } from './api';
import type { Status } from './api';
import { distance, numeric } from './format';
import type { DateLabels } from './format';
import { useLanguage } from './i18n';
import { goalText, parseDecimal, parseGoal, raceDay, runLabel, terrainLabels } from './race-format';

type Errors = Partial<Record<'name' | 'date' | 'distance' | 'ascent' | 'goal' | 'url', string>>;

function Field({ name, label, error, help, children }: {
  name: keyof Errors; label: string; error?: string; help?: string;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode;
}) {
  const { t } = useLanguage();
  const id = `race-${name}`;
  return (
    <div className="race-field">
      <label htmlFor={id}>{t(label)}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': error || help ? `${id}-note` : undefined })}
      {(error || help) && <p id={`${id}-note`} className={error ? 'race-error' : 'race-help'}>{t(error || help!)}</p>}
    </div>
  );
}

export function RaceForm({ race, dates, timeZone, status, openProviderSettings, onClose, onSaved }: {
  race?: Race; dates: DateLabels; timeZone?: string; status?: Status;
  openProviderSettings: (provider: Provider) => void; onClose: () => void; onSaved: () => void;
}) {
  const { language, t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const decimal = (value: number) => language === 'pl' ? String(value).replace('.', ',') : String(value);
  const [fields, setFields] = useState(() => ({
    name: race?.name ?? '', date: race?.date ?? '', terrain: race?.terrain ?? 'road' as Terrain,
    distance: race ? decimal(race.distanceM / 1000) : '', ascent: race?.ascentM == null ? '' : String(race.ascentM),
    goal: race?.goalSeconds == null ? '' : goalText(race.goalSeconds), main: race?.main ?? false,
    comment: race?.comment ?? '', url: race?.url ?? '',
  }));
  // The chosen run is kept whole, so it stays an option when the list for another distance leaves it out.
  const [reference, setReference] = useState<RaceRun | null>(race?.reference ?? null);
  const [referenceId, setReferenceId] = useState(race?.referenceWorkoutId ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [chosenProvider, setProvider] = useState<Provider>();
  const [reading, setReading] = useState(false);
  const [lookupError, setLookupError] = useState<string>();
  const [page, setPage] = useState<RacePage>();
  const [course, setCourse] = useState<RaceCourse>();
  const lookupAbort = useRef<AbortController>(null);
  const filledAscent = useRef<string>(undefined);
  const available = providers.filter((provider) => status?.interpretationAvailability?.[provider]);
  const provider = chosenProvider && available.includes(chosenProvider) ? chosenProvider : available[0];

  const kilometres = parseDecimal(fields.distance);
  const distanceM = kilometres === null ? 0 : Math.round(kilometres * 1000);
  const validDistance = distanceM > 0 && distanceM <= raceLimits.distanceM;
  const similar = useResource<{ runs: RaceRun[] }>(validDistance ? `/api/races/runs?distanceM=${distanceM}` : null, 0, 0);
  const runs = similar.data?.runs ?? [];
  const options = reference && !runs.some((run) => run.id === reference.id) ? [reference, ...runs] : runs;

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    panel?.querySelector<HTMLInputElement>('#race-name')?.focus();
    return () => lookupAbort.current?.abort();
  }, []);

  // The close event comes later; until then a click that reopens the form would be lost.
  function close() {
    dialog.current?.close();
    onClose();
  }

  function set<K extends keyof typeof fields>(key: K, value: (typeof fields)[K]) {
    setFields((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function fillCourse(next: RaceCourse) {
    const ascent = next.ascentM === null ? undefined : String(Math.round(next.ascentM));
    const stale = filledAscent.current;
    filledAscent.current = ascent;
    setCourse(next);
    setErrors((current) => ({ ...current, distance: undefined, ascent: undefined }));
    setFields((current) => ({
      ...current, distance: decimal(next.distanceM / 1000), terrain: next.terrain ?? current.terrain,
      // A climb left over from another course of this page would be wrong for this one.
      ascent: ascent ?? (current.ascent === stale ? '' : current.ascent),
    }));
  }

  function fillPage(found: RacePage) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    setPage(found);
    setErrors((current) => ({ ...current, name: undefined, date: undefined }));
    setFields((current) => ({
      ...current, name: current.name.trim() ? current.name : found.event.slice(0, raceLimits.name),
      date: current.date || (found.date && found.date >= today ? found.date : ''),
    }));
    if (found.courses.length === 1) fillCourse(found.courses[0]);
  }

  async function lookup() {
    const url = raceUrl(fields.url.trim());
    if (!url) {
      setErrors((current) => ({ ...current, url: 'Wpisz pełny link do strony startu.' }));
      dialog.current?.querySelector<HTMLInputElement>('#race-url')?.focus();
      return;
    }
    lookupAbort.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    lookupAbort.current = controller;
    setReading(true);
    setLookupError(undefined);
    setPage(undefined);
    setCourse(undefined);
    try {
      const { jobId } = await submitJson<{ jobId: number | string }>(`/api/races/lookup?provider=${provider}`, { url }, signal);
      for (const giveUp = Date.now() + 180_000; ;) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const reply = await request<RaceLookup>(`/api/races/lookup/${jobId}`, { signal });
        if ((reply.status === 'queued' || reply.status === 'running') && Date.now() < giveUp) continue;
        if (!reply.page) throw new Error(reply.error ?? 'The race page could not be read. Enter the details yourself.');
        fillPage(reply.page);
        break;
      }
    } catch (error) {
      if (!signal.aborted) setLookupError(messageFromError(error));
    }
    if (!signal.aborted) setReading(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const name = fields.name.trim();
    const ascent = fields.ascent.trim() ? parseDecimal(fields.ascent) : null;
    const goal = fields.goal.trim() ? parseGoal(fields.goal) : null;
    const url = fields.url.trim() ? raceUrl(fields.url.trim()) : '';
    const found: Errors = {
      name: name ? undefined : 'Podaj nazwę startu.',
      date: fields.date ? undefined : 'Podaj datę startu.',
      distance: validDistance ? undefined : 'Podaj dystans w kilometrach, np. 21,1.',
      ascent: fields.ascent.trim() && (ascent === null || ascent > raceLimits.ascentM)
        ? 'Podaj przewyższenie w metrach, od 0 do 50 000.' : undefined,
      goal: fields.goal.trim() && (!goal || goal > raceLimits.goalSeconds)
        ? 'Wpisz czas jako h:mm lub h:mm:ss, np. 3:30 albo 0:45.'
        // 45:00 meant as 45 minutes reads as 45 hours.
        : goal && validDistance && goal / (distanceM / 1000) > 3600
          ? 'Ten cel jest wolniejszy niż 60 min/km. Dla 45 minut wpisz 0:45.' : undefined,
      url: url === null ? 'Wpisz pełny link do strony startu.' : undefined,
    };
    setErrors(found);
    const invalid = Object.keys(found).find((key) => found[key as keyof Errors]);
    if (invalid || url === null) {
      dialog.current?.querySelector<HTMLInputElement>(`#race-${invalid}`)?.focus();
      return;
    }
    const body: RaceFields = {
      name, date: fields.date, terrain: fields.terrain, distanceM, ascentM: ascent === null ? null : Math.round(ascent),
      goalSeconds: goal, main: fields.main, comment: fields.comment.trim(), url, referenceWorkoutId: referenceId || null,
    };
    setSaving(true);
    setSaveError(undefined);
    try {
      await (race ? putJson(`/api/races/${encodeURIComponent(race.id)}`, body) : submitJson('/api/races', body));
      onSaved();
      close();
    } catch (error) {
      setSaveError(messageFromError(error));
      setSaving(false);
    }
  }

  const title = race ? 'Edytuj start' : 'Dodaj start';

  return (
    <dialog ref={dialog} className="settings-dialog race-dialog" aria-labelledby="race-form-title" onClose={onClose}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className="panel__header">
        <h2 id="race-form-title">{t(title)}</h2>
        <button type="button" className="button button--quiet settings-close" aria-label={t('Zamknij')}
          onClick={close}><X size={19} aria-hidden="true" /></button>
      </div>
      <form className="panel__body settings-form race-form" onSubmit={(event) => void save(event)} noValidate autoComplete="off">
        <Field name="url" label="Link do strony startu" error={errors.url}>{(props) =>
          <input {...props} type="url" inputMode="url" maxLength={raceLimits.url} value={fields.url} placeholder="https://"
            onChange={(event) => set('url', event.target.value)} onKeyDown={(event) => {
              if (event.key !== 'Enter' || !provider) return;
              event.preventDefault();
              if (!reading) void lookup();
            }} />}
        </Field>
        <div className="race-lookup">
          {provider ? <>
            <div className="race-lookup__row">
              <button type="button" className="button" disabled={reading || !fields.url.trim()} onClick={() => void lookup()}>
                {reading && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
                {t('Pobierz dane z linku')}
              </button>
              {available.length > 1 && <label className="race-select-provider">
                {t('Czytanie przez')}
                <select value={provider} disabled={reading} onChange={(event) => setProvider(event.target.value as Provider)}>
                  {available.map((item) => <option key={item} value={item}>{providerNames[item]}</option>)}
                </select>
              </label>}
            </div>
            <p className="race-lookup__status" role="status">
              {reading ? t('Czytam stronę… Może to potrwać do minuty.')
                : course ? t('Uzupełniono dane z linku. Sprawdź je przed zapisaniem.')
                : !page && !lookupError && t('Opcjonalnie: AI odczyta ze strony nazwę, datę, dystans i przewyższenie.')}
            </p>
          </> : status && <>
            <p className="race-help">{t('Aby pobierać dane z linku, dodaj klucz API w ustawieniach AI.')}</p>
            <button type="button" className="button" onClick={() => openProviderSettings('claude')}>{t('Ustawienia AI')}</button>
          </>}
          {lookupError && <p className="race-error" role="alert">{t(lookupError)}</p>}
          {page?.date && <p className="race-help" role="status">
            {t(!fields.date ? 'Strona opisuje edycję z {date}. Wpisz datę swojego startu.'
              : page.date === fields.date ? 'Strona podaje datę {date}. Sprawdź datę.' : 'Strona opisuje edycję z {date}. Sprawdź datę.',
              { date: raceDay(page.date, language) })}
          </p>}
          {page && page.courses.length > 1 && <>
            <p id="race-courses" className="race-help">{t('Wybierz dystans ze strony:')}</p>
            <div className="race-lookup__courses" role="group" aria-labelledby="race-courses">
              {page.courses.map((item, index) => <button key={index} type="button" className="button"
                aria-pressed={item === course} onClick={() => fillCourse(item)}>
                {[item.name, distance(item.distanceM, language), item.ascentM !== null && `+${numeric(item.ascentM, 'm', true, language)}`]
                  .filter(Boolean).join(' · ')}
              </button>)}
            </div>
          </>}
        </div>
        <Field name="name" label="Nazwa" error={errors.name}>{(props) =>
          <input {...props} maxLength={raceLimits.name} required value={fields.name}
            onChange={(event) => set('name', event.target.value)} />}
        </Field>
        <div className="race-pair">
          <Field name="date" label="Data" error={errors.date}>{(props) =>
            <input {...props} type="date" required value={fields.date} onChange={(event) => set('date', event.target.value)} />}
          </Field>
          <label>
            <span>{t('Teren')}</span>
            <select value={fields.terrain} onChange={(event) => set('terrain', event.target.value as Terrain)}>
              {terrains.map((terrain) => <option key={terrain} value={terrain}>{t(terrainLabels[terrain])}</option>)}
            </select>
          </label>
          <Field name="distance" label="Dystans (km)" error={errors.distance}>{(props) =>
            <input {...props} inputMode="decimal" required value={fields.distance}
              onChange={(event) => set('distance', event.target.value)} />}
          </Field>
          <Field name="ascent" label="Przewyższenie (m)" error={errors.ascent}>{(props) =>
            <input {...props} inputMode="numeric" value={fields.ascent} onChange={(event) => set('ascent', event.target.value)} />}
          </Field>
        </div>
        <Field name="goal" label="Czas docelowy" error={errors.goal} help="h:mm lub h:mm:ss, np. 0:45 dla 45 minut">{(props) =>
          <input {...props} value={fields.goal} onChange={(event) => set('goal', event.target.value)} />}
        </Field>
        <label className="race-check">
          <input type="checkbox" checked={fields.main} onChange={(event) => set('main', event.target.checked)} />
          <span>{t('Główny start')}</span>
        </label>
        <label>
          <span>{t('Komentarz')}</span>
          <textarea rows={3} maxLength={raceLimits.comment} value={fields.comment}
            onChange={(event) => set('comment', event.target.value)} />
        </label>
        <div className="race-field">
          <label htmlFor="race-reference">{t('Bieg odniesienia')}</label>
          <select id="race-reference" value={referenceId} aria-describedby={validDistance && !similar.error ? undefined : 'race-reference-note'}
            onChange={(event) => {
              setReferenceId(event.target.value);
              setReference(options.find((run) => run.id === event.target.value) ?? null);
            }}>
            <option value="">{t('Brak')}</option>
            {options.map((run) => <option key={run.id} value={run.id}>{runLabel(run, dates, language)}</option>)}
          </select>
          {!validDistance && <p id="race-reference-note" className="race-help">{t('Wpisz dystans, aby wybrać bieg.')}</p>}
          {validDistance && similar.error && <p id="race-reference-note" className="text-error" role="alert">{t(similar.error)}</p>}
        </div>
        {saveError && <p className="text-error" role="alert">{t(saveError)}</p>}
        <div className="settings-removal__actions">
          <button type="button" className="button" onClick={close}>{t('Anuluj')}</button>
          <button type="submit" className="button button--primary" disabled={saving}>
            {saving && <LoaderCircle className="spinning" size={17} aria-hidden="true" />}
            {t(saving ? 'Zapisywanie…' : 'Zapisz')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
