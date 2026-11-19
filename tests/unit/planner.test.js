const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../load');

// Plan starts Monday 2027-01-04; race(week, priority) puts a race on the Sunday of that plan week (1-based).
const SETUP = `
  const templates = Store.fresh().templates;
  const start = new Date(2027, 0, 4);
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const race = (week, priority, id) => ({ id: id || 'r' + week, name: 'Race ' + week, priority, date: iso(Store.addDays(start, (week - 1) * 7 + 6)) });
  const kinds = (weeks, races = [], targetId) => Planner.structure({ start, weeks, targetId, races, templates }).map((w) => w.kind).join(',');
`;
const sandbox = () => {
  const { run } = load(['planner.js']);
  return (source) => run(`(() => { ${SETUP} return (${source}); })()`);
};

test('no races: base, build, peak with a lighter week every fourth', () => {
  const run = sandbox();
  assert.equal(run(`kinds(12)`), 'base,base,base,transition,base,build,build,transition,build,build,peak,peak');
  assert.equal(run(`kinds(4)`), 'base,base,build,build', 'too short for peak or recovery');
  assert.equal(run(`kinds(1)`), 'base');
});

test('target race: plan ends peak, race', () => {
  const run = sandbox();
  assert.equal(run(`kinds(8, [race(8, 'A', 't')], 't')`), 'base,base,base,transition,build,build,peak,race');
  assert.equal(run(`kinds(2, [race(2, 'A', 't')], 't')`), 'peak,race');
  assert.equal(run(`kinds(1, [race(1, 'A', 't')], 't')`), 'race');
});

test('a C race is a race week only when it is the target', () => {
  const run = sandbox();
  assert.equal(run(`kinds(4, [race(2, 'C')])`), 'base,base,build,build');
  assert.equal(run(`kinds(4, [race(4, 'C', 't')], 't')`), 'base,base,peak,race');
});

test('B race before the A target: race, recovery, then taper into the target', () => {
  const run = sandbox();
  assert.equal(run(`kinds(12, [race(9, 'B'), race(12, 'A', 't')], 't')`), 'base,base,base,transition,build,build,build,build,race,transition,peak,race');
  assert.equal(run(`kinds(6, [race(3, 'B'), race(6, 'A', 't')], 't')`), 'base,base,race,transition,peak,race');
});

test('B race gets no taper week of its own', () => {
  const run = sandbox();
  assert.equal(run(`kinds(5, [race(4, 'B')])`), 'base,base,build,race,transition');
});

test('one week between two races: recovery wins over taper', () => {
  const run = sandbox();
  assert.equal(run(`kinds(5, [race(3, 'A'), race(5, 'A', 't')], 't')`), 'base,peak,race,transition,race');
});

test('races in consecutive weeks are both race weeks', () => {
  const run = sandbox();
  assert.equal(run(`kinds(4, [race(3, 'B'), race(4, 'A', 't')], 't')`), 'base,base,race,race');
});

test('two races in one week: target first, then highest priority', () => {
  const run = sandbox();
  const pick = run(`(() => { const a = race(3, 'A', 'a'); const b = race(3, 'B', 'b'); return [Planner.structure({ start, weeks: 3, races: [b, a], templates })[2].race.id, Planner.structure({ start, weeks: 3, targetId: 'b', races: [a, b], templates })[2].race.id]; })()`);
  assert.deepEqual(pick, ['a', 'b']);
});

test('weeks point at matching templates; without one they carry the type', () => {
  const run = sandbox();
  const names = run(`Planner.structure({ start, weeks: 6, targetId: 't', races: [race(3, 'B'), race(6, 'A', 't')], templates }).map((w) => templates.find((t) => t.id === w.week.templateId).name)`);
  assert.deepEqual(names, ['Base Running', 'Base Running', 'Race (Taper)', 'Recovery', 'Peak', 'Race (Taper)']);
  assert.deepEqual(run(`Planner.structure({ start, weeks: 2, targetId: 't', races: [race(2, 'A', 't')], templates: templates.filter((t) => t.type === 'base') }).map((w) => w.week)`), [{ type: 'peak' }, { type: 'race' }]);
  assert.equal(run(`Planner.templateFor('base', templates.filter((t) => t.name !== 'Base Running')).name`), 'Base Skiing', 'falls back to any template of the type');
});
