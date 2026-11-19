const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, el, FAKE_FILE } = require('../browser');

let browser, page;
test.before(async () => { browser = await launch(); page = await browser.page(); });
test.after(async () => { await browser.close(); });

const chip = () => page.ev(`document.querySelector('#storageChip').textContent + ' [' + document.querySelector('#storageChip').className.replace('storage-chip ', '') + ']'`);
const banner = () => page.ev(`document.querySelector('#saveBanner').hidden ? null : document.querySelector('#saveBanner').textContent`);
const stored = () => page.ev(`(() => { const raw = localStorage.getItem('fitnessplan.v1'); try { const s = JSON.parse(raw); return { rev: s.rev, races: s.races.length, templates: s.templates.length }; } catch (e) { return raw; } })()`);
const addRace = async (p = page) => { await p.ev(`document.querySelector('#racesBtn').click(); document.querySelector('#raceAdd').click(); document.querySelector('#racesClose').click()`); await p.wait(); };
const snapshots = () => page.ev(`Persist.listSnapshots().then((l) => l.map((x) => x.reason))`);
const fileRaces = () => page.ev(`JSON.parse(__file.content).races.length`);

test('nothing is stored until something changes; each save is numbered', async () => {
  await page.fresh();
  assert.equal(await chip(), 'Browser only [plain]');
  assert.equal(await stored(), null);
  await addRace();
  assert.deepEqual(await stored(), { rev: 1, races: 1, templates: 6 });
  assert.equal(await banner(), null);
});

test('a failed save is shown and recovers on retry', async () => {
  await page.fresh();
  await addRace();
  await page.ev(`window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }`);
  await addRace();
  assert.equal(await chip(), 'Not saved [bad]');
  assert.match(await banner(), /Changes are not being saved in the browser\. Browser storage is full\./);
  assert.equal((await stored()).races, 1, 'old save untouched');
  await page.ev(`Storage.prototype.setItem = window.__setItem`);
  await page.ev(`${el.byText('#saveBanner button', 'Try again')}.click()`);
  await page.wait();
  assert.equal(await banner(), null);
  assert.equal((await stored()).races, 2, 'nothing was lost in memory');
});

test('unreadable stored data is never overwritten', async () => {
  await page.fresh();
  await page.ev(`localStorage.setItem('fitnessplan.v1', '{{{ not json')`);
  await page.reload();
  assert.equal(await chip(), 'Not saving [bad]');
  assert.match(await banner(), /could not be read/);
  await page.ev(`${el.cell(2, 1)}.querySelector('.add').click()`);
  await page.wait();
  await page.ev(`document.querySelector('#editorForm').requestSubmit()`);
  await page.wait();
  assert.equal(await stored(), '{{{ not json');
  assert.equal(await page.ev(`localStorage.getItem('fitnessplan.v1.unreadable')`), '{{{ not json');
  await page.ev(`${el.byText('#saveBanner button', 'Start empty')}.click()`);
  await page.wait();
  assert.equal(await banner(), null);
  assert.equal(typeof (await stored()).rev, 'number', 'saving works again after the user chose');
});

test('two tabs follow each other', async () => {
  await page.fresh();
  await addRace();
  const other = await browser.page();
  assert.equal((await other.state()).races.length, 1);
  await addRace();
  await other.wait(300);
  assert.equal(await other.ev(`(() => { document.querySelector('#racesBtn').click(); const n = document.querySelectorAll('.race-row').length; document.querySelector('#racesClose').click(); return n; })()`), 2, 'second tab shows the change');
  await addRace(other);
  await page.wait(300);
  assert.equal(await page.ev(`(() => { document.querySelector('#racesBtn').click(); const n = document.querySelectorAll('.race-row').length; document.querySelector('#racesClose').click(); return n; })()`), 3, 'first tab shows the change back');
  assert.deepEqual(await stored(), { rev: 3, races: 3, templates: 6 });
  assert.deepEqual(other.errors, []);
  await browser.closePage(other);
});

