const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, el } = require('../browser');

let browser, page;
test.before(async () => { browser = await launch(); page = await browser.page(); });
test.after(async () => { await browser.close(); });

// Dates relative to today so the tests do not age: Monday of this week + n days, as YYYY-MM-DD.
const dayExpr = (n) => `(() => { const d = Store.addDays(Store.mondayOf(new Date()), ${n}); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()`;
const preview = () => page.ev(`[...document.querySelectorAll('.plan-preview li')].map((l) => l.children[1].textContent).join(',')`);
const weeks = (n) => page.set('.plan-form-fields input[type=number]', n);
const create = () => page.ev(`${el.byText('.plan-form button', 'Create plan')}.click()`).then(() => page.wait(150));
const weekHeader = () => page.ev(`document.querySelector('#weekStatus').textContent + ' | ' + document.querySelectorAll('.act').length`);

// B race in week 9 of 12, A target in week 12 (two weeks between), a C race earlier.
const RACES = `(s) => { const d = (n) => ${dayExpr('n')}; s.races = [
  { id: 'b', name: 'Winter 10k', date: d(8 * 7 + 6), priority: 'B', category: 'run' },
  { id: 'a', name: 'Skimo Champs', date: d(11 * 7 + 6), priority: 'A', category: 'skimo' },
  { id: 'c', name: 'Fun run', date: d(4 * 7 + 6), priority: 'C', category: 'run' } ]; }`;

test('plan structure follows the races in the calendar', async () => {
  await page.seed(RACES);
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await page.set('#pf-race', 'a');
  assert.equal(await page.ev(`document.querySelector('.plan-form-fields input[type=text]').value`), 'Skimo Champs plan');
  assert.equal(await page.ev(`document.querySelector('.plan-form .date-text').disabled`), true, 'start is set by the race');
  assert.equal(await preview(), 'Base,Base,Base,Recovery,Build,Build,Build,Build,Race,Recovery,Peak,Race');
  await weeks(6);
  assert.equal(await preview(), 'Base,Base,Race,Recovery,Peak,Race');
  await weeks(20);
  assert.match(await page.text('.plan-form'), /Starts 8 weeks ago/);
});

test('plan without target race still builds around races inside it', async () => {
  await page.seed(RACES);
  await page.click('#plansBtn');
  await page.click('#planAdd');
  // Same shape as with the target picked: the A race at the end still gets its taper week.
  assert.equal(await preview(), 'Base,Base,Base,Recovery,Build,Build,Build,Build,Race,Recovery,Peak,Race');
  assert.equal(await page.ev(`document.querySelector('.plan-form .date-text').disabled`), false, 'start is free without a target');
});

test('creating a plan assigns templates; overlapping plan is refused', async () => {
  await page.seed(RACES);
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await page.set('#pf-race', 'a');
  await create();
  const s = await page.state();
  const name = (id) => s.templates.find((t) => t.id === id).name;
  assert.equal(s.plans[0].name, 'Skimo Champs plan');
  assert.deepEqual(s.plans[0].weeks.map((w) => name(w.templateId)), ['Base Running', 'Base Running', 'Base Running', 'Recovery', 'Build', 'Build', 'Build', 'Build', 'Race (Taper)', 'Recovery', 'Peak', 'Race (Taper)']);
  await page.click('#planAdd');
  await page.set('#pf-race', 'b');
  assert.match(await page.text('.plan-clash'), /Overlaps plan “Skimo Champs plan”/);
  assert.equal(await page.ev(`${el.byText('.plan-form button', 'Create plan')}.disabled`), true);
});

test('a plan hides a manual week and gives it back when moved away', async () => {
  await page.fresh();
  await page.set('#weekType', 'build');
  await page.ev(`document.querySelector('.act .status-btn').click()`);
  await page.wait();
  assert.equal(await page.count('.act.st-done'), 1);

  await page.click('#plansBtn');
  await page.click('#planAdd');
  await weeks(3);
  await create();
  await page.click('#plansClose');
  assert.match(await weekHeader(), /^Base week · follows Base Running · New plan 1\/3/);
  assert.equal(await page.count('.act.st-done'), 0, 'manual marks are hidden');

  // A mark set inside the plan belongs to the plan.
  await page.ev(`document.querySelector('.act .status-btn').click()`);
  await page.wait();
  let s = await page.state();
  assert.deepEqual(Object.values(s.plans[0].weeks[0].status), ['done']);
  assert.equal(Object.keys(s.status).length, 1, 'the manual week still has its own mark by date');

  // Move the plan three weeks later by dragging its shelf chip in month view.
  await page.click('#viewMonth');
  const target = await page.ev(dayExpr(21));
  const visible = await page.count(`.mweek[data-monday="${target}"]`);
  if (!visible) await page.click('#next');
  await page.drag(`document.querySelector('.mplan.shelf')`, `document.querySelector('.mweek[data-monday="${target}"]')`);
  s = await page.state();
  assert.equal(s.plans[0].start, target);
  assert.deepEqual(Object.values(s.plans[0].weeks[0].status), ['done'], 'plan data travelled');

  await page.click('#today');
  await page.click('#viewWeek');
  assert.equal(await weekHeader(), 'Build week · follows Build | 17', 'manual week is back');
  assert.equal(await page.count('.act.st-done'), 1);
});

