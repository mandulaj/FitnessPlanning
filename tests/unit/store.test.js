const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../load');

test('ISO week keys and Monday start', () => {
  const { run } = load();
  assert.equal(run(`Store.weekKey(new Date(2026, 10, 19))`), '2026-W47');
  assert.equal(run(`Store.weekKey(new Date(2027, 0, 1))`), '2026-W53'); // 1 Jan 2027 is a Friday
  assert.equal(run(`Store.weekKey(new Date(2026, 0, 1))`), '2026-W01');
  assert.equal(run(`Store.weekKey(new Date(2024, 11, 30))`), '2025-W01');
  assert.equal(run(`Store.mondayOf(new Date(2026, 10, 22)).toDateString()`), 'Mon Nov 16 2026'); // Sunday belongs to the week before
});

test('fresh state has starter templates and nothing planned', () => {
  const { run } = load();
  const s = run(`Store.fresh()`);
  assert.deepEqual(s.templates.map((t) => t.name), ['Base Running', 'Base Skiing', 'Build', 'Peak', 'Race (Taper)', 'Recovery']);
  assert.deepEqual([s.weeks, s.weekMeta, s.plans, s.races], [{}, {}, [], []]);
  assert.equal(s.model, 2);
  for (const t of s.templates) assert.ok(Object.keys(t.goals).length, `${t.name} has goals`);
});

test('normalize rejects things that are not a plan', () => {
  const { run } = load();
  assert.equal(run(`Store.normalize({ foo: 1 })`), null);
  assert.equal(run(`Store.normalize(null)`), null);
  assert.equal(run(`Store.normalize({ version: 2, templates: [] })`), null);
});

test('normalize migrates the first save format (single template)', () => {
  const { run } = load();
  const s = run(`Store.normalize({ version: 1, template: [{ id: 'x', sport: 'run', day: 0, segment: 1 }, { sport: 'nope', day: 0, segment: 0 }], weeks: { '2026-W47': [{ id: 'y', sport: 'swim', day: 2, segment: 1 }] } })`);
  assert.equal(s.version, 2);
  assert.equal(s.templates[0].name, 'Default');
  assert.equal(s.templates[0].activities.length, 1, 'unknown sport dropped');
  assert.equal(s.templates[0].activities[0].intensity, 'moderate', 'intensity filled from sport');
  assert.deepEqual(Object.keys(s.weeks), ['2026-W47']);
  assert.deepEqual([s.status, s.races, s.plans, s.settings.mutedRules], [{}, [], [], []]);
});

test('normalize converts saves from before plan-owned weeks', () => {
  const { run } = load();
  const s = run(`(() => {
    const old = Store.fresh();
    delete old.model;
    old.plans = [{ id: 'p', name: 'Old plan', start: '2026-11-30', weeks: [{}, { templateId: old.templates[2].id }] }];
    old.weeks = { '2026-W49': [{ id: 'x', sport: 'swim', day: 0, segment: 1, intensity: 'easy' }] };
    old.status = { '2026-W49': { x: 'done' }, '2026-W46': { z: 'done' } };
    old.dismissed = { '2026-W49': ['k'] };
    return [Store.normalize(JSON.parse(JSON.stringify(old))), old.defaultTemplateId];
  })()`);
  const [state, defaultId] = s;
  const first = state.plans[0].weeks[0];
  assert.equal(first.templateId, defaultId, 'plan week without template keeps showing the old default');
  assert.equal(first.activities.length, 1, 'edited sessions moved into the plan');
  assert.deepEqual(first.status, { x: 'done' });
  assert.deepEqual(first.dismissed, ['k']);
  assert.deepEqual(state.weeks, {}, 'nothing left by date under the plan');
  assert.deepEqual(Object.keys(state.status), ['2026-W46']);
  assert.equal(state.weekMeta['2026-W46'].templateId, defaultId, 'week with done marks keeps its sessions');
  assert.equal(state.model, 2);
});

test('normalize is stable: a second pass changes nothing', () => {
  const { run } = load();
  assert.ok(run(`(() => {
    const s = Store.fresh();
    s.races = [{ id: 'r', name: 'R', date: '2027-02-28', priority: 'A', category: 'skimo' }];
    s.plans = [{ id: 'p', name: 'P', start: '2026-11-16', weeks: [{ templateId: s.templates[0].id, status: { a: 'done' } }] }];
    const once = Store.normalize(JSON.parse(JSON.stringify(s)));
    const twice = Store.normalize(JSON.parse(JSON.stringify(once)));
    return JSON.stringify(once) === JSON.stringify(twice);
  })()`));
});

test('normalize cleans status, races, plans and settings', () => {
  const { run } = load();
  const s = run(`Store.normalize({
    version: 2, model: 2, templates: [{ id: 't', name: 'x', activities: [] }],
    status: { '2026-W47': { a: 'done', b: 'bogus' }, bad: { a: 'done' } },
    races: [{ name: 'R', date: '2026-12-01', priority: 'Z', category: 'nope' }, { date: 'nope' }],
    plans: [{ name: 'P', start: '2026-11-18', weeks: [{ templateId: 'gone', type: 'build' }, { templateId: 't' }] }, { name: 'empty', start: '2026-11-16', weeks: [] }],
    settings: { mutedRules: ['ramp', 3], noTimeSports: ['dancing', 'nope'] }, rev: 7, savedAt: '2026-11-19T10:00:00.000Z',
  })`);
  assert.deepEqual(s.status, { '2026-W47': { a: 'done' } });
  assert.deepEqual(s.races.map((r) => [r.name, r.date, r.priority, r.category]), [['R', '2026-12-01', 'A', 'run']]);
  assert.equal(s.plans.length, 1, 'plan without weeks dropped');
  assert.equal(s.plans[0].start, '2026-11-16', 'start snapped to Monday');
  assert.deepEqual(s.plans[0].weeks, [{ type: 'build' }, { templateId: 't' }], 'unknown template dropped');
  assert.deepEqual(s.settings, { includeOptional: false, mutedRules: ['ramp'], noTimeSports: ['dancing'] });
  assert.deepEqual([s.rev, s.savedAt], [7, '2026-11-19T10:00:00.000Z']);
});

