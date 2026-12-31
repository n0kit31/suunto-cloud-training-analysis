import type { Provider } from './providers.ts';

export const terrains = ['road', 'trail', 'mountain'] as const;
export type Terrain = (typeof terrains)[number];

export const raceLimits = {
  name: 120, comment: 1000, url: 500, distanceM: 1_000_000, ascentM: 50_000, goalSeconds: 14 * 86_400,
} as const;

export type RaceFields = {
  name: string;
  /** Calendar day of the start, YYYY-MM-DD. */
  date: string;
  terrain: Terrain;
  distanceM: number;
  ascentM: number | null;
  goalSeconds: number | null;
  main: boolean;
  comment: string;
  url: string;
  /** An earlier run from the library to compare with. */
  referenceWorkoutId: string | null;
};

export type RaceRun = {
  id: string;
  startedAt: number;
  sport: string;
  distanceM: number | null;
  /** From start to finish with pauses, as a race is timed; active time when the recording has nothing else. */
  elapsedSeconds: number | null;
  ascentM: number | null;
};

export type ResultMode = 'auto' | 'manual' | 'none';

export type Race = RaceFields & {
  id: string;
  /** Calendar days from today in the library's time zone; negative after the race. */
  daysUntil: number;
  resultMode: ResultMode;
  result: RaceRun | null;
  reference: RaceRun | null;
};

/** Over once its day has passed or a run is linked as its result. */
export const isRaceOver = (race: Race) => race.daysUntil < 0 || race.result !== null;

export type RaceDetail = Race & {
  assessments: Record<Provider, {
    /** stale: written before the race was last changed. */
    result: { text: string; createdAt: number; stale: boolean } | null;
    status?: string;
    error?: string | null;
  }>;
};

export type RaceCourse = { name: string; distanceM: number; ascentM: number | null; terrain: Terrain | null };
/** What a model read from a race page. The date belongs to the edition on the page, which may be an earlier one. */
export type RacePage = { event: string; date: string | null; courses: RaceCourse[] };
export type RaceLookup = { status: 'queued' | 'running' | 'done' | 'failed'; error: string | null; page: RacePage | null };

/** The normalized address of a public web page, or null. */
export function raceUrl(value: string) {
  if (value.length > raceLimits.url || !URL.canParse(value)) return null;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.hostname.includes('.')
    ? url.href : null;
}
