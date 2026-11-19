const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, el } = require('../browser');

let browser, page;
test.before(async () => { browser = await launch(); page = await browser.page(); });
test.after(async () => { await browser.close(); });

const thisMonday = `(() => { const d = Store.mondayOf(new Date()); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()`;
const rowSelect = (monday, index) => `document.querySelector('.mweek[data-monday="${monday}"]').querySelectorAll('select')[${index}]`;

test('month view: empty weeks, week rows cover the month, label is fixed width', async () => {
  await page.fresh();
  await page.click('#viewMonth');
  const rows = await page.count('.mweek');
  assert.ok(rows >= 4 && rows <= 6);
  assert.equal(await page.count('.mday'), rows * 7);
  assert.equal(await page.count('.mact'), 0);
  assert.equal(await page.text('#planShelf .palette-hint'), 'No plans yet.');
  const before = await page.ev(`document.querySelector('#today').getBoundingClientRect().left`);
  for (let i = 0; i < 4; i++) await page.click('#next');
  assert.equal(await page.ev(`document.querySelector('#today').getBoundingClientRect().left`), before, 'buttons do not shift when the label changes');
});

test('month view: set type and template per week row, totals and suggestions follow', async () => {
  await page.fresh();
  await page.click('#viewMonth');
  const monday = await page.ev(thisMonday);
  await page.choose(rowSelect(monday, 0), 'Build');
  let s = await page.state();
  assert.equal(s.templates.find((t) => t.id === Object.values(s.weekMeta)[0].templateId).name, 'Build', 'type picks the matching template');
  await page.choose(rowSelect(monday, 1), 'Peak');
  const total = await page.ev(`[...document.querySelector('.mtotal[data-monday="${monday}"]').children].map((c) => c.textContent).filter(Boolean)`);
  assert.equal(total[0], '13:50 h');
  assert.ok(total.includes('Run 72 / 72 km'));
  assert.ok(total.some((t) => /suggestion/.test(t)));
  await page.hover(`document.querySelector('.mtotal[data-monday="${monday}"] .mhints')`);
  assert.match(await page.ev(`document.querySelector('.float-tip').hidden + ' ' + document.querySelector('.float-tip').textContent`), /^false Week \d+ · \d suggestions?(Volume|Intensity|Recovery|Balance|Goals|Race): /);
});

test('month view: past days dimmed, today marked, clicking a day opens the week', async () => {
  await page.fresh();
  await page.click('#viewMonth');
  assert.equal(await page.count('.mday.today'), 1);
  const expectedPast = await page.ev(`(() => { const first = document.querySelector('.mweek').dataset.monday.split('-').map(Number); const start = new Date(first[0], first[1] - 1, first[2]); const now = new Date(); return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - start) / 864e5); })()`);
  assert.equal(await page.count('.mday.past'), expectedPast);
  await page.ev(`document.querySelectorAll('.mday')[8].click()`);
  await page.wait();
  assert.equal(await page.ev(`document.querySelector('#month').hidden`), true);
  assert.match(await page.text('#weekLabel'), /^Week \d+ · /);
});

test('trend chart: three aligned charts, one bar per planned week, click opens the week', async () => {
  await page.fresh();
  await page.click('#viewMonth');
  const monday = await page.ev(thisMonday);
  await page.choose(rowSelect(monday, 1), 'Build');
  assert.equal(await page.count('#trend svg'), 3);
  assert.equal(await page.count('#trend svg:first-of-type .bar'), 1, 'only the planned week has load');
  assert.deepEqual(await page.texts('#trend .trend-title'), ['Weekly time (h)', 'Run distance (km)', 'Hard sessions']);
  assert.ok((await page.texts('#trend .phase-label')).includes('Build'), 'phase named, not only coloured');
  const hits = await page.count('#trend svg:first-of-type .hit');
  const index = await page.ev(`[...document.querySelectorAll('#trend svg:last-of-type .tick.current')].length`);
  assert.equal(index, 1, 'current week marked');
  await page.hover(`document.querySelectorAll('#trend svg:first-of-type .hit')[${Math.floor(hits / 2)}]`);
  assert.equal(await page.ev(`document.querySelector('.trend-tip').hidden`), false);
  assert.match(await page.text('.trend-tip'), /Week \d+ · .*Time.*Run.*Hard sessions/);
});

test('week view: today column marked with a time line, past days dimmed', async () => {
  await page.fresh();
  await page.set('#weekType', 'base');
  const today = await page.ev(`(new Date().getDay() + 6) % 7`);
  assert.equal(await page.count('.dayhead.today'), 1);
  assert.equal(await page.count('.dayhead.past'), today);
  const hour = await page.ev(`new Date().getHours()`);
  assert.equal(await page.count('.now-line'), hour >= 5 ? 1 : 0, 'no line before the first segment');
  await page.click('#next');
  assert.equal(await page.count('.dayhead.today, .dayhead.past, .now-line'), 0, 'future week is plain');
});

