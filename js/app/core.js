// Shared state and helpers: plan data access, undo history, saving, formatting, top-level render.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

const loaded = Store.load();
let state = loaded.state;
let locked = !!loaded.problem; // stored data is unreadable: nothing gets saved until the user decides
let saveError = null; // why the last save to browser storage failed
let fileProblem = null; // why the linked file cannot be used as it is
let cursor = Store.mondayOf(new Date()); // Monday of the week shown
let view = 'week'; // 'week' | 'month'
let monthCursor = null; // first day of the month shown in month view
let editingTpl = null; // id of the template being edited; null when a dated week is shown
let quiet = false; // true while re-rendering after an edit made inside a dialog list (keeps its rows alive)

// Undo / redo: serialized snapshots of the whole state, this session only.
const HISTORY_MAX = 50;
// History compares plans, not save counters.
const snap = () => JSON.stringify({ ...state, rev: 0, savedAt: null });
const undoLog = { undo: [], redo: [], last: snap(), tag: null, at: 0 };

const $ = (sel) => document.querySelector(sel);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

// ---------- state access ----------
const tplById = (id) => state.templates.find((t) => t.id === id);
const defaultTpl = () => tplById(state.defaultTemplateId) || state.templates[0];
// ---------- training plans ----------
// A plan is a named run of weeks from a start Monday; each week carries its template and type.
// Inside a plan those settings live in the plan, so they travel when the plan is moved.
const parseDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const planKeys = (start, n) => Array.from({ length: n }, (_, i) => Store.weekKey(Store.addDays(start, 7 * i)));
let planCache = null; // weekKey -> { plan, index }; rebuilt on every render
function planMap() {
  if (!planCache) {
    planCache = {};
    for (const plan of state.plans) planKeys(parseDate(plan.start), plan.weeks.length).forEach((key, index) => { planCache[key] = { plan, index }; });
  }
  return planCache;
}
const planAt = (key) => planMap()[key] || null;

const weekMeta = (key) => {
  const p = planAt(key);
  return p ? p.plan.weeks[p.index] : state.weekMeta[key] || {};
};
// A week has no template unless one was picked for it (by hand or by a plan): then it is empty.
const NO_TYPE = { id: 'none', label: 'Unplanned', color: 'var(--week-none)' };
const NO_SESSIONS = Object.freeze([]);
const typeById = (id) => WEEK_TYPE_BY_ID[id] || NO_TYPE;
const weekTpl = (key) => tplById(weekMeta(key).templateId) || null;
const currentTpl = () => (editingTpl ? tplById(editingTpl) : weekTpl(Store.weekKey(cursor)));
const weekType = (key) => { const tpl = weekTpl(key); return typeById(weekMeta(key).type || (tpl && tpl.type)); };
const currentType = () => (editingTpl ? typeById(tplById(editingTpl).type) : weekType(Store.weekKey(cursor)));

// Week data comes in two layers. Inside a plan it belongs to the plan's week entry and travels
// with the plan. Otherwise it is kept by date; a plan laid over such a week only hides it, and it
// shows again when the plan moves away or is deleted.
const DATED = { activities: 'weeks', status: 'status', dismissed: 'dismissed' };
const slot = (key, name) => { const p = planAt(key); return p ? [p.plan.weeks[p.index], name] : [state[DATED[name]], key]; };
const read = (key, name) => { const [obj, k] = slot(key, name); return obj[k]; };
function write(key, name, value) {
  const [obj, k] = slot(key, name);
  if (value == null) delete obj[k];
  else obj[k] = value;
}

// Monday of an ISO week key such as "2026-W47".
function mondayOfKey(key) {
  const [year, week] = key.split('-W').map(Number);
  return Store.addDays(Store.mondayOf(new Date(year, 0, 4)), (week - 1) * 7);
}

// How many weeks directly before this one were set to the same template (0 when the week itself
// only follows the template without having been picked, or when progression is off).
function progressionStep(key, tpl) {
  if (!tpl.progression.enabled || weekMeta(key).templateId !== tpl.id) return 0;
  let step = 0;
  for (let m = Store.addDays(mondayOfKey(key), -7); step < 52 && weekMeta(Store.weekKey(m)).templateId === tpl.id; m = Store.addDays(m, -7)) step++;
  return step;
}
const progressionFactor = (tpl, step) => Math.pow(1 + tpl.progression.pct / 100, step);