test('plan chip inside the month grid drags by whole weeks; undo restores', async () => {
  await page.fresh();
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await weeks(2);
  await create();
  await page.click('#plansClose');
  await page.click('#viewMonth');
  const from = await page.ev(dayExpr(0));
  const to = await page.ev(dayExpr(7));
  await page.drag(`document.querySelector('.mweek[data-monday="${from}"] .mplan')`, `document.querySelector('.mweek[data-monday="${to}"]')`);
  assert.equal((await page.state()).plans[0].start, to);
  await page.click('#undo');
  assert.equal((await page.state()).plans[0].start, from);
});

test('template and type picked inside a plan are stored in the plan', async () => {
  await page.fresh();
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await weeks(2);
  await create();
  await page.click('#plansClose');
  await page.choose(`document.querySelector('#weekTpl')`, 'Base Skiing');
  const s = await page.state();
  assert.equal(s.templates.find((t) => t.id === s.plans[0].weeks[0].templateId).name, 'Base Skiing');
  assert.deepEqual(s.weekMeta, {});
});

test('races: flags by priority, category colour, sorting, export and import', async () => {
  await page.seed(`(s) => { const d = (n) => ${dayExpr('n')}; s.races = [
    { id: '1', name: 'Main ultra', date: d(6), priority: 'A', category: 'trail' },
    { id: '2', name: 'tune-up 10k', date: d(5), priority: 'B', category: 'run' },
    { id: '3', name: 'Parkrun', date: d(4), priority: 'C', category: 'run' } ]; }`);
  assert.deepEqual(await page.texts('.race-tag'), ['⚑ Parkrun', '⚑⚑ tune-up 10k', '⚑⚑⚑ Main ultra']);
  assert.match(await page.ev(`document.querySelector('.race-tag').style.cssText`), /--sport-run/);
  assert.match(await page.text('#nextRace'), /^⚑⚑⚑ Main ultra · A · /, 'chip shows the A race, not the nearer C race');

  await page.click('#racesBtn');
  const order = () => page.ev(`[...document.querySelectorAll('.race-row')].map((r) => r.querySelector('input').value).join(',')`);
  assert.equal(await order(), 'Parkrun,tune-up 10k,Main ultra');
  await page.ev(`document.querySelectorAll('#raceSort button')[1].click()`);
  assert.equal(await order(), 'Main ultra,Parkrun,tune-up 10k', 'by name, case ignored');
  await page.ev(`document.querySelectorAll('#raceSort button')[1].click()`);
  assert.equal(await order(), 'tune-up 10k,Parkrun,Main ultra', 'reversed');

  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitnessplan-races-'));
  const good = path.join(dir, 'races.json');
  const bad = path.join(dir, 'other.json');
  const existing = (await page.state()).races[0];
  fs.writeFileSync(good, JSON.stringify({ kind: 'fitnessplan-races', version: 1, races: [{ name: existing.name, date: existing.date }, { name: 'Patrouille', date: '2031-04-18', priority: 'A', category: 'skimo' }, { name: 'broken', date: '18.04.2031' }] }));
  fs.writeFileSync(bad, JSON.stringify({ hello: 1 }));
  await page.setFiles('#raceImportFile', [good]);
  assert.equal(await page.ev(`window.__alert`), '1 race added, 1 already there.');
  assert.equal((await page.state()).races.length, 4);
  await page.setFiles('#raceImportFile', [bad]);
  assert.equal(await page.ev(`window.__alert`), 'other.json does not contain races.');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dates are entered and shown as YYYY/MM/DD whatever the browser language', async () => {
  await page.fresh();
  await page.click('#racesBtn');
  await page.click('#raceAdd');
  const type = (value) => page.ev(`(() => { const i = document.querySelector('.race-row .date-text'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('change')); return [i.value, i.checkValidity(), JSON.parse(localStorage.getItem('fitnessplan.v1')).races[0].date]; })()`);
  assert.match(await page.ev(`document.querySelector('.race-row .date-text').value`), /^\d{4}\/\d{2}\/\d{2}$/);
  assert.deepEqual(await type('2031/02/28'), ['2031/02/28', true, '2031-02-28']);
  assert.deepEqual(await type('2031-3-7'), ['2031/03/07', true, '2031-03-07']);
  assert.deepEqual(await type('02/28/2031'), ['02/28/2031', false, '2031-03-07'], 'US order refused, value kept');
  assert.deepEqual(await type('2031/02/30'), ['2031/02/30', false, '2031-03-07'], 'impossible date refused');
});


