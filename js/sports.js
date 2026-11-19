// Sport, week-type and load definitions. Plain script (no modules) so index.html works from file://.
// Colors are CSS variables defined in colors.css — change them there.

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const SEGMENTS = [
  { label: 'Early morning', short: 'Early', hint: '5–8', from: 5, to: 8 },
  { label: 'Morning', short: 'Morn', hint: '8–11', from: 8, to: 11 },
  { label: 'Lunch', short: 'Lunch', hint: '11–14', from: 11, to: 14 },
  { label: 'Afternoon', short: 'Aft', hint: '14–18', from: 14, to: 18 },
  { label: 'Evening', short: 'Eve', hint: '18–21', from: 18, to: 21 },
  { label: 'Late evening', short: 'Late', hint: '21+', from: 21, to: 24 },
];

const INTENSITIES = ['easy', 'moderate', 'hard'];

// What happened to a planned session (per dated week).
const STATUSES = ['done', 'partial', 'skipped'];
const STATUS_WEIGHT = { done: 1, partial: 0.5, skipped: 0 };
const RACE_PRIORITIES = ['A', 'B', 'C'];
// Flags shown per priority: A = main goal, B = important, C = training race.
const RACE_FLAGS = { A: '⚑⚑⚑', B: '⚑⚑', C: '⚑' };

// Race categories; color follows the matching sport (colors.css).
const RACE_CATEGORIES = [
  { id: 'run', label: 'Running', color: 'var(--sport-run)' },
  { id: 'trail', label: 'Trail running', color: 'var(--sport-trail)' },
  { id: 'triathlon', label: 'Triathlon', color: 'var(--race-triathlon)' },
  { id: 'skimo', label: 'Skimo', color: 'var(--sport-ski)' },
  { id: 'cycling', label: 'Cycling', color: 'var(--sport-cycling)' },
  { id: 'swim', label: 'Swimming', color: 'var(--sport-swim)' },
  { id: 'mountaineering', label: 'Mountaineering', color: 'var(--sport-mountaineering)' },
  { id: 'hiit', label: 'Fitness / HIIT', color: 'var(--sport-hiit)' },
  { id: 'other', label: 'Other', color: 'var(--race)' },
];
const RACE_CATEGORY_BY_ID = Object.fromEntries(RACE_CATEGORIES.map((c) => [c.id, c]));

// metrics: which targets make sense. distUnit: unit the distance is entered and shown in.
// group: used for grouped weekly totals and for rules (run / swim / bike).
// load: how much the sport counts towards the day-load color (1 = full training, 0 = none).
const SPORTS = [
  { id: 'run', label: 'Run', color: 'var(--sport-run)', intensity: 'moderate', metrics: ['distance', 'duration'], distUnit: 'km', duration: 60, group: 'run', load: 1 },
  { id: 'trail', label: 'Trail run', color: 'var(--sport-trail)', intensity: 'moderate', metrics: ['distance', 'duration', 'elevation'], distUnit: 'km', duration: 75, group: 'run', load: 1 },
  { id: 'intervals', label: 'Intervals', color: 'var(--sport-intervals)', intensity: 'hard', metrics: ['distance', 'duration'], distUnit: 'km', duration: 60, group: 'run', load: 1 },
  { id: 'cycling', label: 'Cycling', color: 'var(--sport-cycling)', intensity: 'moderate', metrics: ['distance', 'duration', 'elevation'], distUnit: 'km', duration: 90, group: 'bike', load: 1 },
  { id: 'swim', label: 'Swim', color: 'var(--sport-swim)', intensity: 'moderate', metrics: ['distance', 'duration'], distUnit: 'm', duration: 45, group: 'swim', load: 1 },
  { id: 'strength', label: 'Strength', color: 'var(--sport-strength)', intensity: 'moderate', metrics: ['duration'], duration: 45, load: 1 },
  { id: 'hiit', label: 'HIIT', color: 'var(--sport-hiit)', intensity: 'hard', metrics: ['duration'], duration: 60, load: 1 },
  { id: 'ski', label: 'Ski touring', color: 'var(--sport-ski)', intensity: 'moderate', metrics: ['duration', 'elevation'], duration: 240, load: 1 },
  { id: 'mountaineering', label: 'Mountaineering', color: 'var(--sport-mountaineering)', intensity: 'moderate', metrics: ['duration', 'elevation'], duration: 360, load: 1 },
  { id: 'climbing', label: 'Climbing', color: 'var(--sport-climbing)', intensity: 'moderate', metrics: ['duration'], duration: 120, load: 1 },
  { id: 'dancing', label: 'Dancing', color: 'var(--sport-dancing)', intensity: 'easy', metrics: ['duration'], duration: 90, load: 0.3 },
  { id: 'rest', label: 'Rest', color: 'var(--sport-rest)', intensity: 'easy', metrics: [], load: 0 },
];

