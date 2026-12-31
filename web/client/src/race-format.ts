import type { RaceRun, Terrain } from '../../shared/races';
import { distance, duration, sportLabel } from './format';
import type { DateLabels } from './format';
import type { Language, Translate } from './i18n';

export const terrainLabels: Record<Terrain, string> = { road: 'Asfalt', trail: 'Trail', mountain: 'Górski' };

// A race date is a calendar day, so it is read and printed in UTC and never shifts.
export function raceDay(date: string, language: Language) {
  return new Intl.DateTimeFormat(language === 'pl' ? 'pl-PL' : 'en-GB',
    { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(date));
}

export function countdown(days: number, t: Translate) {
  if (days === 0) return t('dzisiaj');
  if (days === 1) return t('jutro');
  if (days === -1) return t('wczoraj');
  return days > 0 ? t('za {count} dni', { count: days }) : t('{count} dni temu', { count: -days });
}

/** A length of time in words, so that minutes and seconds are not read as hours and minutes. */
export function span(seconds: number) {
  const parts = [[Math.floor(seconds / 3600), 'h'], [Math.floor(seconds / 60) % 60, 'min'], [seconds % 60, 's']];
  return parts.filter(([value]) => value).map(([value, unit]) => `${value}\u00a0${unit}`).join(' ');
}

export function goalDifference(elapsed: number | null | undefined, goal: number | null, t: Translate) {
  if (elapsed == null || goal == null) return null;
  const difference = Math.round(elapsed - goal);
  if (!difference) return t('zgodnie z celem');
  return t(difference < 0 ? '{time} szybciej niż cel' : '{time} wolniej niż cel', { time: span(Math.abs(difference)) });
}

export function runLabel(run: RaceRun, dates: DateLabels, language: Language) {
  return [dates.dateLabel(run.startedAt), sportLabel(run.sport, language), distance(run.distanceM, language),
    duration(run.elapsedSeconds)].join(' · ');
}

/** h:mm or h:mm:ss as seconds, or null. */
export function parseGoal(text: string) {
  const match = text.trim().match(/^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0) : null;
}

// Always with hours: a 45-minute goal written as 45:00 would be read back as 45 hours.
export function goalText(seconds: number) {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

/** A number written with a decimal point or comma, or null. */
export function parseDecimal(text: string) {
  const value = text.trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}
