import type { Terrain } from '../shared/races.ts';

export type Fields = Record<string, unknown>;

export interface Summary {
  startedAt: number;
  sport: string;
  distanceM: number | null;
  activeSeconds: number | null;
  avgHr: number | null;
}

export interface CloudWorkout extends Summary {
  sourceKey: string;
  modifiedAt: number | null;
  cloud: Fields;
}

export interface CloudIndex {
  workouts: CloudWorkout[];
  highWatermark: number;
  timeZone?: string;
}

export interface Analysis {
  summary: Summary;
  metrics: Fields;
  laps: Fields[];
  observations: string[];
  fitSha256: string;
  chart: boolean;
  deviceModel?: string | null;
}

/** What an AI request sees of a race. The date and the link stay local; `days` counts from today. */
export type RaceContext = {
  name: string;
  comment: string;
  terrain: Terrain;
  distanceM: number;
  ascentM: number | null;
  goalSeconds: number | null;
  main: boolean;
  days: number;
};

export type WorkoutRaces = {
  /** Set when the workout is the recording of a planned race. */
  thisRace: RaceContext | null;
  next: RaceContext | null;
  /** The nearest main race, when it is not already `next`. */
  nextMain: RaceContext | null;
};

export type PreparationWorkout = {
  daysBefore: number;
  sport: string;
  distanceM: number | null;
  activeSeconds: number | null;
  ascentM: number | null;
  avgHr: number | null;
  hrTss: number | null;
};

export type RaceAssessmentInput = {
  race: RaceContext;
  /** All sports, up to 365 days before today. */
  workouts: PreparationWorkout[];
  /** The earlier run chosen for comparison and the workouts from the 84 days before it, all sports. */
  reference: {
    daysAgo: number;
    distanceM: number | null;
    elapsedSeconds: number | null;
    ascentM: number | null;
    avgHr: number | null;
    workouts: PreparationWorkout[];
  } | null;
};
