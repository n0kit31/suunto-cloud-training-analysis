import React from 'react';
import { BatteryMedium, Gauge } from 'lucide-react';
import type { Measurements } from './api';
import { missing, numeric } from './format';
import { useLanguage } from './i18n';

function Battery({ percent, tone }: { percent: number; tone: 'good' | 'low' | 'empty' }) {
  return <dd className={`battery battery--${tone}`} aria-hidden="true">
    <span style={{ height: `${Math.min(100, Math.max(0, percent))}%` }} />
  </dd>;
}

// Lower limits of the five heart-rate zones as a percent of the threshold; the last value ends the scale.
const zones = [65, 80, 89, 95, 100, 110];
const scaleStart = zones[0], scaleEnd = zones[zones.length - 1];
// Position on the gauge, from 0 to 100.
const onScale = (percent: number) =>
  (Math.min(scaleEnd, Math.max(scaleStart, percent)) - scaleStart) / (scaleEnd - scaleStart) * 100;

function ThresholdGauge({ percent }: { percent: number }) {
  return <dd className="threshold-gauge" aria-hidden="true">
    <svg viewBox="0 0 76 44">
      {zones.slice(0, -1).map((from, index) => <path key={from} d="M8 38a30 30 0 0 1 60 0" pathLength="100"
        strokeDasharray={`${onScale(zones[index + 1]) - onScale(from) - 1.5} 200`} strokeDashoffset={-onScale(from)} />)}
      <circle cx="8" cy="38" r="4.2" transform={`rotate(${onScale(percent) * 1.8} 38 38)`} />
    </svg>
  </dd>;
}

export function EffortTiles({ metrics, avgHr }: { metrics: Measurements; avgHr: number | null }) {
  const { language, t } = useLanguage();
  const { enduranceEndPercent: energy, enduranceLowestPercent, enduranceDistanceM, thresholdHr, maxHr } = metrics;
  const hasEnergy = typeof energy === 'number';
  const hasThreshold = typeof thresholdHr === 'number' && thresholdHr > 0 && typeof maxHr === 'number' && maxHr > 0;
  if (!hasEnergy && !hasThreshold) return null;
  const beats = (value: unknown) => numeric(value, t('ud./min'), true, language);
  const lowest = numeric(enduranceLowestPercent, '', true, language);
  const range = typeof enduranceDistanceM === 'number' ? numeric(enduranceDistanceM / 1000, 'km', enduranceDistanceM >= 1000, language) : missing;
  const peak = hasThreshold ? Math.round(maxHr / thresholdHr * 100) : 0;

  return <dl className="metric-cards effort-tiles" aria-label={t('Energia i próg mleczanowy')}>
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
      <ThresholdGauge percent={peak} />
    </div>}
  </dl>;
}