// Distance step per sport group when sessions grow with the progression; time goes in 5-minute steps.
const SCALE_ROUND = { run: 0.5, swim: 100, bike: 1 };

// Sessions of a week: its own edited list, else the template's, grown by the progression when the
// template asks for that.
function weekList(key) {
  const own = read(key, 'activities');
  if (own) return own;
  const tpl = weekTpl(key);
  if (!tpl) return NO_SESSIONS;
  const step = tpl.progression.scaleSessions ? progressionStep(key, tpl) : 0;
  if (!step) return tpl.activities;
  const factor = progressionFactor(tpl, step);
  return tpl.activities.map((a) => {
    const round = SCALE_ROUND[SPORT_BY_ID[a.sport].group];
    if (!round) return a;
    const grown = { ...a };
    if (a.distance) grown.distance = Math.max(round, Math.round((a.distance * factor) / round) * round);
    if (a.durationMin) grown.durationMin = Math.max(5, Math.round((a.durationMin * factor) / 5) * 5);
    return grown;
  });
}

// Minutes a session adds to weekly time totals: none for sports the user left out.
const timeOf = (a) => (state.settings.noTimeSports.includes(a.sport) ? 0 : a.durationMin || 0);
const monthMode = () => view === 'month' && !editingTpl;
// A week belongs to the month its Thursday falls in.
const monthOf = (monday) => { const mid = Store.addDays(monday, 3); return new Date(mid.getFullYear(), mid.getMonth(), 1); };

function setWeekTemplate(key, tplId) {
  const tpl = tplById(tplId) || null;
  if (read(key, 'activities') && !confirm(tpl ? `Discard the changes made to this week and use template "${tpl.name}"?` : 'Discard the sessions of this week and leave it empty?')) return render();
  write(key, 'activities', null);
  write(key, 'dismissed', null);
  write(key, 'status', null);
  // The week takes the theme of its new template.
  setMeta(key, { templateId: tpl ? tpl.id : null, type: null });
  commit();
}

// Picking a type for a week without a template also gives it the matching template.
function setWeekType(key, typeId) {
  const tpl = weekTpl(key);
  const match = !tpl && typeId ? templateForType(typeId) : null;
  if (match) setMeta(key, { templateId: match.id, type: null });
  else setMeta(key, { type: !typeId || (tpl && typeId === tpl.type) ? null : typeId });
  commit();
}

// Goals for the week starting at `monday`: template goals, scaled when the template's progression is
// on, then anything set for this week only on top.
function weekGoals(monday) {
  const key = Store.weekKey(monday);
  const tpl = weekTpl(key);
  const own = weekMeta(key).goals || {};
  const goals = {};
  let step = 0;
  let factor = 1;
  if (tpl) {
    step = progressionStep(key, tpl);
    factor = progressionFactor(tpl, step);
    for (const g of GOALS) if (tpl.goals[g.id]) goals[g.id] = step && !g.count ? Math.round((tpl.goals[g.id] * factor) / g.round) * g.round : tpl.goals[g.id];
  }
  const fromTemplate = { ...goals };
  Object.assign(goals, own);
  return { tpl, goals, own, fromTemplate, step, factor, explicit: !!tpl && weekMeta(key).templateId === tpl.id };
}

// ---------- session status (done / partial / skipped), per dated week ----------
const STATUS_MARK = { done: '✓', partial: '◐', skipped: '✕' };
const STATUS_LABEL = { done: 'Done', partial: 'Partly done', skipped: 'Skipped' };
const STATUS_CYCLE = [undefined, ...STATUSES];
const nextStatus = (s) => STATUS_CYCLE[(STATUS_CYCLE.indexOf(s) + 1) % STATUS_CYCLE.length];
const weekStatus = (key) => read(key, 'status') || {};

function setStatus(key, id, value) {
  const week = { ...weekStatus(key) };
  if (value) week[id] = value;
  else delete week[id];
  write(key, 'status', Object.keys(week).length ? week : null);
}

