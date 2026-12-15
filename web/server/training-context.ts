import type { Fields } from './contracts.ts';

export const trainingHistoryDays = 365;
export const dayMilliseconds = 86_400_000;

export type PreviousWorkout = {
  daysBefore: number;
  distanceM: number | null;
  activeSeconds: number | null;
  ascentM: number | null;
  hrTss: number | null;
  workoutRecoverySeconds: number | null;
};

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function nonnegative(value: unknown): value is number {
  return value === 0 || positive(value);
}

export function validRecoverySeconds(value: unknown): value is number {
  return nonnegative(value) && value <= 315_360_000;
}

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

function totals(rows: PreviousWorkout[]) {
  const distances = rows.map(row => row.distanceM).filter(positive);
  const durations = rows.map(row => row.activeSeconds).filter(positive);
  const loads = rows.map(row => row.hrTss).filter(nonnegative);
  const sum = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) : undefined;
  return {
    count: rows.length,
    distanceCount: distances.length, distanceM: sum(distances),
    activeTimeCount: durations.length, activeSeconds: sum(durations),
    hrTssCount: loads.length, hrTss: sum(loads),
    longestDistanceM: distances.length ? Math.max(...distances) : undefined,
  };
}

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
  return {
    lookbackDays: trainingHistoryDays,
    workoutCount: previous.length,
    earliestWorkoutDaysBefore: previous.length ? Math.ceil(Math.max(...previous.map(row => row.daysBefore))) : undefined,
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
      paceSecondsPerKmWithSimilarAscentPerKm: summarize(pacePeers, currentPace),
    },
    previousFourWeeks: totals(previous.filter(row => row.daysBefore <= 28)),
    preparationWeeks: Array.from({ length: 12 }, (_, index) => ({
      weeksBefore: index + 1,
      ...totals(previous.filter(row => row.daysBefore > index * 7 && row.daysBefore <= (index + 1) * 7)),
    })),
  };
}