test('template files round-trip and get fresh ids', () => {
  const { run } = load();
  const r = run(`(() => {
    const s = Store.fresh();
    const file = Store.templatesFile(s.templates.slice(0, 2));
    const back = Store.parseTemplates(JSON.parse(JSON.stringify(file)));
    return { kind: file.kind, names: back.map((t) => t.name), goals: back[0].goals, freshIds: back[0].id !== s.templates[0].id, junk: Store.parseTemplates({ a: 1 }), fromBackup: Store.parseTemplates(JSON.parse(JSON.stringify(s))).length };
  })()`);
  assert.equal(r.kind, 'fitnessplan-templates');
  assert.deepEqual(r.names, ['Base Running', 'Base Skiing']);
  assert.ok(r.goals.runKm > 0 && r.freshIds);
  assert.equal(r.junk, null);
  assert.equal(r.fromBackup, 6, 'a full backup can be used as a template source');
});

test('race files round-trip, drop bad entries, accept a full backup', () => {
  const { run } = load();
  const r = run(`(() => {
    const races = [{ id: 'a', name: 'Zermatt', date: '2027-04-18', priority: 'A', category: 'skimo', notes: 'n' }];
    const file = Store.racesFile(races);
    const s = Store.fresh(); s.races = races;
    return {
      file,
      back: Store.parseRaces(JSON.parse(JSON.stringify(file))),
      mixed: Store.parseRaces({ kind: 'fitnessplan-races', races: [{ name: 'ok', date: '2027-01-01' }, { name: 'bad', date: '01.01.2027' }] }).map((x) => x.name),
      junk: Store.parseRaces({ hello: 1 }),
      fromBackup: Store.parseRaces(JSON.parse(JSON.stringify(s))).length,
    };
  })()`);
  assert.equal(r.file.kind, 'fitnessplan-races');
  assert.equal(r.file.races[0].id, undefined, 'ids are not exported');
  assert.equal(r.back[0].name, 'Zermatt');
  assert.notEqual(r.back[0].id, 'a');
  assert.deepEqual(r.mixed, ['ok']);
  assert.equal(r.junk, null);
  assert.equal(r.fromBackup, 1);
});

test('load reports unreadable stored data and keeps a copy', () => {
  const { run, storage } = load();
  storage.set('fitnessplan.v1', '{{{ not json');
  const r = run(`(() => { const l = Store.load(); return { problem: l.problem, raw: l.raw, templates: l.state.templates.length }; })()`);
  assert.match(r.problem, /could not be read/);
  assert.equal(r.raw, '{{{ not json');
  assert.equal(storage.get('fitnessplan.v1'), '{{{ not json', 'original left alone');
  assert.equal(storage.get('fitnessplan.v1.unreadable'), '{{{ not json');
  assert.equal(r.templates, 6, 'page still gets a usable state');
});

test('save stores a revision marker and reports failure', () => {
  const { run, storage } = load();
  assert.equal(run(`(() => { const s = Store.fresh(); s.rev = 4; return Store.save(s); })()`), null);
  assert.equal(storage.get('fitnessplan.v1.rev'), '4');
  assert.equal(run(`Store.peek().rev`), 4);
  const message = run(`(() => { localStorage.setItem = () => { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; }; return Store.save(Store.fresh()); })()`);
  assert.equal(message, 'Browser storage is full.');
});

test('starter upgrade adds missing starters and never overwrites goals', () => {
  const { run } = load();
  const r = run(`(() => {
    const s = Store.fresh();
    s.templates = s.templates.filter((t) => t.name !== 'Recovery');
    s.templates[0].goals = { runKm: 1 };
    s.starters = 1;
    Store.upgrade(s);
    return { names: s.templates.map((t) => t.name), kept: s.templates[0].goals, again: Store.addStarters(s) };
  })()`);
  assert.ok(r.names.includes('Recovery'));
  assert.deepEqual(r.kept, { runKm: 1 });
  assert.equal(r.again, 0);
});

test('normalize keeps goals set for single weeks and the session-scaling option', () => {
  const { run } = load();
  const s = run(`Store.normalize({
    version: 2, model: 2,
    templates: [{ id: 't', name: 'x', activities: [], progression: { enabled: true, pct: 8, scaleSessions: true } }],
    weekMeta: { '2026-W47': { goals: { runKm: 50, bogus: 3, swimM: -1 } }, '2026-W48': { goals: {} } },
    plans: [{ name: 'P', start: '2026-11-16', weeks: [{ templateId: 't', goals: { hours: 9 } }] }],
  })`);
  assert.deepEqual(s.weekMeta, { '2026-W47': { goals: { runKm: 50 } } }, 'unknown and non-positive goals dropped, empty entry dropped');
  assert.deepEqual(s.plans[0].weeks[0].goals, { hours: 9 });
  assert.deepEqual(s.templates[0].progression, { enabled: true, pct: 8, scaleSessions: true });
});
