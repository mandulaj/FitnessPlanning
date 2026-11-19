// Template manager and races dialog.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

// ---------- template manager ----------
const mgr = $('#manager');

function uniqueName(name) {
  const taken = new Set(state.templates.map((t) => t.name));
  if (!taken.has(name)) return name;
  let i = 2;
  while (taken.has(`${name} ${i}`)) i++;
  return `${name} ${i}`;
}

function addTemplate(name, type, activities, source) {
  const tpl = {
    id: Store.uid(), name: uniqueName(name), type,
    goals: { ...(source && source.goals) },
    progression: { ...DEFAULT_PROGRESSION, ...(source && source.progression) },
    activities: Store.clone(activities),
  };
  state.templates.push(tpl);
  return tpl;
}

function weeksUsing(id) {
  return [...Object.values(state.weekMeta), ...state.plans.flatMap((p) => p.weeks)].filter((m) => m.templateId === id).length;
}

function deleteTemplate(tpl) {
  const used = weeksUsing(tpl.id);
  const note = used ? ` ${used} week(s) using it go back to the default template (weeks you already customised keep their sessions).` : '';
  if (!confirm(`Delete template "${tpl.name}"?${note}`)) return;
  safety(`Before deleting template “${tpl.name}”`);
  state.templates = state.templates.filter((t) => t !== tpl);
  if (state.defaultTemplateId === tpl.id) state.defaultTemplateId = state.templates[0].id;
  for (const key of Object.keys(state.weekMeta)) if (state.weekMeta[key].templateId === tpl.id) delete state.weekMeta[key].templateId;
  for (const plan of state.plans) for (const week of plan.weeks) if (week.templateId === tpl.id) delete week.templateId;
  delete state.dismissed['tpl:' + tpl.id];
  if (editingTpl === tpl.id) editingTpl = null;
  commit();
}

function renderManager() {
  $('#tplList').replaceChildren(
    ...state.templates.map((tpl) => {
      const type = WEEK_TYPE_BY_ID[tpl.type];
      const typeSel = h('select', { 'aria-label': 'Week type', onchange: (e) => { tpl.type = e.target.value; commit(); } },
        WEEK_TYPES.map((t) => h('option', { value: t.id }, t.label)));
      typeSel.value = tpl.type;
      const sessions = tpl.activities.filter((a) => a.sport !== 'rest').length;
      return h('li', { class: 'tpl-row', style: `--week:${type.color}` },
        h('input', { type: 'text', value: tpl.name, 'aria-label': 'Template name', maxlength: 60,
          onchange: (e) => { tpl.name = e.target.value.trim() || 'Template'; quietCommit(); } }),
        typeSel,
        h('span', { class: 'tpl-count' }, `${sessions} sessions`),
        h('span', { class: 'tpl-actions' },
          h('button', { type: 'button', onclick: () => { editingTpl = tpl.id; mgr.close(); render(); } }, 'Edit'),
          h('button', { type: 'button', onclick: () => { addTemplate(tpl.name + ' copy', tpl.type, tpl.activities, tpl); commit(); } }, 'Duplicate'),
          h('button', { type: 'button', onclick: () => download(`template-${slug(tpl.name)}.json`, Store.templatesFile([tpl])) }, 'Export'),
          h('button', { type: 'button', class: 'danger', disabled: state.templates.length < 2, onclick: () => deleteTemplate(tpl) }, 'Delete')));
    })
  );
}

function openManager() {
  renderManager();
  if (!mgr.open) mgr.showModal();
}

function initManager() {
  $('#tplNew').addEventListener('click', () => {
    const tpl = addTemplate('New template', 'base', []);
    editingTpl = tpl.id;
    mgr.close();
    commit();
  });
  $('#tplExportAll').addEventListener('click', () => download(`templates-${dateStamp()}.json`, Store.templatesFile(state.templates)));
  $('#tplImport').addEventListener('click', () => $('#tplImportFile').click());
  $('#tplImportFile').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    let added = 0;
    for (const file of files) {
      const list = Store.parseTemplates(await readJson(file));
      if (!list) { alert(`${file.name} does not contain templates.`); continue; }
      for (const t of list) { addTemplate(t.name, t.type, t.activities, t); added++; }
    }
    if (added) commit();
  });
  $('#tplStarters').addEventListener('click', () => {
    if (Store.addStarters(state)) commit();
    else alert('All starter templates are already there. Rename or delete one to get a fresh copy.');
  });
  $('#mgrClose').addEventListener('click', () => mgr.close());
}
// ---------- races ----------
function renderNextRace() {
  const chip = $('#nextRace');
  const today = startOfDay(new Date());
  const upcoming = state.races.map((r) => ({ r, date: raceDate(r) })).filter((x) => x.date >= today).sort((a, b) => a.date - b.date);
  // The main goal matters most: next A race if there is one, otherwise whatever comes next.
  const next = upcoming.find((x) => x.r.priority === 'A') || upcoming[0];
  chip.hidden = !next || !!editingTpl;
  if (!next) return;
  const days = dayDiff(next.date, today);
  chip.style.setProperty('--c', raceCat(next.r).color);
  const sooner = upcoming.filter((x) => x.date < next.date);
  chip.title = `${raceCat(next.r).label} race — go to race week` + (sooner.length ? `\nBefore it: ${sooner.map((x) => `${x.r.name} (${x.r.priority}, ${fmtDate(x.r.date)})`).join(', ')}` : '');
  chip.replaceChildren(raceFlags(next.r), ` ${next.r.name} · ${next.r.priority} · ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`);
  chip.onclick = () => openWeek(Store.mondayOf(next.date));
}