// ---------- races ----------
const pad2 = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const raceDate = (r) => parseDate(r.date);
const dayDiff = (a, b) => Math.round((a - b) / 864e5);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const racesOn = (date) => state.races.filter((r) => r.date === isoDate(date));
const raceCat = (r) => RACE_CATEGORY_BY_ID[r.category] || RACE_CATEGORY_BY_ID.other;
// Priority at a glance: A three flags, B two, C one (C also drawn lighter).
const raceFlags = (r) => h('span', { class: 'flags prio-' + r.priority, 'aria-label': `${r.priority} race` }, RACE_FLAGS[r.priority] || '⚑');
const raceLabel = (r) => [raceFlags(r), ' ' + r.name];
const raceTitle = (r) => `${raceCat(r).label} · ${r.priority} race` + (r.notes ? ` — ${r.notes}` : '');

// ---------- suggestions ----------
// A week counts as planned once a template was picked for it or it was edited.
const weekPlanned = (key) => !!(read(key, 'activities') || weekMeta(key).templateId);

function ruleContext(monday) {
  const key = Store.weekKey(monday);
  const list = weekList(key);
  const type = weekType(key);
  return {
    acts: counted(list),
    sportById: SPORT_BY_ID,
    type: type.id,
    typeLabel: type.label,
    goals: weekGoals(monday).goals,
    stats: weekStats(list),
    planned: weekPlanned(key),
    previous: [1, 2, 3, 4].map((i) => {
      const k = Store.weekKey(Store.addDays(monday, -7 * i));
      return { type: weekType(k).id, stats: weekStats(weekList(k)), planned: weekPlanned(k) };
    }),
    races: state.races
      .map((r) => ({ id: r.id, name: r.name, priority: r.priority, offset: dayDiff(raceDate(r), monday) }))
      .filter((r) => r.offset >= -7 && r.offset <= 8),
  };
}

function templateContext() {
  const tpl = tplById(editingTpl);
  return { acts: counted(tpl.activities), sportById: SPORT_BY_ID, type: tpl.type, typeLabel: WEEK_TYPE_BY_ID[tpl.type].label, goals: tpl.goals, stats: weekStats(tpl.activities), planned: false, previous: [], races: [] };
}

// Suggestions minus the ones dismissed for this week and the muted kinds.
function warningsFor(key, ctx) {
  const muted = state.settings.mutedRules;
  const dismissed = read(key, 'dismissed') || [];
  const live = Rules.check(ctx).filter((w) => !muted.includes(w.rule));
  const shown = live.filter((w) => !dismissed.includes(w.key));
  return { shown, dismissed: live.length - shown.length };
}

const viewKey = () => (editingTpl ? 'tpl:' + editingTpl : Store.weekKey(cursor));
const isCustomWeek = () => !editingTpl && !!read(viewKey(), 'activities');

function viewList() {
  if (editingTpl) return tplById(editingTpl).activities;
  return weekList(viewKey());
}

// What a plan is covering up in this week (set by hand before the plan was laid over it), or null.
function hiddenUnder(key) {
  if (!planAt(key)) return null;
  const meta = state.weekMeta[key] || {};
  const tpl = tplById(meta.templateId);
  if (tpl) return `${typeById(meta.type || tpl.type).label} week (${tpl.name})`;
  if (state.weeks[key]) return 'own sessions';
  if (meta.type) return `${typeById(meta.type).label} week`;
  return null;
}

// List to mutate. A dated week becomes its own copy of its template on first change.
function editList() {
  return editingTpl ? tplById(editingTpl).activities : editListFor(viewKey());
}

function editListFor(key) {
  if (!read(key, 'activities')) write(key, 'activities', Store.clone(weekList(key)));
  return read(key, 'activities');
}

// Move a session to another day, in the same or another week (month view). Returns false when
// nothing changes. Across weeks the session gets a new id: weeks cloned from one template share ids.
function moveSessionTo(fromKey, id, toKey, day) {
  const current = weekList(fromKey).find((a) => a.id === id);
  if (!current || (fromKey === toKey && current.day === day)) return false;
  const from = editListFor(fromKey);
  const act = from.find((a) => a.id === id);
  if (fromKey === toKey) {
    placeInCell(from, act, day, act.segment);
    return true;
  }
  const mark = weekStatus(fromKey)[id];
  from.splice(from.indexOf(act), 1);
  setStatus(fromKey, id, null);
  act.id = Store.uid();
  const to = editListFor(toKey);
  to.push(act);
  placeInCell(to, act, day, act.segment);
  if (mark) setStatus(toKey, act.id, mark);
  return true;
}

