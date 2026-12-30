import React, { useState } from 'react';
import { useResource } from './api';
import type { Distances } from './api';
import { numeric, sportLabel } from './format';
import { useLanguage } from './i18n';
import { Reading } from './components';

// Validated categorical order for stacked bars; unnamed sports share the grey.
const colors = [
  'light-dark(#257de0, #3987e5)', 'light-dark(#f47230, #d95926)', 'light-dark(#00b894, #199e70)',
  'light-dark(#f2a600, #c98500)', 'light-dark(#ee7fac, #d55181)', 'light-dark(#008a17, #008300)', 'light-dark(#6a4ce2, #9085e9)',
];
const otherColor = '#8a8389';
const locales = { en: 'en-GB', pl: 'pl-PL' };
const units = [['week', 'Tygodnie'], ['month', 'Miesiące']] as const;

function axisStep(maximum: number) {
  for (let scale = 1; ; scale *= 10) {
    for (const step of [1, 2, 5]) if (maximum <= step * scale * 4) return step * scale;
  }
}

export function DistanceChart({ from, to, timeZone, revision, interval }: {
  from: string; to: string; timeZone: string; revision: number; interval: number;
}) {
  const { language, t } = useLanguage();
  const [unit, setUnit] = useState<Distances['unit']>('week');
  const [picked, setPicked] = useState<string[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [shown, setShown] = useState<Distances>();
  const query = new URLSearchParams({ unit, timeZone });
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  const fresh = useResource<Distances>(`/api/workouts/distance?${query}`, revision, interval).data;
  // Keep the previous chart on screen while another unit or date range loads.
  if (fresh && fresh !== shown) setShown(fresh);
  const data = fresh ?? shown;
  if (!data) return null;

  if (!data.sports.length) return null;
  const series = [...data.sports, ''].filter((sport) => data.periods.some((period) => period.distanceM[sport] > 0));
  const color = (sport: string) => sport ? colors[data.sports.indexOf(sport)] : otherColor;
  const name = (sport: string) => sport ? sportLabel(sport, language) : t('Pozostałe');
  // The chart shows every sport until the reader picks some in the legend; then it shows the picked ones.
  // A picked sport that the current range does not have counts as not picked.
  const chosen = picked.filter((sport) => series.includes(sport));
  const visible = chosen.length ? series.filter((sport) => chosen.includes(sport)) : series;
  const sum = (values: Record<string, number>) => visible.reduce((total, sport) => total + (values[sport] ?? 0), 0);
  const km = (metres: number, whole = true) => numeric(metres / 1000, 'km', whole, language);
  const totals = data.periods.map((period) => sum(period.distanceM));
  const total = totals.reduce((all, value) => all + value, 0);
  const complete = data.periods.flatMap((period, index) => period.current ? [] : [totals[index]]);
  const average = complete.length ? complete.reduce((all, value) => all + value, 0) / complete.length : total;
  const highest = Math.max(...totals);
  const step = axisStep(highest / 1000) * 1000;
  const top = Math.max(1, Math.ceil(highest / step)) * step;
  const share = (metres: number) => `${metres / top * 100}%`;
  const weekly = data.unit === 'week';
  const short = new Intl.DateTimeFormat(locales[language], weekly
    ? { timeZone: 'UTC', day: 'numeric', month: 'numeric' } : { timeZone: 'UTC', month: 'short', year: '2-digit' });
  const long = new Intl.DateTimeFormat(locales[language], weekly
    ? { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' } : { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const title = (day: string) => weekly ? t('Tydzień od {date}', { date: long.format(new Date(day)) }) : long.format(new Date(day));
  const every = Math.ceil(data.periods.length / 12);
  const labelled = (index: number) => (data.periods.length - 1 - index) % every === 0;
  const toggle = (sport: string) => setPicked(chosen.includes(sport)
    ? chosen.filter((item) => item !== sport) : [...chosen, sport]);

  return (
    <section className="panel distance" aria-labelledby="distance-heading">
      <div className="panel__header">
        <div>
          <h2 id="distance-heading">{t('Kilometry')}</h2>
          <p className="distance__range">{t(from || to ? 'Zakres z filtra dat' : weekly ? 'Ostatnie 12 tygodni' : 'Ostatnie 12 miesięcy')}</p>
        </div>
        <div className="distance__units" role="group" aria-label={t('Okres słupka')}>
          {units.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={unit === value} onClick={() => setUnit(value)}>{t(label)}</button>
          ))}
        </div>
      </div>
      <div className="panel__body">
        <dl className="distance__totals">
          <div><dt>{t('Razem')}</dt><dd><Reading text={km(total)} /></dd></div>
          <div><dt>{t(weekly ? 'Średnio na tydzień' : 'Średnio na miesiąc')}</dt><dd><Reading text={km(average)} /></dd></div>
          <div><dt>{t('Aktywności')}</dt><dd>{numeric(data.periods.reduce((all, period) => all + sum(period.count), 0), '', true, language)}</dd></div>
        </dl>
        <div className="distance__legend" role="group" aria-label={t('Sporty na wykresie')}>
          {series.map((sport) => (
            <button key={sport} type="button" aria-pressed={chosen.includes(sport)} onClick={() => toggle(sport)}>
              <i style={{ background: color(sport) }} aria-hidden="true" />{name(sport)}
            </button>
          ))}
        </div>
        <div className="distance__plot" aria-hidden="true">
          {Array.from({ length: top / step + 1 }, (_, index) => index * step).map((value) => (
            <div key={value} className="distance__grid" style={{ bottom: share(value) }}><span>{value / 1000}</span></div>
          ))}
          {average > 0 && <div className="distance__average" style={{ bottom: share(average) }}>
            <span>{t('śr. {distance}', { distance: km(average) })}</span>
          </div>}
          <div className="distance__bars">
            {data.periods.map((period, index) => (
              <div key={period.day} className="distance__bar" onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)}>
                <div className={`distance__stack${period.current ? ' distance__stack--current' : ''}`}>
                  {visible.map((sport) => period.distanceM[sport] > 0 &&
                    <i key={sport} style={{ height: share(period.distanceM[sport]), background: color(sport) }} />)}
                </div>
                {active !== index && totals[index] > 0 && (period.current || totals[index] === highest) &&
                  <b style={{ bottom: share(totals[index]) }}>{numeric(totals[index] / 1000, '', true, language)}</b>}
                {active === index && <div className={`distance__tip${index < data.periods.length / 3 ? ' distance__tip--start'
                  : index >= data.periods.length * 2 / 3 ? ' distance__tip--end' : ''}`} style={{ bottom: share(totals[index]) }}>
                  <strong>{title(period.day)}{period.current && ` · ${t('trwa')}`}</strong>
                  <span>{km(totals[index], false)} · {t('Aktywności')}: {sum(period.count)}</span>
                  {visible.map((sport) => period.distanceM[sport] > 0 &&
                    <span key={sport}><i style={{ background: color(sport) }} />{name(sport)} {km(period.distanceM[sport], false)}</span>)}
                </div>}
              </div>
            ))}
          </div>
        </div>
        <div className="distance__axis" aria-hidden="true">
          {data.periods.map((period, index) => (
            <span key={period.day} className={(data.periods.length - 1 - index) % (every * 2) ? 'distance__axis-alternate' : undefined}>
              {labelled(index) && short.format(new Date(period.day))}
            </span>
          ))}
        </div>
        {total === 0 && <p className="distance__range">{t('Brak kilometrów w tym okresie.')}</p>}
        <details className="distance__data">
          <summary>{t('Pokaż dane w tabeli')}</summary>
          <div className="distance__scroll">
            <table className="laps-table">
              <thead><tr>
                <th scope="col">{t(weekly ? 'Tydzień od' : 'Miesiąc')}</th>
                {visible.map((sport) => <th key={sport} scope="col">{name(sport)}</th>)}
                <th scope="col">{t('Razem')}</th>
              </tr></thead>
              <tbody>
                {data.periods.map((period, index) => (
                  <tr key={period.day}>
                    <th scope="row">{long.format(new Date(period.day))}</th>
                    {visible.map((sport) => <td key={sport}>{km(period.distanceM[sport] ?? 0, false)}</td>)}
                    <td>{km(totals[index], false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
}
