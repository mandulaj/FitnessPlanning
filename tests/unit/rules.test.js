const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../load');

// Helpers defined inside the sandbox: build rule contexts from the starter templates.
const SETUP = `
  const S = Store.fresh();
  const T = (name) => S.templates.find((t) => t.name === name);
  const statsOf = (list) => {
    const acts = list.filter((a) => a.sport !== 'rest' && !a.optional);
    const sum = (f, group) => acts.filter((a) => !group || SPORT_BY_ID[a.sport].group === group).reduce((t, a) => t + (f(a) || 0), 0);
    return { acts, stats: { hours: sum((a) => a.durationMin) / 60, runKm: sum((a) => a.distance, 'run'), swimM: sum((a) => a.distance, 'swim'), bikeKm: sum((a) => a.distance, 'bike'), elevM: sum((a) => a.elevationM) } };
  };
  const ctx = (name, extra = {}) => {
    const t = T(name);
    const s = statsOf(t.activities);
    return { acts: s.acts, sportById: SPORT_BY_ID, type: t.type, typeLabel: WEEK_TYPE_BY_ID[t.type].label, goals: t.goals, stats: s.stats, previous: [], races: [], planned: true, ...extra };
  };
  const prev = (name, n = 3, planned = true) => Array.from({ length: n }, () => ({ type: T(name).type, stats: statsOf(T(name).activities).stats, planned }));
  const rules = (c) => Rules.check(c).map((w) => w.rule);
`;
const sandbox = () => {
  const { run } = load();
  return (source) => run(`(() => { ${SETUP} return (${source}); })()`);
};

test('every warning is well formed', () => {
  const run = sandbox();
  const all = run(`S.templates.flatMap((t) => Rules.check(ctx(t.name, { previous: prev('Base Running'), races: [{ name: 'X', priority: 'A', offset: 6 }] })))`);
  assert.ok(all.length > 5);
  const categories = run(`Rules.CATEGORIES`);
  for (const w of all) {
    assert.ok(w.key.startsWith(w.rule + ':'), w.key);
    assert.ok(categories.includes(w.category), w.category);
    assert.ok(['hint', 'warn'].includes(w.level));
    assert.ok(w.message.length > 10);
    assert.ok(Array.isArray(w.ids) && Array.isArray(w.links));
  }
});

test('starter base week: flags its real issues, nothing about goals', () => {
  const run = sandbox();
  const r = run(`rules(ctx('Base Running'))`);
  assert.ok(r.includes('back-to-back-hard'), 'Tue intervals then Wed HIIT');
  assert.ok(r.includes('hard-before-long'), 'Fri HIIT then Sat long run');
  assert.ok(r.includes('hard-count-high'), '3 hard sessions in a base week');
  assert.ok(!r.includes('goal-under') && !r.includes('goal-over'), 'planned totals match the template goals');
  assert.ok(!r.includes('strength-count') && !r.includes('rest-days'));
});

test('empty unplanned week raises nothing', () => {
  const run = sandbox();
  assert.deepEqual(run(`rules({ acts: [], sportById: SPORT_BY_ID, type: 'none', typeLabel: 'Unplanned', goals: {}, stats: { hours: 0, runKm: 0 }, previous: prev('Base Running'), races: [], planned: false })`), []);
});

test('goals: under and over, per goal', () => {
  const run = sandbox();
  const empty = run(`Rules.check({ ...ctx('Base Running'), acts: [], stats: { hours: 0, runKm: 0, swimM: 0 } }).filter((w) => w.rule === 'goal-under').map((w) => w.level)`);
  assert.deepEqual(empty, ['warn', 'warn', 'warn'], 'run, swim, time all far under');
  const over = run(`Rules.check(ctx('Build', { goals: { runKm: 60 } })).filter((w) => w.category === 'Goals').map((w) => w.rule + ':' + w.level)`);
  assert.deepEqual(over, ['goal-over:warn'], '101 km planned against 60');
  assert.deepEqual(run(`Rules.check(ctx('Build', { goals: { runKm: 95 } })).filter((w) => w.category === 'Goals')`), [], 'within 10% is fine');
});

test('volume ramp compares with the biggest recent week', () => {
  const run = sandbox();
  const ramp = run(`Rules.check(ctx('Build', { previous: prev('Base Running') })).filter((w) => w.rule === 'ramp').map((w) => w.level).sort()`);
  assert.deepEqual(ramp, ['hint', 'warn'], 'time +20% is a hint, run distance +36% a warning');
  assert.ok(!run(`rules(ctx('Base Running', { previous: prev('Base Running') }))`).includes('ramp'), 'same load: no ramp');
  assert.ok(!run(`rules(ctx('Base Running', { previous: [...prev('Recovery', 1), ...prev('Build', 2)] }))`).includes('ramp'), 'back from a light week is not a ramp');
});

test('no lighter week: only for weeks the user planned', () => {
  const run = sandbox();
  assert.ok(run(`rules(ctx('Base Running', { previous: prev('Base Running') }))`).includes('no-down-week'));
  assert.ok(!run(`rules(ctx('Base Running', { planned: false, previous: prev('Base Running') }))`).includes('no-down-week'));
  assert.ok(!run(`rules(ctx('Base Running', { previous: prev('Base Running', 3, false) }))`).includes('no-down-week'));
  assert.ok(!run(`rules(ctx('Base Running', { previous: [...prev('Recovery', 1), ...prev('Base Running', 2)] }))`).includes('no-down-week'), 'a recovery week resets it');
});