function setMeta(key, patch) {
  const p = planAt(key);
  if (p) {
    const entry = Object.assign(p.plan.weeks[p.index], patch);
    for (const k of Object.keys(entry)) if (entry[k] == null) delete entry[k];
    return;
  }
  const meta = { ...weekMeta(key), ...patch };
  for (const k of Object.keys(meta)) if (meta[k] == null) delete meta[k];
  if (Object.keys(meta).length) state.weekMeta[key] = meta;
  else delete state.weekMeta[key];
}

// Remember the state as it was before the change just made.
// Changes with the same `tag` shortly after each other (typing a name) merge into one undo step.
function record(tag) {
  const now = snap();
  if (now === undoLog.last) return;
  const merge = tag && tag === undoLog.tag && Date.now() - undoLog.at < 1500;
  if (!merge) {
    undoLog.undo.push(undoLog.last);
    if (undoLog.undo.length > HISTORY_MAX) undoLog.undo.shift();
  }
  undoLog.redo.length = 0;
  undoLog.last = now;
  undoLog.tag = tag || null;
  undoLog.at = Date.now();
}

function commit(tag) {
  record(tag);
  persist();
  render();
}

// ---------- saving ----------
// Browser storage at once, linked file shortly after (Persist), each save numbered and dated.
function persist() {
  if (locked) return renderStorage();
  // Another tab saved meanwhile and its notice has not reached us yet: keep its copy in History.
  const stored = Store.peek();
  if (stored.raw && stored.rev > (state.rev | 0)) {
    Persist.snapshot(stored.raw, 'Copy from another tab').catch(() => {});
    state.rev = stored.rev;
  }
  state.rev = (state.rev | 0) + 1;
  state.savedAt = new Date().toISOString();
  saveError = Store.save(state);
  Persist.queueWrite(JSON.stringify(state, null, 2));
  renderStorage();
}

// Keep a copy in History before something hard to take back.
const safety = (reason) => { Persist.snapshot(JSON.stringify(state), reason).catch(() => {}); };

// Replace the plan on screen with one read from file, another tab or History.
// `keep` = true: take it as it is (it is already stored where it came from). Otherwise save it as a new change.
function adopt(next, reason, keep) {
  if (!locked) safety(reason);
  const rev = state.rev | 0;
  state = Store.upgrade(next);
  // Saved as a new change: it continues this browser's save numbering, however old the copy is.
  if (!keep) state.rev = Math.max(rev, state.rev | 0);
  locked = false;
  planCache = null;
  editingTpl = null;
  undoLog.undo.length = undoLog.redo.length = 0;
  undoLog.last = snap();
  if (keep) {
    saveError = Store.save(state);
    render();
    renderStorage();
  } else {
    persist();
    render();
  }
}

const parsePlan = (text) => { try { return Store.normalize(JSON.parse(text)); } catch (e) { return null; } };
const newer = (a, b) => (a.savedAt || '') > (b.savedAt || '') || ((a.savedAt || '') === (b.savedAt || '') && (a.rev | 0) > (b.rev | 0));

