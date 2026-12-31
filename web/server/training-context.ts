import type { Fields, PreparationWorkout, RaceContext } from './contracts.ts';

export const trainingHistoryDays = 365;
export const recentDays = 14;
export const dayMilliseconds = 86_400_000;
const sameStartMilliseconds = 300_000;

export type PreviousWorkout = {
  daysBefore: number;
  distanceM: number | null;
  activeSeconds: number | null;
  ascentM: number | null;
  hrTss: number | null;
  workoutRecoverySeconds: number | null;
};

export function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function nonnegative(value: unknown): value is number {
  return value === 0 || positive(value);
}

export function validRecoverySeconds(value: unknown): value is number {
  return nonnegative(value) && value <= 315_360_000;
}

/** Written out as 6:06, because models tend to quote seconds unconverted. */
export function pace(secondsPerKm: unknown) {
  if (!positive(secondsPerKm)) return undefined;
  const seconds = Math.round(secondsPerKm);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Explains pace. */
export const paceNote = 'Fields with paceMinPerKm in their name are ready to quote as min/km, such as 6:06; never state a pace in seconds.';

function summarize(values: number[], current: unknown) {
  const count = values.length;
  if (!count) return { count };
  const sorted = values.toSorted((a, b) => a - b);
  const median = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
  return {
    count, median,
    ...(nonnegative(current) ? {
      lowerCount: values.filter(value => value < current).length,
      equalCount: values.filter(value => value === current).length,
    } : {}),
  };
}

/** How many workouts a sum covers, sent only when some of them lack that measurement. */
export function partialCount(values: number[], rows: unknown[]) {
  return values.length < rows.length ? values.length : undefined;
}

export function totals(rows: Pick<PreviousWorkout, 'distanceM' | 'activeSeconds' | 'hrTss'>[]) {
  const distances = rows.map(row => row.distanceM).filter(positive);
  const durations = rows.map(row => row.activeSeconds).filter(positive);
  const loads = rows.map(row => row.hrTss).filter(nonnegative);
  const sum = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) : undefined;
  return {
    count: rows.length,
    distanceCount: partialCount(distances, rows), distanceM: sum(distances),
    activeTimeCount: partialCount(durations, rows), activeSeconds: sum(durations),
    hrTssCount: partialCount(loads, rows), hrTss: sum(loads),
    longestDistanceM: distances.length ? Math.max(...distances) : undefined,
  };
}

/** The same effort recorded twice; short separate efforts do not overlap, so they stay. */
function duplicates(a: PreparationWorkout, b: PreparationWorkout) {
  if (!positive(a.activeSeconds) || !positive(b.activeSeconds)) return false;
  const apart = Math.abs(a.daysBefore - b.daysBefore) * dayMilliseconds;
  const longer = Math.max(a.activeSeconds, b.activeSeconds);
  return apart <= sameStartMilliseconds && apart < longer * 1000 && Math.abs(a.activeSeconds - b.activeSeconds) <= longer * 0.05;
}

const knownValues = (row: PreparationWorkout) => [row.distanceM, row.ascentM, row.hrTss].filter(value => value !== null).length;

/** One effort stored under two sports counts once, as the record that knows more. */
export function distinctWorkouts<T extends PreparationWorkout>(workouts: T[]) {
  const rows: T[] = [];
  for (const workout of workouts) {
    const twin = rows.findIndex(other => duplicates(workout, other));
    if (twin < 0) rows.push(workout);
    else if (knownValues(workout) > knownValues(rows[twin])) rows[twin] = workout;
  }
  return rows;
}

/** A second recording of the workout itself starts within minutes of it and did not come before it. */
export const earlierWorkouts = <T extends PreparationWorkout>(workouts: T[]) =>
  workouts.filter(row => row.daysBefore * dayMilliseconds > sameStartMilliseconds);

const isRecord = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON that costs a model few tokens: whole numbers, and lists of records as tables that name each field once. */
export function compactJson(payload: unknown) {
  return JSON.stringify(payload, (_, value) => {
    if (typeof value === 'number') return Math.round(value);
    if (!Array.isArray(value) || value.length < 2 || !value.every(isRecord)) return value;
    const records = value as Fields[];
    const columns = [...new Set(records.flatMap(record => Object.keys(record).filter(key => record[key] != null)))];
    return { columns, rows: records.map(record => columns.map(column => record[column] ?? null)) };
  });
}