const SPORT_BY_ID = Object.fromEntries(SPORTS.map((s) => [s.id, s]));

// Week themes (Coros training phases).
const WEEK_TYPES = [
  { id: 'prep', label: 'Preparation', color: 'var(--week-prep)' },
  { id: 'base', label: 'Base', color: 'var(--week-base)' },
  { id: 'build', label: 'Build', color: 'var(--week-build)' },
  { id: 'peak', label: 'Peak', color: 'var(--week-peak)' },
  { id: 'race', label: 'Race', color: 'var(--week-race)' },
  { id: 'transition', label: 'Transition', color: 'var(--week-transition)' },
];
const WEEK_TYPE_BY_ID = Object.fromEntries(WEEK_TYPES.map((t) => [t.id, t]));

// Weekly goals a template can set. `stat` is the weekly total it is compared with; `round` is the
// step scaled goals are rounded to.
const GOALS = [
  { id: 'runKm', label: 'Run', hint: 'run + trail + intervals', unit: 'km', round: 1, color: 'var(--sport-run)' },
  { id: 'swimM', label: 'Swim', unit: 'm', round: 100, color: 'var(--sport-swim)' },
  { id: 'bikeKm', label: 'Bike', unit: 'km', round: 5, color: 'var(--sport-cycling)' },
  { id: 'hours', label: 'Total time', unit: 'h', round: 0.5, color: 'var(--goal-time)' },
  { id: 'elevM', label: 'Elevation', unit: 'm', round: 50, color: 'var(--sport-mountaineering)' },
  // Count goals (not scaled by progression). Without a value the week-type guideline applies (guidelines.js).
  { id: 'strengthSessions', label: 'Strength sessions', unit: '×', round: 1, color: 'var(--sport-strength)', count: true },
  { id: 'qualitySessions', label: 'Hard sessions', unit: '×', round: 1, color: 'var(--sport-hiit)', count: true },
  { id: 'restDays', label: 'Rest / easy days', unit: '×', round: 1, color: 'var(--sport-rest)', count: true },
];
// +pct % per consecutive week on the same template; scaleSessions also grows the run, swim and bike sessions.
const DEFAULT_PROGRESSION = { enabled: false, pct: 10, scaleSessions: false };

// Day-load color strip. Session load = minutes × intensity factor × sport load weight.
const DAY_LOAD = {
  intensity: { easy: 0.4, moderate: 1, hard: 1.7 },
  defaultMinutes: 45, // used when a session has no duration
  restBelow: 45, // day load under this: gray rest / easy day
  fullAt: 210, // day load at which the color reaches full strength
  curve: 1.6, // above 1 keeps light and medium days paler, so hard days stand out more
  minStrength: 15, // % of sport color on the lightest training day (rest is --load-rest)
  saturate: 0.6, // extra saturation at full load (0 = sport color as defined, 1 = maximum)
  darken: 0, // black mixed in at full load (0 = brightest)
  secondShare: 0.3, // second sport gets its own color when its load is at least this share of the top one
};

if (typeof module !== 'undefined') module.exports = { DAYS, SEGMENTS, INTENSITIES, STATUSES, STATUS_WEIGHT, RACE_PRIORITIES, RACE_CATEGORIES, RACE_CATEGORY_BY_ID, SPORTS, SPORT_BY_ID, WEEK_TYPES, WEEK_TYPE_BY_ID, GOALS, DEFAULT_PROGRESSION, DAY_LOAD };