test('phone width: no sideways page scroll in either view', async () => {
  await page.fresh();
  await page.set('#weekType', 'base');
  await page.emulate({ width: 390, height: 844, mobile: true });
  const fits = () => page.ev(`document.documentElement.scrollWidth <= window.innerWidth`);
  assert.equal(await fits(), true, 'week view');
  await page.click('#viewMonth');
  assert.equal(await fits(), true, 'month view');
  await page.emulate({ width: 1560, height: 1000 });
});

test('templates: edit goals with progression, duplicate, export file format', async () => {
  await page.fresh();
  await page.click('#templates');
  await page.ev(`${el.byText('.tpl-row button', 'Duplicate')}.click()`);
  await page.wait();
  assert.deepEqual((await page.state()).templates.map((t) => t.name).slice(-1), ['Base Running copy']);
  await page.ev(`${el.byText('.tpl-row button', 'Edit')}.click()`);
  await page.wait();
  assert.equal(await page.text('#weekLabel'), 'Template: Base Running');
  assert.equal(await page.ev(`document.querySelector('[data-collapse="goals"]').classList.contains('collapsed')`), false, 'goal form opens while editing');
  await page.set('.goal-edit input', 30);
  await page.ev(`document.querySelector('.goal-prog input[type=checkbox]').click()`);
  await page.wait();
  await page.click('#tplDone');

  // Four weeks in a row on the template: 30, 33, 36, 40 km.
  await page.ev(`document.querySelector('[data-collapse="goals"].collapsed .collapse-btn')?.click()`);
  const goals = [];
  for (let i = 0; i < 4; i++) {
    await page.choose(`document.querySelector('#weekTpl')`, 'Base Running');
    goals.push(await page.ev(`document.querySelector('.goal-row .nums').textContent`));
    await page.click('#next');
  }
  assert.deepEqual(goals.map((g) => g.split(' / ')[1]), ['30 km', '33 km', '36 km', '40 km']);
});

test('month view: drag a session to another day and to another week', async () => {
  await page.fresh();
  await page.click('#viewMonth');
  const monday = await page.ev(thisMonday);
  const next = await page.ev(`(() => { const d = Store.addDays(Store.mondayOf(new Date()), 7); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()`);
  if (!(await page.count(`.mweek[data-monday="${next}"]`))) await page.click('#next'); // both weeks must be on screen
  if (!(await page.count(`.mweek[data-monday="${monday}"]`))) { await page.click('#prev'); }
  const both = (await page.count(`.mweek[data-monday="${monday}"]`)) && (await page.count(`.mweek[data-monday="${next}"]`));
  await page.choose(rowSelect(monday, 1), 'Base Running');
  const day = (m, d) => `document.querySelector('.mday[data-monday="${m}"][data-day="${d}"]')`;
  const names = (m, d) => page.ev(`[...${day(m, d)}.querySelectorAll('.mact')].map((e) => e.textContent.trim())`);
  const session = (m, d, text) => `[...${day(m, d)}.querySelectorAll('.mact')].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`;

  // Same week: Saturday long run to Thursday.
  await page.drag(session(monday, 5, 'Long run'), day(monday, 3));
  assert.deepEqual(await names(monday, 5), []);
  assert.ok((await names(monday, 3)).includes('Long run'));
  assert.equal(await page.ev(`document.querySelector('#month').hidden`), false, 'drag does not open the week');
  assert.equal(await page.count('.mweek-note'), 1, 'week is now customised');

  // Locked session stays.
  await page.drag(session(monday, 2, 'Super Kondi'), day(monday, 6));
  assert.ok((await names(monday, 2)).includes('Super Kondi'));

  // Other week: needs both rows visible in this month.
  if (both) {
    await page.drag(session(monday, 3, 'Long run'), day(next, 6));
    assert.ok(!(await names(monday, 3)).includes('Long run'));
    assert.deepEqual(await names(next, 6), ['Long run']);
    const s = await page.state();
    assert.equal(Object.keys(s.weeks).length, 2, 'target week got its own session list');
  }

  // Undo puts it back; plain click still opens the week.
  await page.click('#undo');
  if (both) await page.click('#undo');
  assert.deepEqual(await names(monday, 5), ['Long run']);
  await page.pressClick(session(monday, 5, 'Long run'));
  assert.equal(await page.ev(`document.querySelector('#month').hidden`), true);
});

test('no page errors', () => { assert.deepEqual(page.errors, []); });
