import React from 'react';
import { BatteryMedium, Flame, Gauge } from 'lucide-react';
import type { Measurements } from './api';
import { missing, numeric } from './format';
import { useLanguage } from './i18n';

function Battery({ percent, tone }: { percent: number; tone: 'good' | 'low' | 'empty' }) {
  return <dd className={`battery battery--${tone}`} aria-hidden="true">
    <span style={{ height: `${Math.min(100, Math.max(0, percent))}%` }} />
  </dd>;
}

// Lower limits of the five heart-rate zones as a percent of the threshold; the last value ends the scale.
const thresholdZones = [65, 80, 89, 95, 100, 110];
// Peak training effect: 1 minor, 2 maintaining, 3 improving, 4 highly improving, 5.0 over-reaching.
const effectZones = [0, 1, 2, 3, 4, 5];
const effects = ['niewielki efekt', 'utrzymuje wydolność', 'poprawia wydolność', 'mocno poprawia wydolność', 'przeciążenie'];

function ZoneGauge({ zones, value }: { zones: number[]; value: number }) {
  const start = zones[0], end = zones[zones.length - 1];
  // Position on the gauge, from 0 to 100.
  const onScale = (point: number) => (Math.min(end, Math.max(start, point)) - start) / (end - start) * 100;
  return <dd className="zone-gauge" aria-hidden="true">
    <svg viewBox="0 0 76 44">
      {zones.slice(0, -1).map((from, index) => <path key={from} d="M8 38a30 30 0 0 1 60 0" pathLength="100"
        strokeDasharray={`${onScale(zones[index + 1]) - onScale(from) - 1.5} 200`} strokeDashoffset={-onScale(from)} />)}
      <circle cx="8" cy="38" r="4.2" transform={`rotate(${onScale(value) * 1.8} 38 38)`} />
    </svg>
  </dd>;
}

export function EffortTiles({ metrics, avgHr }: { metrics: Measurements; avgHr: number | null }) {
  const { language, t } = useLanguage();
  const { enduranceEndPercent: energy, enduranceLowestPercent, enduranceDistanceM, thresholdHr, maxHr, pte } = metrics;
  const hasEnergy = typeof energy === 'number';
  const hasThreshold = typeof thresholdHr === 'number' && thresholdHr > 0 && typeof maxHr === 'number' && maxHr > 0;
  const hasEffect = typeof pte === 'number' && pte > 0;
  if (!hasEnergy && !hasThreshold && !hasEffect) return null;
  const beats = (value: unknown) => numeric(value, t('ud./min'), true, language);
  const numbers = new Intl.NumberFormat(language === 'pl' ? 'pl-PL' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const lowest = numeric(enduranceLowestPercent, '', true, language);
  const range = typeof enduranceDistanceM === 'number' ? numeric(enduranceDistanceM / 1000, 'km', enduranceDistanceM >= 1000, language) : missing;
  const peak = hasThreshold ? Math.round(maxHr / thresholdHr * 100) : 0;

  return <dl className="metric-cards effort-tiles" aria-label={t('Efekt treningowy, energia i próg mleczanowy')}>
    {hasEffect && <div className="metric-card">
      <dt><Flame size={18} aria-hidden="true" />{t('Efekt treningowy (PTE)')}</dt>
      <dd>{numbers.format(pte)} <small>{t(effects[Math.min(5, Math.max(1, Math.floor(pte))) - 1])}</small></dd>
      <dd className="effort-tiles__details">{t('szczytowy efekt treningowy w skali do {top}', { top: numbers.format(5) })}</dd>
      <ZoneGauge zones={effectZones} value={pte} />
    </div>}
    {hasEnergy && <div className="metric-card">
      <dt><BatteryMedium size={18} aria-hidden="true" />EnergySense</dt>
      <dd>{numeric(energy, '', true, language)}% <small>{t('energii na koniec')}</small></dd>
      <dd className="effort-tiles__details">
        {[lowest !== missing && t('najniżej {percent}%', { percent: lowest }),
          range !== missing && t('starczyłoby jeszcze na ok. {distance}', { distance: range })].filter(Boolean).join(' · ')}
      </dd>
      <Battery percent={energy} tone={energy > 50 ? 'good' : energy > 20 ? 'low' : 'empty'} />
    </div>}
    {hasThreshold && <div className="metric-card">
      <dt><Gauge size={18} aria-hidden="true" />{t('Próg mleczanowy')}</dt>
      <dd>{peak === 100 ? '100%' : `${Math.abs(peak - 100)}%`} <small>
        {t(peak > 100 ? 'powyżej progu' : peak < 100 ? 'poniżej progu' : 'osiągnięty próg')}
      </small></dd>
      <dd className="effort-tiles__details">
        {[t('maks. {hr}', { hr: beats(maxHr) }), t('próg {hr}', { hr: beats(thresholdHr) }),
          avgHr !== null && t('średnio {percent}% progu', { percent: Math.round(avgHr / thresholdHr * 100) })].filter(Boolean).join(' · ')}
      </dd>
      <ZoneGauge zones={thresholdZones} value={peak} />
    </div>}
  </dl>;
}