/** Explains the shape of compactJson. */
export const tableNote = 'A list of records is a table: columns names the fields and every row holds one record in that order. Null and omitted values are unknown, not zero.';

/** What a model sees of a race: picked fields only, so a date or a link on the object cannot get out. */
export function raceNotes({ name, comment, terrain, distanceM, ascentM, goalSeconds, main, days }: RaceContext) {
  return {
    name, comment, terrain, distanceM, ascentM,
    ascentPerKm: ascentM === null ? undefined : Math.round(ascentM * 1000 / distanceM),
    goalSeconds,
    goalPaceMinPerKm: goalSeconds === null ? undefined : pace(goalSeconds * 1000 / distanceM),
    main, days, weeksLeft: Math.round(days / 7),
  };
}

/** Records may start later than the period asked for, so days before the first one are unknown rather than empty. */
export const earliestWorkout = (rows: Pick<PreviousWorkout, 'daysBefore'>[]) =>
  rows.length ? Math.ceil(Math.max(...rows.map(row => row.daysBefore))) : undefined;

export function trainingContext(previous: PreviousWorkout[], current: Fields, sport: string) {
  const { distanceM, activeSeconds, ascentM, hrTss, workoutRecoverySeconds } = current;
  const byDistance = positive(distanceM);
  const marathonDistance = ['running', 'treadmill running', 'track running'].includes(sport) &&
    byDistance && distanceM >= 40_000 && distanceM <= 45_000;
  const similar = previous.filter(row => {
    if (marathonDistance) return positive(row.distanceM) && row.distanceM >= 40_000 && row.distanceM <= 45_000;
    if (byDistance) return positive(row.distanceM) && Math.abs(row.distanceM / distanceM - 1) <= 0.2;
    return positive(activeSeconds) && positive(row.activeSeconds) && Math.abs(row.activeSeconds / activeSeconds - 1) <= 0.2;
  });
  const ascentPerKm = byDistance && nonnegative(ascentM) ? ascentM * 1000 / distanceM : null;
  const pacePeers = similar.flatMap(row => {
    if (ascentPerKm === null || !positive(row.distanceM) || !positive(row.activeSeconds) || !nonnegative(row.ascentM)) {
      return [];
    }
    const peerAscentPerKm = row.ascentM * 1000 / row.distanceM;
    return Math.abs(peerAscentPerKm - ascentPerKm) <= Math.max(4, ascentPerKm * 0.2)
      ? [row.activeSeconds * 1000 / row.distanceM] : [];
  });
  const currentPace = byDistance && positive(activeSeconds) ? activeSeconds * 1000 / distanceM : undefined;
  const paces = summarize(pacePeers, currentPace);
  return {
    lookbackDays: trainingHistoryDays,
    workoutCount: previous.length,
    earliestWorkoutDaysBefore: earliestWorkout(previous),
    allSameSport: {
      distanceM: summarize(previous.map(row => row.distanceM).filter(positive), distanceM),
      activeSeconds: summarize(previous.map(row => row.activeSeconds).filter(positive), activeSeconds),
      hrTss: summarize(previous.map(row => row.hrTss).filter(nonnegative), hrTss),
      workoutRecoverySeconds: summarize(previous.map(row => row.workoutRecoverySeconds).filter(validRecoverySeconds),
        workoutRecoverySeconds),
    },
    similarSessions: {
      matchedBy: marathonDistance ? 'marathon_distance_40_to_45_km' : byDistance ? 'distance_within_20_percent' : 'duration_within_20_percent',
      count: similar.length,
      hrTss: summarize(similar.map(row => row.hrTss).filter(nonnegative), hrTss),
      workoutRecoverySeconds: summarize(similar.map(row => row.workoutRecoverySeconds).filter(validRecoverySeconds),
        workoutRecoverySeconds),
      paceMinPerKmWithSimilarAscentPerKm: 'median' in paces ? { ...paces, median: pace(paces.median) } : paces,
    },
    previousFourWeeks: totals(previous.filter(row => row.daysBefore <= 28)),
    preparationWeeks: Array.from({ length: 12 }, (_, index) => ({
      weeksBefore: index + 1,
      ...totals(previous.filter(row => row.daysBefore > index * 7 && row.daysBefore <= (index + 1) * 7)),
    })),
  };
}
