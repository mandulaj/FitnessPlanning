const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, el } = require('../browser');

let browser, page;
test.before(async () => { browser = await launch(); page = await browser.page(); });
test.after(async () => { await browser.close(); });

const header = () => page.ev(`document.querySelector('#weekStatus').textContent + ' | ' + document.querySelectorAll('.act').length`);
const titles = (day, segment) => page.ev(`[...${el.cell(day, segment)}.querySelectorAll('.act-title')].map((e) => e.textContent)`);
const useTemplate = (name) => page.choose(`document.querySelector('#weekTpl')`, name);

test('a week is empty until something is assigned', async () => {
  await page.fresh();
  assert.equal(await header(), 'Unplanned week · empty | 0');
  assert.deepEqual(await page.texts('#warnings li'), ['Nothing to flag.']);
});

test('picking a type assigns the matching template; clearing empties the week', async () => {
  await page.fresh();
  await page.set('#weekType', 'build');
  assert.equal(await header(), 'Build week · follows Build | 17');
  await page.set('#weekTpl', '');
  assert.equal(await header(), 'Unplanned week · empty | 0');
});

test('drag moves a session and detaches the week from its template', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.drag(el.session('Intervals'), el.cell(3, 0));
  assert.deepEqual(await titles(3, 0), ['Intervals']);
  assert.deepEqual(await titles(1, 3), ['Dancing class']);
  assert.match(await header(), /customised from Base Running/);
  await page.reload();
  assert.deepEqual(await titles(3, 0), ['Intervals'], 'survives reload');
});

test('dropping a session back where it was changes nothing', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.drag(el.session('Uetliberg'), el.cell(4, 1));
  assert.match(await header(), /follows Base Running/);
});

test('palette chip creates a session and opens the editor', async () => {
  await page.fresh();
  await page.drag(el.chip('cycling'), el.cell(2, 1));
  assert.equal(await page.ev(`document.querySelector('#editor').open`), true);
  await page.ev(`document.querySelector('#f-distance').value = 40; document.querySelector('#f-title').value = 'Easy spin'; document.querySelector('#f-time').value = '7.30'; document.querySelector('#editorForm').requestSubmit()`);
  await page.wait();
  assert.deepEqual(await titles(2, 1), ['Easy spin']);
  assert.equal(await page.text('.act-meta'), '07:30 · 40 km · 1:30 h');
  assert.equal(await header(), 'Unplanned week · own sessions | 1');
  const tiles = await page.texts('#tiles .tile');
  assert.ok(tiles.includes('40 kmBike'), tiles.join(' | '));
});

test('click opens the editor; day and segment move the session', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.pressClick(el.session('Uetliberg'));
  assert.equal(await page.ev(`document.querySelector('#f-title').value`), 'Uetliberg');
  await page.ev(`document.querySelector('#f-seg').value = 0; document.querySelector('#f-day').value = 5; document.querySelector('#editorForm').requestSubmit()`);
  await page.wait();
  assert.deepEqual(await titles(5, 0), ['Uetliberg']);
});

test('alt-drag duplicates', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.drag(el.session('Uetliberg'), el.cell(0, 0), { alt: true });
  assert.deepEqual(await titles(0, 0), ['Uetliberg']);
  assert.deepEqual(await titles(4, 1), ['Uetliberg']);
});

test('locked session refuses to be dragged', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.drag(`${el.cell(2, 4)}.querySelector('.act.locked')`, el.cell(5, 4));
  assert.deepEqual(await titles(2, 4), ['Super Kondi']);
  assert.deepEqual(await titles(5, 4), []);
  assert.match(await header(), /follows Base Running/);
});

test('status cycles done, partial, skipped and does not detach the week', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  const button = `${el.session('Uetliberg')}.querySelector('.status-btn')`;
  const cls = () => page.ev(`${el.session('Uetliberg')}.className`);
  await page.ev(`${button}.click()`); assert.match(await cls(), /st-done/);
  await page.ev(`${button}.click()`); assert.match(await cls(), /st-partial/);
  assert.ok((await page.texts('#tiles .tile')).includes('0.5 / 12Done'));
  await page.ev(`${button}.click()`); assert.match(await cls(), /st-skipped/);
  await page.ev(`${button}.click()`); assert.doesNotMatch(await cls(), /st-/);
  assert.match(await header(), /follows Base Running/);
});