// Bring page and linked file in line. 'startup': read the file. 'focus': only if it changed on disk.
async function syncWithFile(mode) {
  if (Persist.status().fileState !== 'linked') return;
  let text;
  try {
    text = mode === 'focus' ? await Persist.changedOutside() : await Persist.read();
  } catch (e) {
    fileProblem = 'The linked file cannot be read: ' + (e.message || e.name || e);
    return renderStorage();
  }
  if (text == null) return;
  const fromFile = parsePlan(text);
  if (!fromFile) {
    // Do not write over something we cannot read.
    fileProblem = 'The linked file does not contain a training plan.';
    Persist.setPaused(true);
    return renderStorage();
  }
  fileProblem = null;
  if (locked || newer(fromFile, state)) return adopt(fromFile, 'Browser copy before loading the newer file', true);
  if (!newer(state, fromFile)) return renderStorage(); // same save
  if (mode === 'focus') {
    const when = fromFile.savedAt ? new Date(fromFile.savedAt).toLocaleString('sv-SE').replace(/-/g, '/') : 'unknown time';
    if (confirm(`The linked file changed on disk and now holds an older plan (saved ${when}).\n\nOK: load that older plan (the current one is kept in History).\nCancel: keep the current plan and write it to the file.`)) {
      return adopt(fromFile, 'Plan before loading an older file version', true);
    }
  }
  Persist.snapshot(text, 'File copy before it was updated').catch(() => {});
  Persist.queueWrite(JSON.stringify(state, null, 2));
  renderStorage();
}
// ---------- formatting ----------
function fmtDur(min) {
  if (!min) return '';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`;
}
const fmtNum = (n) => String(Math.round(n * 10) / 10);

function metaLine(a) {
  const sport = SPORT_BY_ID[a.sport];
  const parts = [];
  if (a.time) parts.push(a.time);
  if (a.distance) parts.push(`${fmtNum(a.distance)} ${sport.distUnit || 'km'}`);
  if (a.durationMin) parts.push(fmtDur(a.durationMin));
  if (a.elevationM) parts.push(`↑${a.elevationM} m`);
  return parts.join(' · ');
}

const dayMonth = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// ---------- render ----------
function render() {
  planCache = null;
  const month = monthMode();
  if ($('#plans').open && !quiet) renderPlans();
  $('#undo').disabled = !undoLog.undo.length;
  $('#redo').disabled = !undoLog.redo.length;
  renderNextRace();
  if ($('#settings').open) renderSettings();
  if ($('#races').open && !quiet) renderRaces();
  $('#month').hidden = !month;
  $('.palette').hidden = $('.layout').hidden = month;
  $('#viewWeek').classList.toggle('active', !month);
  $('#viewMonth').classList.toggle('active', month);
  $('#viewWeek').disabled = $('#viewMonth').disabled = !!editingTpl;
  if (month) {
    renderMonthHeader();
    renderMonth();
    if ($('#manager').open && !quiet) renderManager();
    return;
  }
  const list = viewList();
  const warn = warningsFor(viewKey(), editingTpl ? templateContext() : ruleContext(cursor));

  applyCollapse();
  renderHeader();
  renderGrid(list, warn.shown);
  renderSummary(list);
  renderGoals(list);
  renderWarnings(warn.shown, warn.dismissed);
  if ($('#manager').open && !quiet) renderManager();
}

function renderHeader() {
  const { week } = Store.isoWeek(cursor);
  const sunday = Store.addDays(cursor, 6);
  const tpl = currentTpl();
  const type = currentType();
  document.body.style.setProperty('--week', type.color);

  const tplName = tpl ? tpl.name : '';
  $('#weekLabel').textContent = editingTpl ? `Template: ${tplName}` : `Week ${week} · ${dayMonth(cursor)} – ${dayMonth(sunday)} ${sunday.getFullYear()}`;
  const inPlan = editingTpl ? null : planAt(Store.weekKey(cursor));
  $('#weekStatus').textContent = editingTpl ? `${type.label} week` : (tpl ? `${type.label} week · ${isCustomWeek() ? 'customised from' : 'follows'} ${tplName}` : `${type.label} week · ${isCustomWeek() ? 'own sessions' : 'empty'}`) + (inPlan ? ` · ${inPlan.plan.name} ${inPlan.index + 1}/${inPlan.plan.weeks.length}` : '');
  $('#weekStatus').title = $('#weekStatus').textContent;
  const hidden = editingTpl ? null : hiddenUnder(Store.weekKey(cursor));
  $('#hiddenNote').hidden = !hidden;
  $('#hiddenNote').textContent = hidden ? `Under this plan, kept: ${hidden}` : '';
  $('#copyWeek').disabled = false;
  $('#pasteWeek').disabled = !weekClipboard;
  $('#pasteWeek').title = weekClipboard ? `Paste sessions copied from ${weekClipboard.label}` : 'Copy a week first';
  for (const id of ['prev', 'next', 'today']) $('#' + id).disabled = !!editingTpl;

  $('#weekPick').hidden = !!editingTpl;
  fillSelect($('#weekTpl'), [['', '— none —'], ...state.templates.map((t) => [t.id, t.name])]);
  $('#weekTpl').value = tpl ? tpl.id : '';
  $('#weekType').value = type.id === 'none' ? '' : type.id;
  $('#resetWeek').textContent = tpl ? 'Reset to template' : 'Clear week';

  $('#resetWeek').hidden = !isCustomWeek();
  $('#banner').hidden = !editingTpl;
  if (editingTpl) {
    if (document.activeElement !== $('#tplName')) $('#tplName').value = tpl.name;
    $('#tplType').value = tpl.type;
  }
  $('#incOpt').checked = state.settings.includeOptional;
}
// Weekly totals. `weight(activity)` (0..1) scales each session, used for the completed share.
function weekStats(list, weight) {
  const acts = counted(list);
  const w = weight || (() => 1);
  const sum = (arr, f) => arr.reduce((t, a) => t + (f(a) || 0) * w(a), 0);
  const inGroup = (g) => acts.filter((a) => SPORT_BY_ID[a.sport].group === g);
  return {
    minutes: sum(acts, timeOf),
    sessions: acts.length,
    hard: acts.filter((a) => a.intensity === 'hard').length,
    runKm: sum(inGroup('run'), (a) => a.distance),
    swimM: sum(inGroup('swim'), (a) => a.distance),
    bikeKm: sum(inGroup('bike'), (a) => a.distance),
    elev: sum(acts, (a) => a.elevationM),
    hours: sum(acts, timeOf) / 60,
    elevM: sum(acts, (a) => a.elevationM),
    strengthSessions: sum(acts.filter((a) => a.sport === 'strength'), () => 1),
    qualitySessions: sum(acts.filter((a) => a.intensity === 'hard'), () => 1),
    restDays: 7 - new Set(acts.filter((a) => a.intensity !== 'easy').map((a) => a.day)).size,
  };
}
// ---------- files ----------
function dateStamp() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function download(filename, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readJson(file) {
  try {
    return JSON.parse(await file.text());
  } catch (err) {
    return null;
  }
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'template';
// ---------- date and time entry ----------
// Native date/time inputs follow the browser's language setting (MM/DD/YYYY, AM/PM, ...).
// These fields always read and show YYYY/MM/DD and 24-hour HH:MM.
const fmtDate = (iso) => iso.replace(/-/g, '/');

function parseUserDate(text) {
  const m = /^\s*(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})\s*$/.exec(text);
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3]);
  return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? isoDate(d) : null;
}

function parseTime(text) {
  const m = /^\s*(\d{1,2})[:.h]?(\d{2})?\s*$/.exec(text || '');
  if (!m || +m[1] > 23 || +(m[2] || 0) > 59) return null;
  return `${pad2(+m[1])}:${m[2] || '00'}`;
}

// Text field in YYYY/MM/DD with a button that opens the browser's calendar.
function dateField({ value, onchange, disabled, label, title }) {
  const text = h('input', { type: 'text', class: 'date-text', value: fmtDate(value), placeholder: 'YYYY/MM/DD', inputmode: 'numeric', maxlength: 10, 'aria-label': label, title: title || 'YYYY/MM/DD', disabled });
  const native = h('input', { type: 'date', class: 'date-native', value, tabindex: -1, 'aria-hidden': 'true', disabled });
  text.addEventListener('change', () => {
    const iso = parseUserDate(text.value);
    text.setCustomValidity(iso ? '' : 'Use YYYY/MM/DD, for example 2027/02/28');
    if (!iso) return text.reportValidity();
    text.value = fmtDate(iso);
    onchange(iso);
  });
  native.addEventListener('change', () => {
    if (!native.value) return;
    text.value = fmtDate(native.value);
    text.setCustomValidity('');
    onchange(native.value);
  });
  const pick = h('button', { type: 'button', class: 'date-pick', title: 'Pick from calendar', 'aria-label': 'Pick from calendar', disabled,
    onclick: () => { try { native.showPicker(); } catch (e) { native.focus(); } } }, '▾');
  return h('span', { class: 'date-field' }, text, pick, native);
}