test('linked file: written after each change, bursts collapse into one write', async () => {
  await page.fresh();
  await page.ev(FAKE_FILE);
  await addRace();
  assert.match(await chip(), /^Saving to training-plan\.json… \[good\]$/);
  await page.wait(700);
  assert.match(await chip(), /^Saved to training-plan\.json · \d\d:\d\d \[good\]$/);
  assert.equal(await page.ev(`__file.content === JSON.stringify(JSON.parse(localStorage.getItem('fitnessplan.v1')), null, 2)`), true, 'file equals the stored plan, pretty-printed');
  assert.equal(await page.ev(`__file.writes`), 1);
  for (let i = 0; i < 5; i++) await page.ev(`document.querySelector('#racesBtn').click(); document.querySelector('#raceAdd').click(); document.querySelector('#racesClose').click()`);
  await page.wait(900);
  assert.equal(await page.ev(`__file.writes`), 2, 'five quick changes, one write');
  assert.equal(await fileRaces(), 6);
});

test('linked file: a newer version on disk is loaded, the old plan goes to History', async () => {
  await page.fresh();
  await page.ev(FAKE_FILE);
  await addRace();
  await page.wait(700);
  await page.ev(`(() => { const s = JSON.parse(__file.content); s.races = []; s.rev += 5; s.savedAt = new Date(Date.now() + 60000).toISOString(); __file.content = JSON.stringify(s); __file.modified += 10; window.dispatchEvent(new Event('focus')); })()`);
  await page.wait(400);
  assert.equal((await stored()).races, 0);
  assert.equal((await snapshots())[0], 'Browser copy before loading the newer file');
});

test('linked file: write errors are shown, retried, and the browser copy stays current', async () => {
  await page.fresh();
  await page.ev(FAKE_FILE);
  await page.ev(`__file.failWrites = true`);
  await addRace();
  await page.wait(700);
  assert.equal(await chip(), 'File problem [bad]');
  assert.match(await banner(), /Could not write the linked file\. disk gone/);
  assert.equal((await stored()).races, 1);
  await page.ev(`__file.failWrites = false`);
  await page.ev(`${el.byText('#saveBanner button', 'Try again')}.click()`);
  await page.wait(400);
  assert.equal(await banner(), null);
  assert.equal(await fileRaces(), 1);
});

test('linked file: content that is not a plan is left alone', async () => {
  await page.fresh();
  await page.ev(FAKE_FILE);
  await addRace();
  await page.wait(700);
  await page.ev(`__file.content = 'garbage'; __file.modified += 10; window.dispatchEvent(new Event('focus'))`);
  await page.wait(300);
  assert.match(await banner(), /does not contain a training plan/);
  await addRace();
  await page.wait(700);
  assert.equal(await page.ev(`__file.content`), 'garbage');
  await page.ev(`${el.byText('#saveBanner button', 'Overwrite it with the current plan')}.click()`);
  await page.wait(700);
  assert.equal(await fileRaces(), 2, 'overwritten only after the user said so');
});

test('history: daily copy, copy before a delete, restore brings it back', async () => {
  await page.fresh();
  await page.wait(300);
  assert.deepEqual(await snapshots(), ['Start of day']);
  await page.click('#templates');
  await page.ev(`document.querySelector('.tpl-row button.danger').click()`);
  await page.wait(200);
  await page.click('#mgrClose');
  assert.equal((await stored()).templates, 5);
  assert.equal((await snapshots())[0], 'Before deleting template “Base Running”');
  await page.click('#storageChip');
  await page.wait(300);
  assert.match((await page.texts('.snap-list li'))[0], /^\d{4}\/\d\d\/\d\d \d\d:\d\dBefore deleting template “Base Running” · 6 templates/);
  await page.ev(`[...document.querySelectorAll('.snap-list li')].find((l) => l.textContent.includes('deleting template')).querySelector('button').click()`);
  await page.wait(300);
  assert.equal((await stored()).templates, 6);
  assert.equal((await snapshots())[0], 'Plan before restoring an older copy');
});

test('no page errors', () => { assert.deepEqual(page.errors, []); });