test('undo and redo by keyboard', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.drag(el.session('Intervals'), el.cell(3, 0));
  await page.key('z', 2); // Ctrl+Z
  assert.deepEqual(await titles(3, 0), []);
  assert.match(await header(), /follows Base Running/);
  await page.key('z', 10); // Ctrl+Shift+Z
  assert.deepEqual(await titles(3, 0), ['Intervals']);
  await page.click('#undo');
  await page.click('#undo');
  assert.equal(await header(), 'Unplanned week · empty | 0', 'second undo takes the template away again');
});

test('suggestions: grouped, dismiss for the week, mute a kind, restore both', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  const cards = () => page.count('#warnings li:not(.cat)');
  const before = await cards();
  assert.ok(before >= 3);
  assert.ok((await page.texts('#warnings li.cat')).includes('Recovery'));
  await page.click('#warnings li .w-actions button');
  assert.equal(await cards(), before - 1);
  await page.ev(`document.querySelector('#warnings li .w-actions .link').click()`);
  await page.wait();
  assert.ok((await cards()) < before - 1);
  assert.equal(await page.ev(`document.querySelector('#restoreDismissed').hidden || document.querySelector('#unmuteRules').hidden`), false);
  await page.click('#unmuteRules');
  await page.click('#restoreDismissed');
  assert.equal(await cards(), before);
});

test('references in suggestions are real links', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  const links = await page.ev(`[...document.querySelectorAll('#warnings a')].map((a) => [a.href, a.target, a.rel])`);
  assert.ok(links.length >= 1);
  for (const [href, target, rel] of links) {
    assert.match(href, /^https:\/\//);
    assert.equal(target, '_blank');
    assert.match(rel, /noopener/);
  }
});

test('side panels: folded by default, tiles in three fixed rows, choice remembered', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  const folded = () => page.ev(`[...document.querySelectorAll('[data-collapse]')].map((p) => p.classList.contains('collapsed'))`);
  assert.deepEqual(await folded(), [true, true]);
  assert.equal(await page.text('#goalsBrief'), '4 of 6 on target'); // run 74 of 75 km and 3 hard sessions (1–2 wanted) miss
  const rows = await page.ev(`(() => { const by = {}; for (const t of document.querySelectorAll('#tiles .tile')) { const y = Math.round(t.getBoundingClientRect().top); (by[y] = by[y] || []).push(t.querySelector('.k').textContent); } return Object.values(by).map((r) => r.join(',')); })()`);
  assert.deepEqual(rows, ['Run,Bike,Swim', 'Sessions,Hard,Done', 'Total time,Elevation']);
  await page.ev(`document.querySelectorAll('.collapse-btn').forEach((b) => b.click())`);
  await page.reload();
  assert.deepEqual(await folded(), [false, false]);
});

test('share of time: sorted biggest first in bars and pie, tooltip on hover', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.ev(`document.querySelectorAll('[data-collapse].collapsed .collapse-btn').forEach((b) => b.click())`);
  const shares = () => page.ev(`[...document.querySelectorAll('.sport-row .pct')].map((e) => parseInt(e.textContent, 10))`);
  const bars = await shares();
  assert.deepEqual(bars, [...bars].sort((a, b) => b - a));
  await page.hover(`document.querySelectorAll('.stack i')[1]`);
  assert.match(await page.ev(`document.querySelector('.float-tip').hidden + ' ' + document.querySelector('.float-tip').textContent`), /^false Trail run.*32 km.*2 sessions/);
  await page.ev(`${el.byText('.tabs button', 'Pie')}.click()`);
  await page.wait();
  assert.equal(await page.count('.donut circle'), 7);
  assert.equal(await page.count('.sport-row .bar'), 0);
  assert.deepEqual(await shares(), bars);
});


