import { normalizeSport } from '../shared/language.ts';
import { isRaceOver, raceLimits, raceUrl } from '../shared/races.ts';
import type { Race, RaceFields, RaceRun } from '../shared/races.ts';
import type { RaceContext, WorkoutRaces } from './contracts.ts';
import { dayMilliseconds } from './training-context.ts';

export const distanceTolerance = 0.25;

/** The UTC midnight of a real calendar day, or null. */
export function calendarDay(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const start = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(start) && new Date(start).toISOString().slice(0, 10) === value ? start : null;
}

export function isRaceDate(value: unknown): value is string {
  return calendarDay(value) !== null && String(value) >= '2000-01-01' && String(value) <= '2100-12-31';
}

export function localDays(timeZone: string | undefined) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (time: number) => format.format(time);
}

/** Whole calendar days; both dates are read as UTC midnights, so clock changes do not count. */
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / dayMilliseconds;

export const isRun = (sport: string) => /\brun(?:ning)?\b|\btreadmill\b/.test(normalizeSport(sport));

const cleanText = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').trim();

/** Completes the request schema, which checks only types and ranges. */
export function raceFields(body: RaceFields): RaceFields | null {
  const name = cleanText(body.name).replace(/\s+/g, ' ');
  const comment = cleanText(body.comment);
  return name && name.length <= raceLimits.name && comment.length <= raceLimits.comment && isRaceDate(body.date)
    ? { ...body, name, comment } : null;
}

/** Encoding can lengthen a link; one over the limit would be refused when the race is edited later. */
export function raceLink(value: string) {
  const link = raceUrl(value.trim());
  return link && link.length <= raceLimits.url ? link : null;
}

/** Pairs races with runs, each used once, starting with the closest distance. */
export function matchResults(candidates: { raceId: string; run: RaceRun; distance: number }[]) {
  const results = new Map<string, RaceRun>();
  const used = new Set<string>();
  for (const { raceId, run } of candidates.toSorted((a, b) => a.distance - b.distance)) {
    if (results.has(raceId) || used.has(run.id)) continue;
    results.set(raceId, run);
    used.add(run.id);
  }
  return results;
}

export function raceContext(race: RaceFields, days: number): RaceContext {
  const { name, comment, terrain, distanceM, ascentM, goalSeconds, main } = race;
  return { name, comment, terrain, distanceM, ascentM, goalSeconds, main, days };
}

// An older workout says nothing about how ready the runner is for a race that is ahead today.
const currentWorkoutDays = 28;

/** The race a workout of that local day was, and the races that are still ahead today. Expects races ordered by date. */
export function workoutRaces(races: Race[], workoutId: string, day: string, today: string): WorkoutRaces {
  const own = races.find((race) => race.result?.id === workoutId);
  const later = daysBetween(day, today) > currentWorkoutDays ? []
    : races.filter((race) => race.date > day && !isRaceOver(race));
  const [next] = later;
  const main = later.find((race) => race.main);
  const context = (race: Race | undefined) => race ? raceContext(race, daysBetween(today, race.date)) : null;
  return { thisRace: own ? raceContext(own, 0) : null, next: context(next), nextMain: main === next ? null : context(main) };
}
