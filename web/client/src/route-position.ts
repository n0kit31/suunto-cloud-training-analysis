export type TimedPoint = [latitude: number, longitude: number, activeTime: number | null, heartRate?: number | null];

// The starts of heart-rate zones 2 to 5, when the workout has all four in rising order.
export function zoneLimits(value: unknown): number[] | null {
  return Array.isArray(value) && value.length === 4 &&
    value.every((limit, index) => Number.isFinite(limit) && limit > (index ? value[index - 1] : 0)) ? value : null;
}

// Cuts a line into stretches within one heart-rate zone (0 to 4, or -1 without a reading).
// Neighbors share a point, so the trace stays whole.
export function zoneRuns<P>(line: P[], limits: number[] | null, heartRate: (point: P) => unknown) {
  const runs: { zone: number; points: P[] }[] = [];
  for (let index = 1; index < line.length; index++) {
    const rate = heartRate(line[index]);
    const zone = limits && typeof rate === 'number' ? limits.filter((limit) => rate >= limit).length : -1;
    const last = runs.at(-1);
    if (last?.zone === zone) last.points.push(line[index]);
    else runs.push({ zone, points: [line[index - 1], line[index]] });
  }
  return runs;
}
export type RoutePosition = [latitude: number, longitude: number];
type Sample = [seconds: number, latitude: number, longitude: number, segment: number];

export function routeSamples(segments: TimedPoint[][]): Sample[] {
  return segments.flatMap((line, segment) => line.flatMap(([lat, lon, time]): Sample[] =>
    time === null ? [] : [[time, lat, lon, segment]],
  )).sort(([a], [b]) => a - b);
}

export function routePosition(samples: Sample[], time: number | null, maxGap = 10): RoutePosition | null {
  if (time === null) return null;
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const middle = (lo + hi) >>> 1;
    if (samples[middle][0] <= time) lo = middle + 1;
    else hi = middle;
  }
  const before = samples[lo - 1];
  const after = samples[lo];
  if (before && after && before[3] === after[3] && after[0] - before[0] <= maxGap) {
    const fraction = (time - before[0]) / (after[0] - before[0]);
    return [before[1] + (after[1] - before[1]) * fraction,
      before[2] + (after[2] - before[2]) * fraction];
  }
  if (before && time - before[0] <= 1) return [before[1], before[2]];
  if (after && after[0] - time <= 1) return [after[1], after[2]];
  return null;
}

// The active time a playback reaches after a share (1 is the whole route) of its duration.
// It resumes from the time `from`, and starts over without one or once that is the end.
export function playbackTime(samples: Sample[], from: number | null, share: number): number {
  const start = samples[0][0];
  const end = samples[samples.length - 1][0];
  const origin = from === null || from >= end ? start : Math.max(start, from);
  return Math.min(end, origin + (end - start) * share);
}

// The position at an active time of the playback. Null between two segments.
export function playbackPosition(samples: Sample[], time: number): RoutePosition | null {
  // A long workout is thinned to samples over 10 s apart, so playback draws a line across any gap in a segment.
  return routePosition(samples, time, Infinity);
}