test('copy a week and paste it onto another: replace or add', async () => {
  await page.fresh();
  assert.equal(await page.ev(`document.querySelector('#pasteWeek').disabled`), true);
  await useTemplate('Base Running');
  await page.click('#copyWeek');
  await page.click('#next');
  await page.click('#pasteWeek');
  assert.equal(await header(), 'Unplanned week · own sessions | 17');
  assert.deepEqual(await titles(1, 3), ['Intervals', 'Dancing class'], 'order inside a cell kept');
  // Pasting again onto a week with sessions: confirm() is stubbed to OK, so it replaces.
  await page.click('#pasteWeek');
  assert.equal(await page.count('.act'), 17);
  await page.ev(`window.confirm = () => false`);
  await page.click('#pasteWeek');
  assert.equal(await page.count('.act'), 34, 'Cancel adds instead');
  await page.ev(`window.confirm = () => true`);
  const ids = await page.ev(`[...document.querySelectorAll('.act')].map((e) => e.dataset.id)`);
  assert.equal(new Set(ids).size, 34, 'pasted sessions get their own ids');
  await page.click('#prev');
  assert.match(await header(), /follows Base Running \| 17/, 'source week untouched');
});

const openGoals = () => page.ev(`document.querySelector('[data-collapse="goals"].collapsed .collapse-btn')?.click()`);
const goalRow = (label) => page.ev(`(() => { const r = [...document.querySelectorAll('.goal-row')].find((e) => e.firstChild.textContent.startsWith(${JSON.stringify(label)})); return r ? r.textContent : null; })()`);

test('goals can be set for one week only, with or without a template', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await openGoals();
  assert.match(await goalRow('Run'), /74 \/ 75 km/);
  await page.ev(`${el.byText('#goals button', 'Adjust for this week')}.click()`);
  await page.wait();
  assert.equal(await page.ev(`document.querySelector('.goal-edit input').placeholder`), '75', 'template value shown as hint');
  await page.set('.goal-edit input', 60);
  await page.ev(`${el.byText('#goals button', 'Done')}.click()`);
  await page.wait();
  assert.match(await goalRow('Run'), /^Run this week.*74 \/ 60 km/);
  assert.ok((await page.texts('#warnings li')).some((t) => /Over goal — Run: 74 km planned, goal 60 km/.test(t)), 'suggestions use the week goal');
  assert.match(await header(), /follows Base Running/, 'week still follows its template');
  await page.click('#next');
  await useTemplate('Base Running');
  assert.match(await goalRow('Run'), /74 \/ 75 km/, 'other weeks keep the template goal');

  // A week without template can carry goals of its own.
  await page.click('#next');
  await page.ev(`${el.byText('#goals button', 'Adjust for this week')}.click()`);
  await page.wait();
  await page.set('.goal-edit input', 20);
  await page.ev(`${el.byText('#goals button', 'Done')}.click()`);
  await page.wait();
  assert.match(await goalRow('Run'), /0 \/ 20 km/);
});

test('sessions grow with the progression when the template asks for it', async () => {
  await page.seed(`(s) => { const t = s.templates[0]; t.progression = { enabled: true, pct: 10, scaleSessions: true }; }`);
  const longRun = () => page.ev(`${el.session('Long run')}.querySelector('.act-meta').textContent`);
  const swim = () => page.ev(`${el.session('Swim')}.querySelector('.act-meta').textContent`);
  const strength = () => page.ev(`${el.session('Knee strength')}.querySelector('.act-meta').textContent`);
  const seen = [];
  for (let i = 0; i < 3; i++) {
    await useTemplate('Base Running');
    seen.push([await longRun(), await swim(), await strength()]);
    await page.click('#next');
  }
  assert.deepEqual(seen, [
    ['24 km · 2:30 h', '2000 m · 45 min', '40 min'],
    ['26.5 km · 2:45 h', '2200 m · 50 min', '40 min'],
    ['29 km · 3:00 h', '2400 m · 55 min', '40 min'],
  ], 'run and swim grow 10% a week, strength does not');
  // Editing a grown week keeps the grown numbers as its own.
  await page.click('#prev');
  await page.drag(el.session('Long run'), el.cell(6, 0));
  assert.match(await header(), /customised from Base Running/);
  assert.equal(await longRun(), '29 km · 3:00 h');
});