const RACE_SORT_KEY = 'fitnessplan.raceSort';
let raceSort = { by: 'date', desc: false };
try { const saved = JSON.parse(localStorage.getItem(RACE_SORT_KEY)); if (saved && (saved.by === 'date' || saved.by === 'name')) raceSort = { by: saved.by, desc: !!saved.desc }; } catch (e) { /* preference only */ }

function renderRaces() {
  const byDate = (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.date.localeCompare(b.date);
  const sorted = [...state.races].sort(raceSort.by === 'name' ? byName : byDate);
  if (raceSort.desc) sorted.reverse();
  const sortBtn = (by, label) => h('button', {
    type: 'button',
    class: raceSort.by === by ? 'active' : '',
    'aria-pressed': raceSort.by === by,
    title: raceSort.by === by ? 'Click to reverse the order' : `Sort by ${label.toLowerCase()}`,
    onclick: () => {
      raceSort = raceSort.by === by ? { by, desc: !raceSort.desc } : { by, desc: false };
      try { localStorage.setItem(RACE_SORT_KEY, JSON.stringify(raceSort)); } catch (e) { /* preference only */ }
      renderRaces();
    },
  }, label + (raceSort.by === by ? (raceSort.desc ? ' ↓' : ' ↑') : ''));
  $('#raceSort').replaceChildren(h('span', {}, 'Sort by'), h('div', { class: 'tabs' }, sortBtn('date', 'Date'), sortBtn('name', 'Name')));
  $('#raceSort').hidden = state.races.length < 2;
  $('#raceList').replaceChildren(
    ...(sorted.length
      ? sorted.map((race) => {
          const prio = h('select', { 'aria-label': 'Priority', title: 'A = main goal, B = important, C = training race', onchange: (e) => { race.priority = e.target.value; commit(); } },
            RACE_PRIORITIES.map((p) => h('option', { value: p }, `${p} ${RACE_FLAGS[p]}`)));
          prio.value = race.priority;
          const cat = h('select', { 'aria-label': 'Category', onchange: (e) => { race.category = e.target.value; commit(); } },
            RACE_CATEGORIES.map((c) => h('option', { value: c.id }, c.label)));
          cat.value = raceCat(race).id;
          return h('li', { class: 'race-row', style: `--c:${raceCat(race).color}` },
            h('input', { type: 'text', value: race.name, maxlength: 60, 'aria-label': 'Race name', onchange: (e) => { race.name = e.target.value.trim() || 'Race'; quietCommit(); } }),
            dateField({ value: race.date, label: 'Date', onchange: (iso) => { race.date = iso; quietCommit(); } }),
            cat,
            prio,
            h('input', { type: 'text', class: 'notes', value: race.notes || '', placeholder: 'Notes', 'aria-label': 'Notes', onchange: (e) => { race.notes = e.target.value.trim() || undefined; quietCommit(); } }),
            h('button', { type: 'button', onclick: () => { $('#races').close(); openWeek(Store.mondayOf(raceDate(race))); } }, 'Go to week'),
            h('button', { type: 'button', class: 'danger', onclick: () => { state.races = state.races.filter((r) => r !== race); commit(); } }, 'Delete'));
        })
      : [h('li', { class: 'empty' }, 'No races yet.')])
  );
}

function initRaces() {
  $('#racesBtn').addEventListener('click', () => {
    renderRaces();
    $('#races').showModal();
  });
  $('#raceAdd').addEventListener('click', () => {
    // Default: Sunday of the week on screen.
    state.races.push({ id: Store.uid(), name: 'New race', date: isoDate(Store.addDays(cursor, 6)), priority: 'A', category: 'run' });
    commit();
  });
  $('#raceExport').addEventListener('click', () => {
    if (!state.races.length) return alert('No races to export.');
    download(`races-${dateStamp()}.json`, Store.racesFile([...state.races].sort((a, b) => a.date.localeCompare(b.date))));
  });
  $('#raceImport').addEventListener('click', () => $('#raceImportFile').click());
  $('#raceImportFile').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    let added = 0;
    let skipped = 0;
    for (const file of files) {
      const list = Store.parseRaces(await readJson(file));
      if (!list) { alert(`${file.name} does not contain races.`); continue; }
      for (const race of list) {
        // Same name on the same day is taken as already there.
        if (state.races.some((r) => r.name === race.name && r.date === race.date)) skipped++;
        else { state.races.push(race); added++; }
      }
    }
    if (added) commit();
    if (added || skipped) alert(`${added} race${added === 1 ? '' : 's'} added` + (skipped ? `, ${skipped} already there.` : '.'));
  });
  $('#racesClose').addEventListener('click', () => $('#races').close());
  // Edits inside the list are committed quietly: bring list order and views up to date on close.
  $('#races').addEventListener('close', () => render());
}