test('underworking: far below recent weeks, not in race or transition weeks', () => {
  const run = sandbox();
  assert.ok(run(`rules({ ...ctx('Recovery', { previous: prev('Build') }), type: 'base', typeLabel: 'Base' })`).includes('underwork'));
  assert.ok(!run(`rules(ctx('Recovery', { previous: prev('Build') }))`).includes('underwork'), 'transition week is meant to be light');
  assert.ok(!run(`rules(ctx('Race (Taper)', { previous: prev('Build') }))`).includes('underwork'));
});

test('intensity: range per week type, template goal wins', () => {
  const run = sandbox();
  assert.ok(!run(`rules(ctx('Build'))`).includes('hard-count-high'), '3 hard sessions fit a build week');
  assert.ok(run(`rules(ctx('Build', { goals: { qualitySessions: 2 } }))`).includes('hard-count-high'));
  assert.ok(run(`rules({ ...ctx('Recovery'), type: 'build', typeLabel: 'Build' })`).includes('hard-count-low'));
  assert.ok(run(`rules({ ...ctx('Recovery'), type: 'build', typeLabel: 'Build' })`).includes('no-quality-run'));
  assert.ok(run(`rules(ctx('Peak'))`).includes('hard-share'), '3 of 10 sessions hard');
  assert.ok(!run(`rules(ctx('Race (Taper)'))`).includes('hard-share'), 'not judged in race weeks');
});

test('recovery rules on hand-built weeks', () => {
  const run = sandbox();
  const week = (acts, extra = '') => `rules({ acts: ${acts}, sportById: SPORT_BY_ID, type: 'build', typeLabel: 'Build', goals: {}, stats: {}, previous: [], races: [], planned: true ${extra} })`;
  const hard = (id, day, segment, sport = 'hiit') => `{ id: '${id}', sport: '${sport}', day: ${day}, segment: ${segment}, intensity: 'hard', durationMin: 60 }`;
  const r = run(week(`[${hard('a', 0, 5)}, ${hard('b', 1, 0, 'intervals')}, ${hard('c', 2, 1)}]`));
  assert.ok(r.includes('back-to-back-hard') && r.includes('hard-cluster') && r.includes('short-night'));
  assert.ok(run(week(`[${hard('a', 2, 1)}, ${hard('b', 2, 4)}]`)).includes('same-day-hard'));
  assert.ok(run(week(`[0, 1, 2, 3].map((i) => ({ id: 'e' + i, sport: 'run', day: 4, segment: i + 1, intensity: 'easy', durationMin: 30 }))`)).includes('busy-day'));
  assert.ok(run(week(`[0, 1, 2, 3, 4, 5, 6].map((d) => ({ id: 'm' + d, sport: 'run', day: d, segment: 1, intensity: 'moderate', durationMin: 40 }))`)).includes('rest-days'), 'no easy day at all');
  assert.ok(!run(week(`[${hard('a', 1, 1)}, { id: 'l', sport: 'cycling', day: 2, segment: 1, intensity: 'easy', durationMin: 180 }]`)).includes('hard-before-long'), 'long easy session after a hard day is fine');
});

test('balance: strength count and strength before key run', () => {
  const run = sandbox();
  assert.ok(run(`rules({ ...ctx('Race (Taper)'), type: 'base', typeLabel: 'Base' })`).includes('strength-count'), 'one easy strength session against two wanted');
  assert.ok(!run(`rules(ctx('Race (Taper)'))`).includes('strength-count'), 'none wanted in a race week');
  assert.ok(run(`rules(ctx('Base Running', { goals: { strengthSessions: 3 } }))`).includes('strength-count'));
  assert.ok(run(`rules(ctx('Build'))`).includes('strength-before-run'), 'Thu strength before Fri 90 min trail run');
});

test('long run share only in normal weeks with enough distance', () => {
  const run = sandbox();
  assert.ok(run(`rules(ctx('Peak'))`).includes('long-run-share'), '30 of 72 km');
  assert.ok(!run(`rules(ctx('Base Skiing'))`).includes('long-run-share'), 'only 30 km in the week');
  assert.ok(!run(`rules(ctx('Race (Taper)'))`).includes('long-run-share'), 'the race is the long run');
});

test('race rules', () => {
  const run = sandbox();
  const race = (offset, priority = 'A') => `[{ name: 'Ultra', priority: '${priority}', offset: ${offset} }]`;
  const wrong = run(`rules(ctx('Build', { previous: prev('Build'), races: ${race(6)} }))`);
  for (const rule of ['race-week-type', 'pre-race-hard', 'taper-volume']) assert.ok(wrong.includes(rule), rule);
  assert.ok(!wrong.includes('no-down-week'), 'not judged in a race week');

  const taper = run(`rules(ctx('Race (Taper)', { previous: prev('Build'), races: ${race(6)} }))`);
  for (const rule of ['race-week-type', 'pre-race-hard', 'taper-volume', 'pre-race-strength']) assert.ok(!taper.includes(rule), `taper week must not raise ${rule}`);

  assert.ok(!run(`rules(ctx('Build', { previous: prev('Build'), races: ${race(6, 'C')} }))`).some((r) => ['race-week-type', 'pre-race-hard', 'taper-volume'].includes(r)), 'C races change nothing');
  assert.ok(run(`rules(ctx('Base Running', { races: ${race(8)} }))`).includes('pre-race-hard'), 'race early next week: weekend sessions count');
  assert.ok(run(`rules(ctx('Base Running', { races: ${race(-1)} }))`).includes('post-race'));
  assert.ok(!run(`rules(ctx('Recovery', { races: ${race(-1)} }))`).includes('post-race'));
});

test('sources and links come from the guidelines', () => {
  const run = sandbox();
  const taper = run(`Rules.check(ctx('Build', { previous: prev('Build'), races: [{ name: 'U', priority: 'A', offset: 6 }] })).find((w) => w.rule === 'taper-volume')`);
  assert.match(taper.source, /Bosquet/);
  assert.match(taper.links[0].url, /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//);
});