test('a sport can be left out of weekly time', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  await page.ev(`document.querySelector('[data-collapse="summary"].collapsed .collapse-btn')?.click()`);
  const tile = (label) => page.ev(`[...document.querySelectorAll('#tiles .tile')].find((t) => t.querySelector('.k').textContent === ${JSON.stringify(label)}).querySelector('.v').textContent`);
  assert.equal(await tile('Total time'), '17:35 h');
  assert.equal((await page.texts('.sport-row .name'))[0], 'Dancing ×2');
  await page.set('.time-filter select', 'dancing');
  assert.equal(await tile('Total time'), '13:05 h');
  assert.equal(await tile('Sessions'), '12', 'still counted as sessions');
  const rows = await page.texts('.sport-row');
  assert.match(rows[0], /^Trail run/);
  assert.match(rows[rows.length - 1], /^Dancing ×20%4:30 h \(not counted\)/);
  assert.deepEqual((await page.state()).settings.noTimeSports, ['dancing']);
  await page.click('.left-chip');
  assert.equal(await tile('Total time'), '17:35 h');
});

test('settings: theme can be forced or follow the system, and is remembered', async () => {
  await page.fresh();
  const theme = () => page.ev(`document.documentElement.dataset.theme + ' ' + getComputedStyle(document.body).backgroundColor`);
  const systemDark = (on) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] }).then(() => page.wait());
  await systemDark(false);
  const light = await theme();
  assert.match(light, /^light /);
  await systemDark(true);
  const dark = await theme();
  assert.match(dark, /^dark /, 'System follows the OS');
  assert.notEqual(dark.split(' ').slice(1).join(' '), light.split(' ').slice(1).join(' '), 'colours really change');

  await page.click('#settingsBtn');
  assert.equal(await page.ev(`document.querySelector('input[name=theme]:checked').value`), 'system');
  await page.ev(`document.querySelector('input[name=theme][value=light]').click()`);
  await page.wait();
  assert.match(await theme(), /^light /, 'Light wins over a dark OS');
  await page.reload();
  assert.match(await theme(), /^light /, 'remembered after reload');
  await systemDark(false);
  await page.click('#settingsBtn');
  await page.ev(`document.querySelector('input[name=theme][value=dark]').click()`);
  await page.wait();
  assert.match(await theme(), /^dark /, 'Dark wins over a light OS');
  await page.ev(`document.querySelector('input[name=theme][value=system]').click()`);
  await page.wait();
  assert.match(await theme(), /^light /);
  assert.equal(await page.ev(`localStorage.getItem('fitnessplan.theme')`), null, 'System leaves no stored override');
});

test('settings: counting options, muted suggestions and backup live in the dialog', async () => {
  await page.fresh();
  await useTemplate('Base Running');
  assert.equal(await page.count('.top #incOpt, .top #export, .top #import'), 0, 'moved out of the header');
  const tile = (label) => page.ev(`[...document.querySelectorAll('#tiles .tile')].find((t) => t.querySelector('.k').textContent === ${JSON.stringify(label)}).querySelector('.v').textContent`);
  await page.click('#settingsBtn');
  assert.equal(await page.count('#settings #export, #settings #import, #settings #settingsStorage'), 3);
  await page.click('#incOpt');
  assert.equal(await tile('Sessions'), '16', 'optional sessions counted (12 fixed + 4 optional)');
  await page.click('#incOpt');
  await page.ev(`[...document.querySelectorAll('#noTimeSports label')].find((l) => l.textContent === 'Dancing').querySelector('input').click()`);
  await page.wait();
  assert.equal(await tile('Total time'), '13:05 h');
  assert.equal(await page.text('#mutedNote'), 'No muted suggestions. Use “Mute” on a suggestion to hide that kind everywhere.');
  await page.click('#settingsClose');

  await page.ev(`[...document.querySelectorAll('#warnings li')].find((l) => /back-to-back/.test(l.textContent)).querySelector('.w-actions .link').click()`);
  await page.wait();
  await page.click('#settingsBtn');
  assert.deepEqual(await page.texts('#mutedList button'), ['Hard sessions back-to-back ×']);
  await page.click('#mutedList button');
  assert.deepEqual((await page.state()).settings.mutedRules, []);
  await page.ev(`document.querySelector('#settingsStorage').click()`);
  await page.wait();
  assert.equal(await page.ev(`document.querySelector('#storage').open && !document.querySelector('#settings').open`), true);
});

test('no page errors', () => { assert.deepEqual(page.errors, []); });