test('a week hidden under a plan is pointed out in week and month view', async () => {
  await page.fresh();
  await page.set('#weekType', 'build');
  assert.equal(await page.ev(`document.querySelector('#hiddenNote').hidden`), true);
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await weeks(2);
  await create();
  await page.click('#plansClose');
  assert.equal(await page.text('#hiddenNote'), 'Under this plan, kept: Build week (Build)');
  await page.click('#viewMonth');
  assert.deepEqual(await page.texts('.mweek-note.hidden-note'), ['hides: Build week (Build)']);
});

test('rebuild adapts a plan to races added later and keeps edits', async () => {
  await page.fresh();
  await page.click('#plansBtn');
  await page.click('#planAdd');
  await weeks(6);
  await create();
  await page.click('#plansClose');
  // Mark something done in week 1, then add an A race at the end of week 6.
  await page.ev(`document.querySelector('.act .status-btn').click()`);
  await page.wait();
  await page.ev(`(() => { const s = JSON.parse(localStorage.getItem('fitnessplan.v1')); s.races = [{ id: 'a', name: 'Late entry', date: ${dayExpr(5 * 7 + 6)}, priority: 'A', category: 'run' }]; s.rev += 1; localStorage.setItem('fitnessplan.v1', JSON.stringify(s)); localStorage.setItem('fitnessplan.v1.rev', String(s.rev)); })()`);
  await page.reload();
  await page.click('#plansBtn');
  await page.ev(`${el.byText('.plan-row button', 'Rebuild')}.click()`);
  await page.wait(200);
  const s = await page.state();
  const names = s.plans[0].weeks.map((w) => s.templates.find((t) => t.id === w.templateId).name);
  assert.deepEqual(names.slice(-2), ['Peak', 'Race (Taper)']);
  assert.deepEqual(Object.values(s.plans[0].weeks[0].status), ['done'], 'done mark kept');
  await page.ev(`${el.byText('.plan-row button', 'Rebuild')}.click()`);
  await page.wait(200);
  assert.match(await page.ev(`window.__alert`), /already matches/);
});

test('header chip shows the next A race, earlier races in its tooltip', async () => {
  await page.seed(`(s) => { const d = (n) => ${dayExpr('n')}; s.races = [
    { id: '1', name: 'Parkrun', date: d(8), priority: 'C', category: 'run' },
    { id: '2', name: 'Main ultra', date: d(40), priority: 'A', category: 'trail' } ]; }`);
  assert.match(await page.text('#nextRace'), /^⚑⚑⚑ Main ultra · A · in \d+ days$/);
  assert.match(await page.ev(`document.querySelector('#nextRace').title`), /Before it: Parkrun \(C, \d{4}\/\d\d\/\d\d\)/);
});

test('hovering a race suggestion highlights the race as well as the sessions', async () => {
  await page.seed(`(s) => { const d = (n) => ${dayExpr('n')}; s.races = [{ id: 'r1', name: 'Adamello', date: d(6), priority: 'A', category: 'skimo' }];
    s.weekMeta[Store.weekKey(new Date())] = { templateId: s.templates.find((t) => t.name === 'Base Running').id }; }`);
  const card = `[...document.querySelectorAll('#warnings li')].find((l) => /Hard or long session within 2 days of Adamello/.test(l.textContent))`;
  const marked = () => page.ev(`[document.querySelectorAll('.act.hl').length, document.querySelectorAll('.race-tag.hl').length]`);
  assert.deepEqual(await marked(), [0, 0]);
  await page.ev(`${card}.dispatchEvent(new MouseEvent('mouseenter'))`);
  const [sessions, races] = await marked();
  assert.ok(sessions >= 1, 'sessions marked');
  assert.equal(races, 1, 'race marked');
  await page.ev(`${card}.dispatchEvent(new MouseEvent('mouseleave'))`);
  assert.deepEqual(await marked(), [0, 0]);
  // A suggestion about the race only (wrong week type) marks just the race.
  const typeCard = `[...document.querySelectorAll('#warnings li')].find((l) => /A race Adamello is on Sun/.test(l.textContent))`;
  await page.ev(`${typeCard}.dispatchEvent(new MouseEvent('mouseenter'))`);
  assert.deepEqual(await marked(), [0, 1]);
  await page.ev(`${typeCard}.dispatchEvent(new MouseEvent('mouseleave'))`);
});

test('no page errors', () => { assert.deepEqual(page.errors, []); });
