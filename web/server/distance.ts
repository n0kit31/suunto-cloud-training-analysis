const day = 86_400_000;
const defaultPeriods = 12;
// shortcut: longer date filters keep only the most recent periods; page the chart if that is not enough.
const maxPeriods = 60;
export const namedSports = 7;

export type DistanceUnit = 'week' | 'month';
export type DistanceRow = { startedAt: number; sport: string; distanceM: number };

const periodStart = (utcDay: number, unit: DistanceUnit) => {
  const date = new Date(utcDay);
  return unit === 'month' ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
    : utcDay - ((date.getUTCDay() + 6) % 7) * day;
};

const shift = (start: number, unit: DistanceUnit, periods: number) => {
  const date = new Date(start);
  return unit === 'month' ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + periods, 1) : start + periods * 7 * day;
};

/** Calendar days (as UTC midnights) that start each period, plus the day after the last period. */
export function periodStarts(unit: DistanceUnit, today: number, first?: number, last?: number) {
  const final = periodStart(last ?? today, unit);
  const initial = first === undefined ? shift(final, unit, 1 - defaultPeriods) : periodStart(Math.min(first, final), unit);
  const starts = [shift(final, unit, 1)];
  while (starts[0] > initial && starts.length <= maxPeriods) starts.unshift(shift(starts[0], unit, -1));
  return starts;
}

/** Sums rows into the periods between consecutive instants; sports beyond `sports` share the '' key. */
export function distanceTotals(rows: DistanceRow[], edges: number[], sports: string[]) {
  const totals = edges.slice(0, -1).map(() => ({
    distanceM: {} as Record<string, number>, count: {} as Record<string, number>,
  }));
  for (const row of rows) {
    const index = edges.findLastIndex((edge) => edge <= row.startedAt);
    if (index < 0 || index >= totals.length) continue;
    const sport = sports.includes(row.sport) ? row.sport : '';
    totals[index].distanceM[sport] = (totals[index].distanceM[sport] ?? 0) + row.distanceM;
    totals[index].count[sport] = (totals[index].count[sport] ?? 0) + 1;
  }
  return totals;
}
