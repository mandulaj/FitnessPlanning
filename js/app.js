// Rendering, drag and drop, editor dialog, summary and suggestions.

(function () {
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
  const history = { undo: [], redo: [], last: snap(), tag: null, at: 0 };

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

  const weekList = (key) => read(key, 'activities') || (weekTpl(key) ? weekTpl(key).activities : NO_SESSIONS);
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

  // Goals for the week starting at `monday`: template goals, scaled when the template's progression is on.
  // Progression step = number of directly preceding weeks explicitly set to the same template.
  function weekGoals(monday) {
    const key = Store.weekKey(monday);
    const tpl = weekTpl(key);
    if (!tpl) return { tpl: null, goals: {}, step: 0, factor: 1, explicit: false };
    const explicit = weekMeta(key).templateId === tpl.id;
    let step = 0;
    if (tpl.progression.enabled && explicit) {
      for (let m = Store.addDays(monday, -7); step < 52 && weekMeta(Store.weekKey(m)).templateId === tpl.id; m = Store.addDays(m, -7)) step++;
    }
    const factor = Math.pow(1 + tpl.progression.pct / 100, step);
    const goals = {};
    for (const g of GOALS) if (tpl.goals[g.id]) goals[g.id] = step && !g.count ? Math.round((tpl.goals[g.id] * factor) / g.round) * g.round : tpl.goals[g.id];
    return { tpl, goals, step, factor, explicit };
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
        .map((r) => ({ name: r.name, priority: r.priority, offset: dayDiff(raceDate(r), monday) }))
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

  // List to mutate. A dated week becomes its own copy of its template on first change.
  function editList() {
    if (editingTpl) return tplById(editingTpl).activities;
    const key = viewKey();
    if (!read(key, 'activities')) write(key, 'activities', Store.clone(weekList(key)));
    return read(key, 'activities');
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
    if (now === history.last) return;
    const merge = tag && tag === history.tag && Date.now() - history.at < 1500;
    if (!merge) {
      history.undo.push(history.last);
      if (history.undo.length > HISTORY_MAX) history.undo.shift();
    }
    history.redo.length = 0;
    history.last = now;
    history.tag = tag || null;
    history.at = Date.now();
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
    history.undo.length = history.redo.length = 0;
    history.last = snap();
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

  // ---------- storage status, banner and dialog ----------
  const clock = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

  function renderStorage() {
    const st = Persist.status();
    const chip = $('#storageChip');
    let text = 'Browser only';
    let level = 'plain';
    if (locked) { text = 'Not saving'; level = 'bad'; }
    else if (saveError) { text = 'Not saved'; level = 'bad'; }
    else if (fileProblem || st.lastError) { text = 'File problem'; level = 'bad'; }
    else if (st.fileState === 'needs-permission') { text = 'File not connected'; level = 'warn'; }
    else if (st.fileState === 'linked') { text = st.dirty ? `Saving to ${st.name}…` : `Saved to ${st.name}` + (st.lastWrite ? ` · ${clock(st.lastWrite)}` : ''); level = 'good'; }
    chip.textContent = text;
    chip.className = 'storage-chip ' + level;
    chip.title = st.fileState === 'linked' ? 'Every change is written to this file and kept in the browser' : 'Storage and history';

    // Banner: anything that means changes are not safely stored.
    const banner = $('#saveBanner');
    const parts = [];
    const button = (label, onclick) => h('button', { type: 'button', onclick }, label);
    const backup = () => button('Download backup now', () => download(`training-plan-${dateStamp()}.json`, state));
    if (locked) {
      parts.push(h('strong', {}, 'The plan stored in this browser could not be read. '), 'Nothing is saved until you choose: ',
        loaded.raw && button('Download the unreadable copy', () => downloadText(`training-plan-unreadable-${dateStamp()}.txt`, loaded.raw)),
        button('Open history', openStorage),
        button('Start empty', () => { if (confirm('Start with an empty plan? The unreadable copy stays downloadable from this browser until the next successful save.')) { locked = false; persist(); render(); } }));
    } else if (saveError) {
      parts.push(h('strong', {}, 'Changes are not being saved in the browser. '), saveError + ' ', backup(), button('Try again', () => { persist(); }));
    } else if (fileProblem) {
      parts.push(h('strong', {}, 'Linked file: '), fileProblem + ' It is left untouched. ',
        button('Overwrite it with the current plan', () => { if (confirm('Replace the content of the linked file with the plan on screen?')) { fileProblem = null; Persist.setPaused(false); Persist.queueWrite(JSON.stringify(state, null, 2)); renderStorage(); } }),
        button('Storage…', openStorage));
    } else if (st.lastError) {
      parts.push(h('strong', {}, 'Could not write the linked file. '), st.lastError + ' The browser copy is up to date. ', button('Try again', () => Persist.flush()), backup());
    } else if (st.fileState === 'needs-permission') {
      parts.push(h('strong', {}, `${st.name} is not connected. `), 'The browser needs your OK to use the file again; until then changes stay in the browser only. ',
        button('Reconnect', reconnectFile));
    }
    banner.hidden = !parts.length;
    banner.className = 'save-banner' + (parts.length && !(locked || saveError || fileProblem || st.lastError) ? ' soft' : '');
    banner.replaceChildren(...parts.filter(Boolean));
    if ($('#storage').open) renderStorageDialog();
  }

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = h('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function reconnectFile() {
    try {
      if (await Persist.reconnect()) await syncWithFile('startup');
    } catch (e) {
      alert('Could not reconnect: ' + (e.message || e));
    }
    renderStorage();
  }

  async function linkFile(kind) {
    try {
      await Persist.link(kind);
    } catch (e) {
      if (e && e.name === 'AbortError') return; // picker closed
      return alert('Could not use that file: ' + (e.message || e));
    }
    fileProblem = null;
    if (kind === 'new') {
      Persist.queueWrite(JSON.stringify(state, null, 2));
      Persist.flush();
    } else {
      // An existing file is loaded; what is on screen goes to History first.
      let text = null;
      try { text = await Persist.read(); } catch (e) { /* reported below */ }
      const fromFile = text == null ? null : parsePlan(text);
      if (fromFile) adopt(fromFile, 'Plan before loading from file', true);
      else { fileProblem = 'The linked file does not contain a training plan.'; Persist.setPaused(true); }
    }
    renderStorage();
  }

  function openStorage() {
    renderStorageDialog();
    if (!$('#storage').open) $('#storage').showModal();
  }

  async function renderStorageDialog() {
    const st = Persist.status();
    const button = (label, onclick, cls) => h('button', { type: 'button', class: cls || '', onclick }, label);
    const where = [];
    if (st.fileState === 'linked') {
      where.push(h('p', {}, h('strong', {}, st.name), st.paused ? ' — linked, but not written (see message at top of page).' : ' — every change is written to this file. The browser keeps a second copy.',
        st.lastWrite ? ` Last written ${clock(st.lastWrite)}.` : ''));
      where.push(h('div', { class: 'actions' }, button('Stop using this file', async () => { await Persist.unlink(); fileProblem = null; renderStorage(); })));
    } else if (st.fileState === 'needs-permission') {
      where.push(h('p', {}, h('strong', {}, st.name), ' — linked, waiting for your OK to use it again.'));
      where.push(h('div', { class: 'actions' }, button('Reconnect', reconnectFile, 'primary'), button('Stop using this file', async () => { await Persist.unlink(); renderStorage(); })));
    } else if (st.supported) {
      where.push(h('p', {}, 'The plan is kept in this browser only. Clearing site data, or using another browser or computer, loses it. Link a file to keep it on disk as well.'));
      where.push(h('div', { class: 'actions' },
        button('Save to a new file…', () => linkFile('new'), 'primary'),
        button('Load from an existing file…', () => linkFile('open'))));
      where.push(h('p', { class: 'goal-note' }, '“Save to a new file” writes the plan on screen into it. “Load from an existing file” replaces the plan on screen with the file’s (the current one goes to History). Put the file in a folder you back up, or in a git folder to keep versions.'));
    } else {
      where.push(h('p', {}, 'This browser cannot write files from a page (Chromium, Chrome, Edge or Brave can). The plan is kept in this browser only: use “Backup” regularly.'));
    }
    $('#storageWhere').replaceChildren(...where);

    let snapshots = [];
    try { snapshots = await Persist.listSnapshots(); } catch (e) { /* shown as empty */ }
    $('#storageHistory').replaceChildren(
      ...(snapshots.length
        ? snapshots.map((snapshot) => {
            const plan = parsePlan(snapshot.json);
            const at = new Date(snapshot.at);
            const info = plan
              ? `${plan.templates.length} templates · ${plan.plans.length} plans · ${plan.races.length} races · ${Object.keys(plan.weeks).length + plan.plans.reduce((n, p) => n + p.weeks.filter((w) => w.activities).length, 0)} edited weeks`
              : 'not readable as a plan';
            return h('li', {},
              h('span', { class: 'snap-when' }, `${fmtDate(isoDate(at))} ${clock(at)}`),
              h('span', { class: 'snap-why' }, snapshot.reason, h('small', {}, ` · ${info} · ${Math.max(1, Math.round(snapshot.json.length / 1024))} kB`)),
              plan && button('Restore', () => {
                if (!confirm(`Replace the plan on screen with the copy from ${fmtDate(isoDate(at))} ${clock(at)}? The current plan is kept in History.`)) return;
                adopt(plan, 'Plan before restoring an older copy', false);
              }),
              button('Download', () => downloadText(`training-plan-${fmtDate(isoDate(at)).replace(/\//g, '-')}-${clock(at).replace(':', '')}.json`, snapshot.json)));
          })
        : [h('li', { class: 'empty' }, 'No copies yet. One is kept each day the planner is opened, and before deletes, restores and imports.')])
    );
  }

  async function initStorage() {
    $('#storageChip').addEventListener('click', openStorage);
    $('#storageClose').addEventListener('click', () => $('#storage').close());
    Persist.onStatus(renderStorage);
    renderStorage();

    // Other tabs of the planner: follow whichever saved last.
    window.addEventListener('storage', (e) => {
      if (e.key !== Store.KEY || !e.newValue) return;
      const other = parsePlan(e.newValue);
      if (!other || (other.rev | 0) <= (state.rev | 0)) return;
      state = other;
      planCache = null;
      if (editingTpl && !tplById(editingTpl)) editingTpl = null;
      history.undo.length = history.redo.length = 0;
      history.last = snap();
      saveError = null;
      Persist.queueWrite(JSON.stringify(state, null, 2));
      render();
      renderStorage();
    });

    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* optional */ }
    try { if (!locked) await Persist.snapshotDaily(JSON.stringify(state)); } catch (e) { /* history is optional */ }
    await Persist.init();
    await syncWithFile('startup');
    window.addEventListener('focus', () => { syncWithFile('focus'); });
    renderStorage();
  }

  // Like commit, but leaves open dialog lists as they are: re-rendering them would swallow the
  // click that moved focus out of the edited field.
  function quietCommit(tag) {
    quiet = true;
    commit(tag);
    quiet = false;
  }

  function timeTravel(from, to) {
    if (!from.length) return;
    to.push(history.last);
    history.last = from.pop();
    history.tag = null;
    const rev = state.rev;
    state = JSON.parse(history.last);
    state.rev = rev;
    planCache = null;
    if (editingTpl && !tplById(editingTpl)) editingTpl = null;
    persist();
    render();
  }
  const undo = () => timeTravel(history.undo, history.redo);
  const redo = () => timeTravel(history.redo, history.undo);

  const byOrder = (a, b) => (a.order || 0) - (b.order || 0);
  const cellActs = (list, day, segment) => list.filter((a) => a.day === day && a.segment === segment).sort(byOrder);
  const counted = (list) => list.filter((a) => a.sport !== 'rest' && (state.settings.includeOptional || !a.optional));

  function placeInCell(list, act, day, segment, index) {
    const others = cellActs(list, day, segment).filter((a) => a !== act);
    others.splice(index == null ? others.length : index, 0, act);
    act.day = day;
    act.segment = segment;
    others.forEach((a, i) => (a.order = i));
  }

  function newActivity(sportId, day, segment) {
    const sport = SPORT_BY_ID[sportId];
    const act = { id: Store.uid(), sport: sportId, title: '', day, segment, order: 0, intensity: sport.intensity };
    if (sport.duration) act.durationMin = sport.duration;
    return act;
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
    $('#undo').disabled = !history.undo.length;
    $('#redo').disabled = !history.redo.length;
    renderNextRace();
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

  // ---------- month view ----------
  function monthWeeks() {
    const last = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0);
    const weeks = [];
    for (let monday = Store.mondayOf(monthCursor); monday <= last; monday = Store.addDays(monday, 7)) weeks.push(monday);
    return weeks;
  }

  function renderMonthHeader() {
    document.body.style.setProperty('--week', 'var(--load-rest)');
    $('#weekLabel').textContent = monthCursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    $('#weekStatus').textContent = `${monthWeeks().length} weeks`;
    for (const id of ['prev', 'next', 'today']) $('#' + id).disabled = false;
    $('#weekPick').hidden = $('#resetWeek').hidden = $('#banner').hidden = true;
    $('#incOpt').checked = state.settings.includeOptional;
  }

  // Weekly totals. `weight(activity)` (0..1) scales each session, used for the completed share.
  function weekStats(list, weight) {
    const acts = counted(list);
    const w = weight || (() => 1);
    const sum = (arr, f) => arr.reduce((t, a) => t + (f(a) || 0) * w(a), 0);
    const inGroup = (g) => acts.filter((a) => SPORT_BY_ID[a.sport].group === g);
    return {
      minutes: sum(acts, (a) => a.durationMin),
      sessions: acts.length,
      hard: acts.filter((a) => a.intensity === 'hard').length,
      runKm: sum(inGroup('run'), (a) => a.distance),
      swimM: sum(inGroup('swim'), (a) => a.distance),
      bikeKm: sum(inGroup('bike'), (a) => a.distance),
      elev: sum(acts, (a) => a.elevationM),
      hours: sum(acts, (a) => a.durationMin) / 60,
      elevM: sum(acts, (a) => a.elevationM),
      strengthSessions: sum(acts.filter((a) => a.sport === 'strength'), () => 1),
      qualitySessions: sum(acts.filter((a) => a.intensity === 'hard'), () => 1),
      restDays: 7 - new Set(acts.filter((a) => a.intensity !== 'easy').map((a) => a.day)).size,
    };
  }

  // Planned totals, shown as "planned / goal" where the week has a goal.
  function statLines(st, goals) {
    const line = (label, id, unit) => {
      const goal = goals[id];
      if (!st[id] && !goal) return null;
      return `${label} ${fmtNum(st[id])}${goal ? ' / ' + fmtNum(goal) : ''} ${unit}`;
    };
    return [line('Run', 'runKm', 'km'), line('Swim', 'swimM', 'm'), line('Bike', 'bikeKm', 'km'), line('↑', 'elevM', 'm')].filter(Boolean);
  }

  // ---------- goals panel ----------
  function renderGoals(list) {
    const st = weekStats(list);
    const box = $('#goals');
    $('#goalsBrief').textContent = '';

    if (editingTpl) {
      const tpl = tplById(editingTpl);
      const rows = GOALS.map((g) =>
        h('label', { class: 'goal-edit' },
          h('span', {}, g.label, g.hint ? h('small', {}, ` (${g.hint})`) : null),
          h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: tpl.goals[g.id] ?? '', placeholder: g.count ? 'guideline' : 'no goal',
            onchange: (e) => {
              if (+e.target.value > 0) tpl.goals[g.id] = +e.target.value;
              else delete tpl.goals[g.id];
              commit();
            } }),
          h('span', { class: 'unit' }, g.unit),
          h('span', { class: 'planned' }, `planned ${fmtNum(st[g.id])}`)));
      const prog = tpl.progression;
      box.replaceChildren(
        ...rows,
        h('div', { class: 'goal-prog' },
          h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: prog.enabled, onchange: (e) => { prog.enabled = e.target.checked; commit(); } }),
            'Progression: raise goals by'),
          h('input', { type: 'number', min: 1, max: 100, step: 1, value: prog.pct, 'aria-label': 'Percent per week',
            onchange: (e) => { prog.pct = Math.min(100, Math.max(1, +e.target.value || DEFAULT_PROGRESSION.pct)); commit(); } }),
          h('span', {}, '% for every consecutive week on this template')),
        h('p', { class: 'goal-note' }, 'Only weeks where this template is picked in the Template dropdown count as consecutive. Goals scale; the sessions themselves stay as planned.'));
      return;
    }

    const { tpl, goals, step, factor, explicit } = weekGoals(cursor);
    const editBtn = tpl ? h('button', { type: 'button', class: 'link', onclick: () => { editingTpl = tpl.id; render(); } }, 'Edit goals') : null;

    // Count goals fall back to the guideline for the week type.
    const guide = GUIDELINES.byType[currentType().id] || GUIDELINES.byType.base;
    const fallback = { strengthSessions: [guide.strength, guide.strength], qualitySessions: guide.hard, restDays: [guide.rest, guide.rest] };
    const rows = GOALS.map((g) => {
      if (goals[g.id]) return { g, min: goals[g.id], max: goals[g.id] };
      if (g.count && fallback[g.id][1] > 0) return { g, min: fallback[g.id][0], max: fallback[g.id][1], guideline: true };
      return null;
    }).filter(Boolean);

    const status = weekStatus(viewKey());
    const anyStatus = Object.keys(status).length > 0;
    const doneStats = anyStatus ? weekStats(list, (a) => STATUS_WEIGHT[status[a.id]] || 0) : null;

    let note = tpl ? `From template “${tpl.name}”. ` : 'No template for this week: only general guidelines apply. ';
    if (!tpl) { /* nothing more to say */ }
    else if (step) note = `Week ${step + 1} in a row on “${tpl.name}”: goals +${Math.round((factor - 1) * 100)}%. `;
    else if (tpl.progression.enabled && !explicit) note += 'Pick the template for this week to count it in the progression. ';
    else if (tpl.progression.enabled) note += `Progression +${tpl.progression.pct}% per week starts here. `;

    const onTarget = rows.filter(({ g, min, max }) => st[g.id] >= min && (g.id !== 'qualitySessions' || st[g.id] <= max)).length;
    $('#goalsBrief').textContent = `${onTarget} of ${rows.length} on target`;

    box.replaceChildren(
      ...rows.map(({ g, min, max, guideline }) => {
        const value = st[g.id];
        const met = value >= min && (g.id !== 'qualitySessions' || value <= max);
        const target = min === max ? fmtNum(max) : `${min}–${max}`;
        const done = doneStats && g.id !== 'restDays' ? doneStats[g.id] : null;
        return h('div', { class: 'goal-row' + (met ? ' met' : ''), style: `--c:${g.color}`, title: guideline ? 'No goal in the template: guideline for this week type' : null },
          h('span', {}, g.label, guideline ? h('small', {}, ' guideline') : null),
          h('span', { class: 'bar' },
            h('i', { style: `width:${Math.min(100, (value / max) * 100)}%` }),
            done != null && h('b', { style: `width:${Math.min(100, (done / max) * 100)}%` })),
          h('span', { class: 'nums' }, `${fmtNum(value)} / ${target} ${g.unit}` + (done != null ? ` · done ${fmtNum(done)}` : '')),
          h('span', { class: 'pct' }, g.count ? (met ? '✓' : '') : `${Math.round((value / max) * 100)}%`));
      }),
      h('p', { class: 'goal-note' }, note, anyStatus ? 'Darker part of a bar = completed. ' : '', editBtn));
  }

  function openWeek(monday) {
    cursor = monday;
    view = 'week';
    render();
    window.scrollTo(0, 0);
  }

  function renderMonth() {
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const kids = [h('div', { class: 'mhead' })];
    DAYS.forEach((name) => kids.push(h('div', { class: 'mhead' }, name)));
    kids.push(h('div', { class: 'mhead last-col' }, 'Week total'));

    const weeks = monthWeeks();
    const total = { minutes: 0, sessions: 0, hard: 0, runKm: 0, swimM: 0, bikeKm: 0, elev: 0 };
    const maxMinutes = Math.max(1, ...weeks.map((m) => weekStats(weekList(Store.weekKey(m))).minutes));

    weeks.forEach((monday, w) => {
      const key = Store.weekKey(monday);
      const list = weekList(key);
      const type = weekType(key);
      const tpl = weekTpl(key);
      const lastRow = w === weeks.length - 1 ? ' last-row' : '';
      const open = () => openWeek(monday);
      const status = weekStatus(key);
      const inPlan = planAt(key);

      const tplSel = h('select', { 'aria-label': 'Template', onchange: (e) => setWeekTemplate(key, e.target.value) },
        h('option', { value: '' }, '— no template —'),
        state.templates.map((t) => h('option', { value: t.id }, t.name)));
      tplSel.value = tpl ? tpl.id : '';
      const typeSel = h('select', { 'aria-label': 'Week type', onchange: (e) => setWeekType(key, e.target.value) },
        h('option', { value: '' }, '— no type —'),
        WEEK_TYPES.map((t) => h('option', { value: t.id }, t.label)));
      typeSel.value = type.id === 'none' ? '' : type.id;

      kids.push(
        h('div', { class: 'mweek' + lastRow, style: `--week:${type.color}`, 'data-monday': isoDate(monday) },
          inPlan && h('div', { class: 'mplan', 'data-plan': inPlan.plan.id, title: 'Drag up or down to move the whole plan' },
            h('span', { class: 'grip', 'aria-hidden': 'true' }, '⋮⋮'),
            h('span', { class: 'mplan-name' }, inPlan.plan.name),
            h('span', { class: 'mplan-pos' }, `${inPlan.index + 1}/${inPlan.plan.weeks.length}`)),
          h('button', { type: 'button', class: 'mweek-open', title: 'Open this week', onclick: open },
            h('strong', {}, `Week ${Store.isoWeek(monday).week}`),
            h('span', {}, `${dayMonth(monday)} – ${dayMonth(Store.addDays(monday, 6))}`)),
          typeSel,
          tplSel,
          read(key, 'activities') && h('span', { class: 'mweek-note' }, tpl ? 'customised' : 'own sessions'))
      );

      for (let d = 0; d < 7; d++) {
        const date = Store.addDays(monday, d);
        const acts = list.filter((a) => a.day === d).sort((a, b) => a.segment - b.segment || byOrder(a, b));
        const scored = counted(acts);
        const load = dayLoad(scored);
        const minutes = scored.reduce((sum, a) => sum + (a.durationMin || 0), 0);
        const isToday = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` === todayKey;
        kids.push(
          h('div', {
              class: 'mday' + lastRow + (date.getMonth() !== monthCursor.getMonth() ? ' outside' : '') + (isToday ? ' today' : date < startOfToday ? ' past' : ''),
              onclick: open,
              title: 'Open this week',
              'data-monday': isoDate(monday),
            },
            h('div', { class: 'mdate' }, String(date.getDate())),
            racesOn(date).map((r) => h('div', { class: 'mrace', style: `--c:${raceCat(r).color}`, title: raceTitle(r) }, raceLabel(r))),
            h('div', { class: 'msessions' },
              acts.filter((a) => a.sport !== 'rest').map((a) => {
                const sport = SPORT_BY_ID[a.sport];
                const s = status[a.id];
                return h('div', { class: 'mact' + (a.optional ? ' optional' : '') + (a.intensity === 'hard' ? ' hard' : '') + (s ? ' st-' + s : ''), style: `--c:${sport.color}`, title: [a.title || sport.label, metaLine(a), s && STATUS_LABEL[s]].filter(Boolean).join(' · ') },
                  s ? h('span', { class: 'mmark' }, STATUS_MARK[s] + ' ') : null,
                  a.title || sport.label);
              })),
            h('div', { class: 'mload' + (load.rest ? ' rest' : ''), style: load.rest ? null : `background:${load.background};color:${load.ink}` },
              minutes ? fmtDur(minutes) : load.rest ? (list.length ? 'Rest' : '') : `${scored.length}×`))
        );
      }

      const st = weekStats(list);
      for (const k of Object.keys(total)) total[k] += st[k];
      const hints = warningsFor(key, ruleContext(monday)).shown;
      kids.push(
        h('div', { class: 'mtotal last-col' + lastRow, style: `--week:${type.color}`, 'data-monday': isoDate(monday) },
          h('strong', {}, fmtDur(st.minutes) || '0'),
          h('span', { class: 'mbar' }, h('i', { style: `width:${(st.minutes / maxMinutes) * 100}%` })),
          h('span', {}, `${st.sessions} sessions · ${st.hard} hard`),
          statLines(st, weekGoals(monday).goals).map((line) => h('span', {}, line)),
          hints.length
            ? hoverTip(h('span', { class: 'mhints', tabindex: 0 }, `${hints.length} suggestion${hints.length > 1 ? 's' : ''}`),
                `Week ${Store.isoWeek(monday).week} · ${hints.length} suggestion${hints.length > 1 ? 's' : ''}`,
                hints.map((x) => h('div', { class: 'tip-w' + (x.level === 'warn' ? ' warn' : ''), style: `--c:var(--cat-${x.category.toLowerCase()})` },
                  h('i', {}), h('span', {}, h('b', {}, x.category + ': '), x.message))),
                'var(--warn)')
            : null)
      );
    });

    $('#monthGrid').replaceChildren(...kids);
    renderShelf();
    renderTrend(weeks);
    $('#monthTotalTitle').textContent = `Total of the ${weeks.length} weeks shown`;
    const tiles = [
      [fmtDur(total.minutes) || '0', 'Total time'],
      [fmtDur(Math.round(total.minutes / weeks.length)) || '0', 'Per week'],
      [total.sessions, 'Sessions'],
      [total.hard, 'Hard'],
      [fmtNum(total.runKm) + ' km', 'Run', 'var(--sport-run)'],
      [Math.round(total.swimM) + ' m', 'Swim', 'var(--sport-swim)'],
      [fmtNum(total.bikeKm) + ' km', 'Bike', 'var(--sport-cycling)'],
      [Math.round(total.elev) + ' m', 'Elevation'],
    ];
    $('#monthTiles').replaceChildren(...tiles.map(([v, k, c]) => h('div', { class: 'tile' + (c ? ' sport' : ''), style: c ? `--c:${c}` : null }, h('div', { class: 'v' }, String(v)), h('div', { class: 'k' }, k))));
  }

  // Plans above the month grid: drag one onto a week row to make it start there.
  function renderShelf() {
    const plans = [...state.plans].sort((a, b) => a.start.localeCompare(b.start));
    $('#planShelf').replaceChildren(
      h('span', { class: 'palette-hint' }, plans.length ? 'Plans — drag onto a week to start there:' : 'No plans yet.'),
      ...plans.map((plan) => {
        const start = parseDate(plan.start);
        return h('div', { class: 'mplan shelf', 'data-plan': plan.id, title: 'Drag onto a week row to move the plan. Click to show it.' },
          h('span', { class: 'grip', 'aria-hidden': 'true' }, '⋮⋮'),
          h('span', { class: 'mplan-name' }, plan.name),
          h('span', { class: 'mplan-pos' }, `${plan.weeks.length} wk · from ${dayMonth(start)}`));
      }),
      h('button', { type: 'button', onclick: () => { renderPlans(); $('#plans').showModal(); openPlanForm(); } }, 'New plan…'));
  }

  // Load trend around the shown month: 6 weeks before to 6 weeks after.
  function renderTrend(monthWeekList) {
    const todayKey = Store.weekKey(new Date());
    const shown = new Set(monthWeekList.map((m) => Store.weekKey(m)));
    const weeks = [];
    const end = Store.addDays(monthWeekList[monthWeekList.length - 1], 42);
    for (let monday = Store.addDays(monthWeekList[0], -42); monday <= end; monday = Store.addDays(monday, 7)) {
      const key = Store.weekKey(monday);
      const st = weekStats(weekList(key));
      const goals = weekGoals(monday).goals;
      const type = weekType(key);
      const guide = GUIDELINES.byType[type.id] || GUIDELINES.byType.base;
      weeks.push({
        monday,
        week: Store.isoWeek(monday).week,
        range: `${dayMonth(monday)} – ${dayMonth(Store.addDays(monday, 6))}`,
        type,
        hours: st.hours,
        runKm: st.runKm,
        hard: st.hard,
        goalHours: goals.hours,
        goalRun: goals.runKm,
        hardRange: goals.qualitySessions ? [goals.qualitySessions, goals.qualitySessions] : guide.hard,
        races: state.races.filter((r) => { const off = dayDiff(raceDate(r), monday); return off >= 0 && off <= 6; }).sort((a, b) => a.priority.localeCompare(b.priority)).map((r) => ({ name: r.name, flags: RACE_FLAGS[r.priority], category: raceCat(r).label, color: raceCat(r).color })),
        current: key === todayKey,
        inMonth: shown.has(key),
      });
    }
    Trend.render($('#trend'), weeks, { onOpen: openWeek });
  }

  function resolveColor(color) {
    const m = /^var\((--[\w-]+)\)$/.exec(color);
    return m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim().toLowerCase() : color;
  }

  // Dominant sport colors and strength (0 = rest, otherwise % of sport color) for one day.
  function dayLoad(acts) {
    const byColor = new Map();
    let total = 0;
    for (const a of acts) {
      const sport = SPORT_BY_ID[a.sport];
      const load = (a.durationMin || DAY_LOAD.defaultMinutes) * DAY_LOAD.intensity[a.intensity] * sport.load;
      if (!load) continue;
      total += load;
      const key = resolveColor(sport.color); // sports sharing a color (run, intervals) count as one
      const entry = byColor.get(key) || { color: sport.color, load: 0, top: 0, label: sport.label };
      entry.load += load;
      if (load > entry.top) { entry.top = load; entry.label = sport.label; }
      byColor.set(key, entry);
    }
    if (total < DAY_LOAD.restBelow) return { rest: true, total, label: acts.length ? 'Easy day' : 'Rest day' };
    const ranked = [...byColor.values()].sort((x, y) => y.load - x.load);
    const top = ranked.slice(0, 2).filter((e, i) => i === 0 || e.load >= ranked[0].load * DAY_LOAD.secondShare);
    // t: 0 on the lightest training day, 1 at full load. The curve keeps light and medium days pale
    // so that heavy days, at the full boosted sport color, stand out clearly.
    const linear = Math.min(1, (total - DAY_LOAD.restBelow) / (DAY_LOAD.fullAt - DAY_LOAD.restBelow));
    const t = Math.pow(linear, DAY_LOAD.curve);
    const strength = DAY_LOAD.minStrength / 100 + (1 - DAY_LOAD.minStrength / 100) * t;
    const rest = toRgb('var(--load-rest)');
    const shade = (c) => mixRgb(mixRgb(rest, vivid(toRgb(c), DAY_LOAD.saturate * t), strength), [0, 0, 0], DAY_LOAD.darken * t);
    const css = (c) => `rgb(${c.join(' ')})`;
    const first = shade(top[0].color);
    let background = css(first);
    if (top.length === 2) {
      const split = Math.round((top[0].load / (top[0].load + top[1].load)) * 100);
      background = `linear-gradient(115deg, ${css(first)} 0 ${split}%, ${css(shade(top[1].color))} ${split}% 100%)`;
    }
    // Text sits on the dominant (left) color: pick dark or light ink by its brightness.
    const brightness = (0.299 * first[0] + 0.587 * first[1] + 0.114 * first[2]) / 255;
    return { rest: false, total, label: top.map((e) => e.label).join(' + '), background, ink: brightness > 0.6 ? '#16181d' : '#ffffff' };
  }

  const scratch = document.createElement('canvas').getContext('2d');
  function toRgb(color) {
    scratch.fillStyle = '#000';
    scratch.fillStyle = resolveColor(color); // canvas normalises any CSS color to #rrggbb
    const hex = scratch.fillStyle;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  // Push a color's saturation towards maximum by `amount` (0..1), keeping hue and lightness.
  function vivid([r, g, b], amount) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (!d) return [r, g, b].map((v) => Math.round(v * 255));
    let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;
    let sat = d / (1 - Math.abs(2 * l - 1));
    sat = Math.min(1, sat + (1 - sat) * amount);
    const c = (1 - Math.abs(2 * l - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;
    const [r1, g1, b1] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    return [r1, g1, b1].map((v) => Math.round((v + m) * 255));
  }
  const mixRgb = (from, to, amount) => from.map((v, i) => Math.round(v + (to[i] - v) * amount));

  function renderGrid(list, warnings) {
    const grid = $('#grid');
    const todayIndex = !editingTpl && Store.weekKey(new Date()) === viewKey() ? (new Date().getDay() + 6) % 7 : -1;
    const flags = {};
    for (const w of warnings) for (const id of w.ids) (flags[id] = flags[id] || []).push(w.message);

    // Past days are dimmed, today is highlighted (dated weeks only).
    const startOfToday = new Date(new Date().setHours(0, 0, 0, 0));
    const when = (d) => {
      if (editingTpl) return '';
      const date = Store.addDays(cursor, d);
      return date < startOfToday ? ' past' : date.getTime() === startOfToday.getTime() ? ' today' : '';
    };
    const colClass = (d) => (d >= 5 ? ' weekend' : '') + (d === 6 ? ' last-col' : '') + when(d);
    const kids = [h('div', { class: 'corner' })];

    DAYS.forEach((name, d) => {
      kids.push(
        h('div', { class: 'dayhead' + colClass(d) },
          h('span', {}, name),
          d === todayIndex && h('span', { class: 'today-tag' }, 'Today'),
          !editingTpl && h('span', { class: 'ddate' }, dayMonth(Store.addDays(cursor, d))),
          !editingTpl && racesOn(Store.addDays(cursor, d)).map((r) => h('span', { class: 'race-tag', style: `--c:${raceCat(r).color}`, title: raceTitle(r) }, raceLabel(r))))
      );
    });

    SEGMENTS.forEach((seg, s) => {
      kids.push(
        h('div', { class: 'seg-label' },
          h('span', { class: 'long' }, seg.label),
          h('span', { class: 'short' }, seg.short),
          h('span', { class: 'hint' }, seg.hint))
      );
      DAYS.forEach((name, d) => {
        kids.push(
          h('div', { class: 'cell' + colClass(d), 'data-day': d, 'data-seg': s },
            cellActs(list, d, s).map((a) => actBox(a, flags[a.id])),
            h('button', { class: 'add', type: 'button', 'aria-label': `Add session, ${name} ${seg.label}`, onclick: () => openEditor(newActivity('run', d, s), true) }, '+'))
        );
      });
    });

    kids.push(h('div', { class: 'load-label last-row' }, 'Day load'));
    DAYS.forEach((name, d) => {
      const acts = counted(list).filter((a) => a.day === d);
      const minutes = acts.reduce((sum, a) => sum + (a.durationMin || 0), 0);
      const hard = acts.filter((a) => a.intensity === 'hard').length;
      const load = dayLoad(acts);
      kids.push(
        h('div', { class: 'load last-row' + colClass(d) + (load.rest ? ' rest' : ''), style: load.rest ? null : `background:${load.background};color:${load.ink}` },
          h('div', { class: 'load-name' }, load.label),
          h('div', { class: 'load-nums' },
            minutes ? fmtDur(minutes) : acts.length ? `${acts.length}×` : '–',
            hard ? h('span', { class: 'hardcount' }, ` · ${hard} hard`) : null))
      );
    });

    grid.replaceChildren(...kids);
    placeNowLine();
  }

  // Current-time line in today's column, placed inside the segment the clock is in.
  function placeNowLine() {
    for (const el of document.querySelectorAll('.now-line')) el.remove();
    for (const el of document.querySelectorAll('.seg-label.now')) el.classList.remove('now');
    if (editingTpl || monthMode() || Store.weekKey(new Date()) !== Store.weekKey(cursor)) return;
    const now = new Date();
    const hours = now.getHours() + now.getMinutes() / 60;
    const s = SEGMENTS.findIndex((seg) => hours >= seg.from && hours < seg.to);
    if (s < 0) return; // night: before the first segment
    const cell = document.querySelector(`.cell[data-day="${(now.getDay() + 6) % 7}"][data-seg="${s}"]`);
    if (!cell) return;
    const share = (hours - SEGMENTS[s].from) / (SEGMENTS[s].to - SEGMENTS[s].from);
    cell.append(h('div', { class: 'now-line', style: `top:${(share * 100).toFixed(1)}%`, title: 'Now' },
      h('span', {}, `${pad2(now.getHours())}:${pad2(now.getMinutes())}`)));
    const label = document.querySelectorAll('.seg-label')[s];
    if (label) label.classList.add('now');
  }

  function actBox(a, flagMessages) {
    const sport = SPORT_BY_ID[a.sport];
    const level = INTENSITIES.indexOf(a.intensity) + 1;
    const meta = metaLine(a);
    const status = editingTpl ? undefined : weekStatus(viewKey())[a.id];
    const tooltip = [a.title ? sport.label : '', status && STATUS_LABEL[status], a.locked && 'Locked: fixed appointment', a.notes, ...(flagMessages || [])].filter(Boolean).join('\n');
    return h('div', {
        class: 'act' + (a.optional ? ' optional' : '') + (a.sport === 'rest' ? ' rest' : '') + (status ? ' st-' + status : '') + (a.locked ? ' locked' : ''),
        'data-id': a.id,
        style: `--c:${sport.color}`,
        tabindex: 0,
        role: 'button',
        title: tooltip || null,
      },
      h('div', { class: 'act-top' },
        !editingTpl && a.sport !== 'rest' &&
          h('button', {
            type: 'button',
            class: 'status-btn',
            'aria-label': `Status: ${status ? STATUS_LABEL[status] : 'open'}. Click to change.`,
            title: 'Mark done / partly done / skipped',
            onclick: (e) => {
              e.stopPropagation();
              setStatus(viewKey(), a.id, nextStatus(status));
              commit();
            },
          }, status ? STATUS_MARK[status] : ''),
        h('span', { class: 'act-title' }, a.title || sport.label),
        a.locked && h('span', { class: 'lock', 'aria-label': 'Locked' }),
        flagMessages && h('span', { class: 'flag', 'aria-label': 'Has suggestion' }, '!'),
        a.sport !== 'rest' &&
          h('span', { class: 'meter ' + a.intensity, 'aria-label': a.intensity },
            [1, 2, 3].map((i) => h('i', { class: i <= level ? 'on' : '' })))),
      meta && h('div', { class: 'act-meta' }, meta));
  }

  function doneTile(acts) {
    const status = weekStatus(viewKey());
    const count = (s) => acts.filter((a) => status[a.id] === s).length;
    const skipped = count('skipped');
    return [`${fmtNum(count('done') + count('partial') * 0.5)} / ${acts.length}`, 'Done' + (skipped ? ` · ${skipped} skipped` : '')];
  }

  function renderSummary(list) {
    const acts = counted(list);
    const sum = (arr, f) => arr.reduce((t, a) => t + (f(a) || 0), 0);
    const inGroup = (g) => acts.filter((a) => SPORT_BY_ID[a.sport].group === g);

    // Row 1: distances per discipline. Row 2: session counts. Row 3: time and elevation.
    const tiles = [
      [fmtNum(sum(inGroup('run'), (a) => a.distance)) + ' km', 'Run', 'var(--sport-run)'],
      [fmtNum(sum(inGroup('bike'), (a) => a.distance)) + ' km', 'Bike', 'var(--sport-cycling)'],
      [Math.round(sum(inGroup('swim'), (a) => a.distance)) + ' m', 'Swim', 'var(--sport-swim)'],
      [acts.length, 'Sessions'],
      [acts.filter((a) => a.intensity === 'hard').length, 'Hard'],
      editingTpl ? ['–', 'Done'] : doneTile(acts),
      [fmtDur(sum(acts, (a) => a.durationMin)) || '0', 'Total time'],
      [Math.round(sum(acts, (a) => a.elevationM)) + ' m', 'Elevation'],
    ];
    $('#tiles').replaceChildren(...tiles.map(([v, k, c]) => h('div', { class: 'tile' + (c ? ' sport' : ''), style: c ? `--c:${c}` : null }, h('div', { class: 'v' }, String(v)), h('div', { class: 'k' }, k))));

    const rows = SPORTS.map((sport) => {
      const mine = acts.filter((a) => a.sport === sport.id);
      return { sport, n: mine.length, min: sum(mine, (a) => a.durationMin), dist: sum(mine, (a) => a.distance), elev: sum(mine, (a) => a.elevationM) };
    }).filter((r) => r.n).sort((a, b) => b.min - a.min || b.n - a.n); // biggest first
    const totalMin = sum(acts, (a) => a.durationMin);
    const share = (r) => (totalMin ? (r.min / totalMin) * 100 : 0);

    floatTip.hidden = true;
    const tipLines = (r) => [
      `${fmtDur(r.min) || 'no time set'} · ${Math.round(share(r))}% of the week`,
      r.dist ? `${fmtNum(r.dist)} ${r.sport.distUnit}` : null,
      r.elev ? `↑ ${r.elev} m` : null,
      `${r.n} session${r.n === 1 ? '' : 's'}`,
    ].filter(Boolean);
    // Each sport's share of the week's total training time, as bars or as a donut.
    if (!rows.length) return $('#bySport').replaceChildren(h('div', { class: 'empty' }, 'No sessions planned.'));
    const tab = (id, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': shareView === id, class: shareView === id ? 'active' : '',
      onclick: () => { shareView = id; try { localStorage.setItem(SHARE_VIEW_KEY, id); } catch (e) { /* preference only */ } renderSummary(list); } }, label);
    const pie = shareView === 'pie';
    $('#bySport').replaceChildren(
      h('div', { class: 'share-head' },
        h('span', { class: 'share-title' }, 'Share of weekly training time'),
        h('div', { class: 'tabs', role: 'tablist' }, tab('bars', 'Bars'), tab('pie', 'Pie'))),
      pie
        ? donut(rows.filter((r) => r.min).map((r) => ({ color: r.sport.color, value: r.min, label: `${r.sport.label}: ${fmtDur(r.min)} (${Math.round(share(r))}%)`, title: r.sport.label, lines: tipLines(r) })), fmtDur(totalMin))
        : h('div', { class: 'stack', role: 'img', 'aria-label': rows.map((r) => `${r.sport.label} ${Math.round(share(r))}%`).join(', ') },
            rows.filter((r) => r.min).map((r) => hoverTip(h('i', { style: `--c:${r.sport.color};width:${share(r)}%` }), r.sport.label, tipLines(r), r.sport.color))),
      ...rows.map((r) => {
        const nums = [r.min && fmtDur(r.min), r.dist && `${fmtNum(r.dist)} ${r.sport.distUnit}`, r.elev && `↑${r.elev} m`].filter(Boolean).join(' · ');
        return h('div', { class: 'sport-row' + (pie ? ' no-bar' : ''), style: `--c:${r.sport.color}` },
          h('span', { class: 'sw' }),
          h('span', { class: 'name' }, r.sport.label, h('span', { class: 'count' }, ` ×${r.n}`)),
          !pie && h('span', { class: 'bar' }, h('i', { style: `width:${share(r)}%` })),
          h('span', { class: 'pct' }, `${Math.round(share(r))}%`),
          h('span', { class: 'nums' }, nums || '–'));
      })
    );
  }

  // One floating tooltip that follows the pointer, shared by pie slices and bar segments.
  const floatTip = h('div', { class: 'float-tip', hidden: true });
  document.body.append(floatTip);
  function hoverTip(el, title, lines, color) {
    el.addEventListener('mousemove', (e) => {
      floatTip.replaceChildren(
        h('div', { class: 'head' }, h('i', { style: `background:${color}` }), title),
        ...lines.map((line) => h('div', {}, line)));
      floatTip.hidden = false;
      floatTip.style.left = Math.max(8, Math.min(e.clientX + 14, window.innerWidth - floatTip.offsetWidth - 8)) + 'px';
      floatTip.style.top = Math.min(e.clientY + 16, window.innerHeight - floatTip.offsetHeight - 8) + 'px';
    });
    el.addEventListener('mouseleave', () => { floatTip.hidden = true; });
    // Keyboard: show under the element on focus.
    el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left, clientY: r.bottom })); });
    el.addEventListener('blur', () => { floatTip.hidden = true; });
    return el;
  }

  const SHARE_VIEW_KEY = 'fitnessplan.shareView';
  let shareView = 'bars';
  try { if (localStorage.getItem(SHARE_VIEW_KEY) === 'pie') shareView = 'pie'; } catch (e) { /* preference only */ }

  // Donut of parts [{ color, value, label }] with a text in the middle.
  function donut(parts, centerText) {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
    const size = 168, radius = 62, width = 26, gap = 2;
    const circumference = 2 * Math.PI * radius;
    const total = parts.reduce((t, p) => t + p.value, 0) || 1;
    const root = el('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': parts.map((p) => p.label).join(', ') });
    let offset = 0;
    for (const part of parts) {
      const length = (part.value / total) * circumference;
      const arc = el('circle', {
        cx: size / 2, cy: size / 2, r: radius, fill: 'none', 'stroke-width': width,
        'stroke-dasharray': `${Math.max(0.5, length - gap)} ${circumference - Math.max(0.5, length - gap)}`,
        'stroke-dashoffset': -offset,
        transform: `rotate(-90 ${size / 2} ${size / 2})`,
      });
      arc.style.stroke = part.color;
      hoverTip(arc, part.title, part.lines, part.color);
      root.append(arc);
      offset += length;
    }
    const text = el('text', { x: size / 2, y: size / 2 + 2, 'text-anchor': 'middle', class: 'donut-total' });
    text.textContent = centerText;
    const sub = el('text', { x: size / 2, y: size / 2 + 18, 'text-anchor': 'middle', class: 'donut-sub' });
    sub.textContent = 'total';
    root.append(text, sub);
    return h('div', { class: 'donut' }, root);
  }

  function renderWarnings(warnings, dismissedCount) {
    const key = viewKey();
    const setHighlight = (ids, on) => {
      for (const id of ids) {
        const el = document.querySelector(`.act[data-id="${id}"]`);
        if (el) el.classList.toggle('hl', on);
      }
    };
    const items = [];
    let category = null;
    for (const w of warnings) {
      if (w.category !== category) {
        category = w.category;
        items.push(h('li', { class: 'cat', style: `--c:var(--cat-${category.toLowerCase()})` }, h('i', {}), category));
      }
      items.push(
        h('li', { class: w.level, style: `--c:var(--cat-${w.category.toLowerCase()})`, onmouseenter: () => setHighlight(w.ids, true), onmouseleave: () => setHighlight(w.ids, false) },
          h('div', { class: 'w-body' },
            w.level === 'warn' && h('span', { class: 'w-badge', 'aria-label': 'Important' }, '!'),
            h('span', {}, w.message),
            w.source && h('details', {},
              h('summary', {}, 'Why?'),
              h('p', {}, w.source,
                ...w.links.flatMap((l) => [' ', h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.label + ' ↗')])))),
          h('div', { class: 'w-actions' },
            h('button', {
              type: 'button',
              'aria-label': 'Dismiss',
              title: 'Dismiss for this week',
              onclick: () => {
                write(key, 'dismissed', [...(read(key, 'dismissed') || []), w.key]);
                commit();
              },
            }, '×'),
            h('button', {
              type: 'button',
              class: 'link',
              title: 'Never show this kind of suggestion (can be undone below)',
              onclick: () => {
                state.settings.mutedRules.push(w.rule);
                commit();
              },
            }, 'Mute')))
      );
    }
    $('#warnings').replaceChildren(...(items.length ? items : [h('li', { class: 'ok' }, h('span', {}, 'Nothing to flag.'))]));

    const restore = $('#restoreDismissed');
    restore.hidden = !dismissedCount;
    restore.textContent = `Show ${dismissedCount} dismissed`;
    const muted = state.settings.mutedRules.length;
    $('#unmuteRules').hidden = !muted;
    $('#unmuteRules').textContent = `Unmute ${muted} kind${muted === 1 ? '' : 's'}`;
  }

  // ---------- editor ----------
  const dlg = $('#editor');
  let editing = null; // { act (working copy), isNew }

  function fillSelect(sel, items) {
    sel.replaceChildren(...items.map(([value, label]) => h('option', { value }, label)));
  }

  function syncMetricFields() {
    const sport = SPORT_BY_ID[$('#f-sport').value];
    for (const el of dlg.querySelectorAll('[data-metric]')) el.hidden = !sport.metrics.includes(el.dataset.metric);
    $('#f-distance-label').textContent = `Distance (${sport.distUnit || 'km'})`;
  }

  // A locked session keeps its place: day and segment cannot be changed until it is unlocked.
  function syncLock() {
    $('#f-day').disabled = $('#f-seg').disabled = $('#f-locked').checked;
  }

  function setIntensity(value) {
    for (const r of dlg.querySelectorAll('input[name="intensity"]')) r.checked = r.value === value;
  }

  function openEditor(act, isNew) {
    editing = { act: { ...act }, isNew: !!isNew };
    const a = editing.act;
    $('#editorTitle').textContent = isNew ? 'New session' : 'Edit session';
    $('#f-sport').value = a.sport;
    $('#f-title').value = a.title || '';
    setIntensity(a.intensity);
    $('#f-duration').value = a.durationMin ?? '';
    $('#f-distance').value = a.distance ?? '';
    $('#f-elevation').value = a.elevationM ?? '';
    $('#f-day').value = a.day;
    $('#f-seg').value = a.segment;
    $('#f-time').value = a.time || '';
    $('#f-optional').checked = !!a.optional;
    $('#f-locked').checked = !!a.locked;
    syncLock();
    const status = editingTpl || isNew ? undefined : weekStatus(viewKey())[a.id];
    $('#f-status').hidden = !!editingTpl || !!isNew;
    for (const r of dlg.querySelectorAll('input[name="status"]')) r.checked = r.value === (status || '');
    $('#f-notes').value = a.notes || '';
    $('#f-delete').hidden = $('#f-duplicate').hidden = !!isNew;
    syncMetricFields();
    dlg.showModal();
  }

  function readEditor() {
    const sport = SPORT_BY_ID[$('#f-sport').value];
    const num = (id, metric) => {
      const v = $(id).value;
      return sport.metrics.includes(metric) && v !== '' && +v > 0 ? +v : undefined;
    };
    return {
      sport: sport.id,
      title: $('#f-title').value.trim(),
      intensity: (dlg.querySelector('input[name="intensity"]:checked') || {}).value || sport.intensity,
      durationMin: num('#f-duration', 'duration'),
      distance: num('#f-distance', 'distance'),
      elevationM: num('#f-elevation', 'elevation'),
      time: parseTime($('#f-time').value) || undefined,
      optional: $('#f-optional').checked || undefined,
      locked: $('#f-locked').checked || undefined,
      notes: $('#f-notes').value.trim() || undefined,
    };
  }

  function saveEditor(asDuplicate) {
    const list = editList();
    const day = +$('#f-day').value;
    const segment = +$('#f-seg').value;
    let target = !editing.isNew && !asDuplicate && list.find((a) => a.id === editing.act.id);
    const moved = !target || target.day !== day || target.segment !== segment;
    if (!target) {
      target = { id: Store.uid() };
      list.push(target);
    }
    Object.assign(target, readEditor());
    if (moved) placeInCell(list, target, day, segment);
    if (!$('#f-status').hidden && !asDuplicate) {
      setStatus(viewKey(), target.id, (dlg.querySelector('input[name="status"]:checked') || {}).value || undefined);
    }
    dlg.close();
    commit();
  }

  function initEditor() {
    fillSelect($('#f-sport'), SPORTS.map((s) => [s.id, s.label]));
    fillSelect($('#f-day'), DAYS.map((d, i) => [i, d]));
    fillSelect($('#f-seg'), SEGMENTS.map((s, i) => [i, `${s.label} (${s.hint})`]));

    $('#f-sport').addEventListener('change', () => {
      const sport = SPORT_BY_ID[$('#f-sport').value];
      if (editing.isNew) {
        setIntensity(sport.intensity);
        $('#f-duration').value = sport.duration ?? '';
      }
      syncMetricFields();
    });
    $('#editorForm').addEventListener('submit', (e) => {
      e.preventDefault();
      saveEditor(false);
    });
    $('#f-locked').addEventListener('change', syncLock);
    $('#f-duplicate').addEventListener('click', () => saveEditor(true));
    $('#f-cancel').addEventListener('click', () => dlg.close());
    $('#f-delete').addEventListener('click', () => {
      const list = editList();
      const i = list.findIndex((a) => a.id === editing.act.id);
      if (i >= 0) list.splice(i, 1);
      dlg.close();
      commit();
    });
  }

  function openById(id) {
    const act = viewList().find((a) => a.id === id);
    if (act) openEditor(act, false);
  }

  // ---------- drag and drop (pointer events: mouse and touch) ----------
  const MOUSE_THRESHOLD = 5;
  const TOUCH_SLOP = 8;
  const LONG_PRESS_MS = 250;
  const EDGE = 48;
  let drag = null;
  const placeholder = h('div', { class: 'placeholder' });

  function startDrag() {
    if (drag.locked) {
      // Fixed appointment: refuse the move with a short shake.
      const el = drag.src;
      endDrag();
      el.classList.add('shake');
      setTimeout(() => el.classList.remove('shake'), 400);
      return;
    }
    const rect = drag.src.getBoundingClientRect();
    drag.active = true;
    drag.dx = drag.x0 - rect.left;
    drag.dy = drag.y0 - rect.top;
    drag.ghost = drag.src.cloneNode(true);
    drag.ghost.classList.add('ghost');
    drag.ghost.style.width = rect.width + 'px';
    document.body.append(drag.ghost);
    document.body.classList.add('dragging-on');
    if (drag.kind === 'move') drag.src.classList.add('dragging');
    if (drag.touch && navigator.vibrate) navigator.vibrate(10);
    drag.scroller = setInterval(autoScroll, 16);
    moveDrag();
  }

  function moveDrag() {
    drag.ghost.style.left = drag.x - drag.dx + 'px';
    drag.ghost.style.top = drag.y - drag.dy + 'px';
    const under = document.elementFromPoint(drag.x, drag.y);
    const cell = under && under.closest('.cell');
    if (drag.cell && drag.cell !== cell) drag.cell.classList.remove('over');
    drag.cell = cell || null;
    if (!cell) return placeholder.remove();
    cell.classList.add('over');
    const boxes = [...cell.querySelectorAll(':scope > .act:not(.dragging)')];
    const before = boxes.find((b) => {
      const r = b.getBoundingClientRect();
      return drag.y < r.top + r.height / 2;
    });
    drag.index = before ? boxes.indexOf(before) : boxes.length;
    cell.insertBefore(placeholder, before || cell.querySelector('.add'));
  }

  function autoScroll() {
    if (!drag || !drag.active) return;
    const board = $('.board');
    const r = board.getBoundingClientRect();
    let moved = false;
    if (drag.y > r.top && drag.y < r.bottom) {
      if (drag.x < r.left + EDGE) { board.scrollLeft -= 10; moved = true; }
      else if (drag.x > r.right - EDGE) { board.scrollLeft += 10; moved = true; }
    }
    if (drag.y < EDGE) { window.scrollBy(0, -10); moved = true; }
    else if (drag.y > window.innerHeight - EDGE) { window.scrollBy(0, 10); moved = true; }
    if (moved) moveDrag();
  }

  function endDrag() {
    const d = drag;
    drag = null;
    if (!d) return null;
    clearTimeout(d.timer);
    clearInterval(d.scroller);
    if (d.ghost) d.ghost.remove();
    if (d.cell) d.cell.classList.remove('over');
    placeholder.remove();
    d.src.classList.remove('dragging');
    document.body.classList.remove('dragging-on');
    return d;
  }

  function drop(d, duplicate) {
    if (!d.cell) return;
    const day = +d.cell.dataset.day;
    const segment = +d.cell.dataset.seg;
    if (d.kind === 'move' && !duplicate) {
      // Dropped back where it was: do nothing (and do not detach the week from the template).
      const current = viewList().find((a) => a.id === d.id);
      if (current && current.day === day && current.segment === segment && cellActs(viewList(), day, segment).indexOf(current) === d.index) return;
    }
    const list = editList();
    let act;
    if (d.kind === 'new') {
      act = newActivity(d.sport, day, segment);
      list.push(act);
    } else {
      const original = list.find((a) => a.id === d.id);
      if (!original) return;
      act = duplicate ? { ...original, id: Store.uid() } : original;
      if (duplicate) list.push(act);
    }
    placeInCell(list, act, day, segment, d.index);
    commit();
    if (d.kind === 'new') openById(act.id);
  }

  function initDrag() {
    document.addEventListener('pointerdown', (e) => {
      if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('.status-btn')) return; // status button handles its own click
      const src = e.target.closest('.act, .chip');
      if (!src || src.closest('dialog') || src.classList.contains('ghost')) return;
      drag = {
        src,
        kind: src.classList.contains('chip') ? 'new' : 'move',
        id: src.dataset.id,
        sport: src.dataset.sport,
        locked: src.classList.contains('locked'),
        pointerId: e.pointerId,
        touch: e.pointerType !== 'mouse',
        x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
        active: false,
      };
      if (drag.touch) drag.timer = setTimeout(() => drag && startDrag(), LONG_PRESS_MS);
    });

    document.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.active) {
        const dist = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
        if (drag.touch) {
          if (dist > TOUCH_SLOP) endDrag(); // finger moved before long-press: it is a scroll
        } else if (dist > MOUSE_THRESHOLD) startDrag();
        return;
      }
      if (drag) moveDrag();
    });

    document.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const d = endDrag();
      if (d.active) drop(d, e.altKey);
      else if (d.kind === 'move') openById(d.id); // plain click / tap
    });

    document.addEventListener('pointercancel', (e) => {
      if (drag && e.pointerId === drag.pointerId) endDrag();
    });

    // Stop the page scrolling under an active touch drag.
    document.addEventListener('touchmove', (e) => {
      if (drag && drag.active && e.cancelable) e.preventDefault();
    }, { passive: false });

    // Long-press must not open the browser context menu on boxes.
    document.addEventListener('contextmenu', (e) => {
      if (drag && drag.touch) e.preventDefault();
    });

    document.addEventListener('keydown', (e) => {
      // Undo / redo, unless typing in a field or a dialog is open.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        const k = e.key.toLowerCase();
        if (k === 'z' || k === 'y') {
          e.preventDefault();
          if (k === 'y' || e.shiftKey) redo();
          else undo();
          return;
        }
      }
      if (e.key === 'Escape' && drag) endDrag();
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('act')) {
        e.preventDefault();
        openById(e.target.dataset.id);
      }
    });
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

  // ---------- races ----------
  function renderNextRace() {
    const chip = $('#nextRace');
    const today = startOfDay(new Date());
    const next = state.races.map((r) => ({ r, date: raceDate(r) })).filter((x) => x.date >= today).sort((a, b) => a.date - b.date)[0];
    chip.hidden = !next || !!editingTpl;
    if (!next) return;
    const days = dayDiff(next.date, today);
    chip.style.setProperty('--c', raceCat(next.r).color);
    chip.title = `${raceCat(next.r).label} race — go to race week`;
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

  // ---------- collapsible side panels ----------
  // Summary breakdown and goals fold away so the suggestions stay on screen next to the calendar.
  const COLLAPSE_KEY = 'fitnessplan.collapsed';
  const collapsed = { summary: true, goals: true };
  try { Object.assign(collapsed, JSON.parse(localStorage.getItem(COLLAPSE_KEY)) || {}); } catch (e) { /* preference only */ }

  function applyCollapse() {
    for (const panel of document.querySelectorAll('[data-collapse]')) {
      const id = panel.dataset.collapse;
      const closed = !!collapsed[id] && !(id === 'goals' && editingTpl); // goal form is always open while editing a template
      panel.classList.toggle('collapsed', closed);
      panel.querySelector('.collapse-btn').setAttribute('aria-expanded', String(!closed));
    }
  }

  function initCollapse() {
    for (const panel of document.querySelectorAll('[data-collapse]')) {
      panel.querySelector('.collapse-btn').addEventListener('click', () => {
        const id = panel.dataset.collapse;
        collapsed[id] = !collapsed[id];
        try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed)); } catch (e) { /* preference only */ }
        applyCollapse();
      });
    }
  }

  // ---------- training plans: dialog and moving ----------
  function overlapping(plan, start, length) {
    const target = new Set(planKeys(start, length));
    return state.plans.find((other) => other !== plan && planKeys(parseDate(other.start), other.weeks.length).some((k) => target.has(k)));
  }

  // Shift a plan by whole weeks. Its week data lives in the plan, so it simply travels along.
  // Anything kept by date under the new position is hidden, not lost.
  function movePlan(plan, delta) {
    if (!delta) return false;
    const n = plan.weeks.length;
    const start = parseDate(plan.start);
    const newStart = Store.addDays(start, 7 * delta);
    const clash = overlapping(plan, newStart, n);
    if (clash) {
      alert(`Cannot move “${plan.name}” there: it would overlap “${clash.name}”.`);
      return false;
    }
    plan.start = isoDate(newStart);
    planCache = null;
    return true;
  }

  // Template to use for a week of the given type: the matching starter if present, else any template of that type.
  const PLAN_TEMPLATE = { base: 'Base Running', build: 'Build', peak: 'Peak', race: 'Race (Taper)', transition: 'Recovery' };
  function templateForType(type) {
    return state.templates.find((t) => t.name === PLAN_TEMPLATE[type] && t.type === type) || state.templates.find((t) => t.type === type) || null;
  }

  // Week types for a plan of `n` weeks from `start`, built around the races already in the calendar:
  //   - A and B race weeks (and the target race) are Race weeks
  //   - the week after a race is a recovery (Transition) week
  //   - the week before an A race or the target is a Peak (taper) week
  //   - the stretches in between run Base → Build (→ Peak), with a recovery week every fourth week
  function planStructure(start, n, targetId) {
    const kinds = new Array(n).fill(null);
    const raceIn = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const monday = Store.addDays(start, 7 * i);
      const here = state.races
        .filter((r) => { const off = dayDiff(raceDate(r), monday); return off >= 0 && off <= 6; })
        .sort((a, b) => (b.id === targetId) - (a.id === targetId) || a.priority.localeCompare(b.priority));
      const main = here.find((r) => r.id === targetId || r.priority !== 'C');
      if (main) { kinds[i] = 'race'; raceIn[i] = main; }
    }
    const taperFor = (r) => r.id === targetId || r.priority === 'A';
    for (let i = 0; i < n; i++) if (raceIn[i] && i + 1 < n && !kinds[i + 1]) kinds[i + 1] = 'transition';
    for (let i = 0; i < n; i++) if (raceIn[i] && taperFor(raceIn[i]) && i > 0 && !kinds[i - 1]) kinds[i - 1] = 'peak';

    for (let a = 0; a < n; a++) {
      if (kinds[a]) continue;
      let b = a;
      while (b < n && !kinds[b]) b++;
      const length = b - a;
      const towardsRace = kinds[b] === 'peak' || kinds[b] === 'race';
      const peak = towardsRace ? (length >= 9 ? 1 : 0) : length >= 6 ? Math.max(1, Math.round(length * 0.15)) : 0;
      const build = length <= 2 ? 0 : Math.round((length - peak) * 0.45);
      const base = length - peak - build;
      const seq = [...Array(base).fill('base'), ...Array(build).fill('build'), ...Array(peak).fill('peak')];
      for (let j = 3; j < length - 1; j += 4) seq[j] = 'transition'; // 3 weeks on, 1 lighter
      seq.forEach((kind, j) => { kinds[a + j] = kind; });
      a = b;
    }

    return kinds.map((kind, i) => {
      const tpl = templateForType(kind);
      const week = {};
      if (tpl) week.templateId = tpl.id;
      else week.type = kind;
      return { week, kind, race: raceIn[i] };
    });
  }

  // ---------- new plan form ----------
  let planDraft = null; // { name, weeks, raceId, start }

  const futureRaces = () => {
    const today = startOfDay(new Date());
    return state.races.filter((r) => raceDate(r) >= today).sort((a, b) => a.date.localeCompare(b.date));
  };

  // With a target race the plan ends in the race week; otherwise it starts where the user says.
  function draftStart(draft) {
    const race = state.races.find((r) => r.id === draft.raceId);
    return race ? Store.addDays(Store.mondayOf(raceDate(race)), -7 * (draft.weeks - 1)) : Store.mondayOf(parseDate(draft.start));
  }

  function openPlanForm() {
    planDraft = { name: uniquePlanName('New plan'), weeks: 12, raceId: '', start: isoDate(cursor) };
    renderPlanForm();
  }

  function renderPlanForm() {
    const form = $('#planForm');
    form.hidden = !planDraft;
    $('#planAdd').hidden = !!planDraft;
    if (!planDraft) return;
    const draft = planDraft;
    const race = state.races.find((r) => r.id === draft.raceId);
    const start = draftStart(draft);
    const structure = planStructure(start, draft.weeks, draft.raceId);
    const clash = overlapping(null, start, draft.weeks);
    const thisWeek = Store.mondayOf(new Date());
    const weeksAgo = dayDiff(thisWeek, start) / 7;

    const raceSel = h('select', { id: 'pf-race', onchange: (e) => {
        draft.raceId = e.target.value;
        const picked = state.races.find((r) => r.id === draft.raceId);
        if (picked) {
          // Default: up to 12 weeks, but never starting in the past.
          const untilRace = dayDiff(Store.mondayOf(raceDate(picked)), thisWeek) / 7 + 1;
          draft.weeks = Math.max(1, Math.min(draft.weeks, untilRace));
          if (/^New plan/.test(draft.name)) draft.name = uniquePlanName(`${picked.name} plan`);
        }
        renderPlanForm();
      } },
      h('option', { value: '' }, 'No target race'),
      futureRaces().map((r) => h('option', { value: r.id }, `${RACE_FLAGS[r.priority]} ${r.name} · ${r.priority} · ${dayMonth(raceDate(r))} ${raceDate(r).getFullYear()}`)));
    raceSel.value = draft.raceId;

    form.replaceChildren(...[
      h('h3', {}, 'New plan'),
      h('div', { class: 'plan-form-fields' },
        h('label', {}, 'Name',
          h('input', { type: 'text', value: draft.name, maxlength: 60, oninput: (e) => { draft.name = e.target.value; } })),
        h('label', {}, 'Weeks',
          h('input', { type: 'number', min: 1, max: 52, step: 1, value: draft.weeks,
            onchange: (e) => { draft.weeks = Math.max(1, Math.min(52, Math.round(+e.target.value) || 12)); renderPlanForm(); } })),
        h('label', {}, 'Target race', raceSel),
        h('label', {}, race ? 'Starts (set by race)' : 'Starts',
          dateField({ value: isoDate(start), disabled: !!race, label: 'Start', title: 'YYYY/MM/DD — snaps to the Monday of that week',
            onchange: (iso) => { draft.start = iso; renderPlanForm(); } }))),
      !futureRaces().length && h('p', { class: 'goal-note' }, 'No upcoming races in the calendar. Add one under “Races…” to build a plan towards it.'),
      h('p', { class: 'goal-note' },
        `${dayMonth(start)} ${start.getFullYear()} – ${dayMonth(Store.addDays(start, 7 * draft.weeks - 1))} ${Store.addDays(start, 7 * draft.weeks - 1).getFullYear()}.`,
        race ? ` Ends in the week of ${race.name}.` : '',
        weeksAgo > 0 ? ` Starts ${weeksAgo} week${weeksAgo === 1 ? '' : 's'} ago — lower the number of weeks to start now.` : ''),
      h('ol', { class: 'plan-preview' },
        structure.map(({ kind, race: r }, i) => {
          const monday = Store.addDays(start, 7 * i);
          return h('li', { style: `--week:${WEEK_TYPE_BY_ID[kind].color}`, title: `Week ${i + 1} · ${dayMonth(monday)}` + (r ? ` · ${r.name}` : '') },
            h('b', {}, `${i + 1}`),
            h('span', {}, kind === 'transition' ? 'Recovery' : WEEK_TYPE_BY_ID[kind].label),
            r && h('span', { class: 'flag-name' }, raceLabel(r)));
        })),
      clash && h('p', { class: 'plan-clash' }, `Overlaps plan “${clash.name}”. Change start, length or move that plan first.`),
      h('div', { class: 'actions' },
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', onclick: () => { planDraft = null; renderPlanForm(); } }, 'Cancel'),
        h('button', { type: 'button', class: 'primary', disabled: !!clash, onclick: () => {
          const plan = { id: Store.uid(), name: uniquePlanName(draft.name.trim() || 'Plan'), start: isoDate(start), weeks: structure.map((x) => x.week) };
          state.plans.push(plan);
          openPlans.add(plan.id);
          planDraft = null;
          renderPlanForm();
          commit();
        } }, 'Create plan')),
    ].filter(Boolean));
  }

  function uniquePlanName(name) {
    const taken = new Set(state.plans.map((p) => p.name));
    if (!taken.has(name)) return name;
    let i = 2;
    while (taken.has(`${name} ${i}`)) i++;
    return `${name} ${i}`;
  }

  const openPlans = new Set(); // plan ids whose week list is expanded in the dialog

  function renderPlans() {
    planCache = null;
    const sorted = [...state.plans].sort((a, b) => a.start.localeCompare(b.start));
    $('#planList').replaceChildren(
      ...(sorted.length
        ? sorted.map((plan) => {
            const start = parseDate(plan.start);
            const end = Store.addDays(start, 7 * plan.weeks.length - 1);
            const shift = (delta) => { if (movePlan(plan, delta)) commit(); };
            const weekRows = plan.weeks.map((week, i) => {
              const monday = Store.addDays(start, 7 * i);
              const tplSel = h('select', { 'aria-label': 'Template', onchange: (e) => { if (e.target.value) week.templateId = e.target.value; else delete week.templateId; commit(); } },
                h('option', { value: '' }, '— no template —'),
                state.templates.map((t) => h('option', { value: t.id }, t.name)));
              tplSel.value = week.templateId || '';
              const tpl = tplById(week.templateId) || null;
              const typeSel = h('select', { 'aria-label': 'Week type', onchange: (e) => { if (e.target.value) week.type = e.target.value; else delete week.type; commit(); } },
                h('option', { value: '' }, tpl ? `From template (${WEEK_TYPE_BY_ID[tpl.type].label})` : '— no type —'),
                WEEK_TYPES.map((t) => h('option', { value: t.id }, t.label)));
              typeSel.value = week.type || '';
              return h('li', { class: 'plan-week', style: `--week:${typeById(week.type || (tpl && tpl.type)).color}` },
                h('span', { class: 'plan-week-no' }, `${i + 1}`),
                h('span', { class: 'plan-week-date' }, `W${Store.isoWeek(monday).week} · ${dayMonth(monday)}`),
                tplSel,
                typeSel,
                h('button', { type: 'button', title: 'Open this week', onclick: () => { $('#plans').close(); openWeek(monday); } }, 'Open'),
                h('button', { type: 'button', class: 'danger', title: 'Remove this week from the plan', disabled: plan.weeks.length < 2,
                  onclick: () => { plan.weeks.splice(i, 1); commit(); } }, '×'));
            });
            const details = h('details', { class: 'plan-weeks', ontoggle: (e) => { if (e.target.open) openPlans.add(plan.id); else openPlans.delete(plan.id); } },
              h('summary', {}, `${plan.weeks.length} weeks · ${dayMonth(start)} – ${dayMonth(end)} ${end.getFullYear()}`),
              h('ol', {}, weekRows),
              h('button', { type: 'button', onclick: () => {
                if (overlapping(plan, start, plan.weeks.length + 1)) return alert('No room: the next week belongs to another plan.');
                plan.weeks.push({ ...plan.weeks[plan.weeks.length - 1] });
                commit();
              } }, 'Add week'));
            details.open = openPlans.has(plan.id);
            return h('li', { class: 'plan-row' },
              h('div', { class: 'plan-head' },
                h('input', { type: 'text', value: plan.name, maxlength: 60, 'aria-label': 'Plan name', onchange: (e) => { plan.name = e.target.value.trim() || 'Plan'; quietCommit(); } }),
                h('label', {}, 'Starts ',
                  dateField({ value: plan.start, label: 'Start (snaps to Monday)', title: 'YYYY/MM/DD — snaps to the Monday of that week',
                    onchange: (iso) => shift(dayDiff(Store.mondayOf(parseDate(iso)), start) / 7) })),
                h('button', { type: 'button', title: 'One week earlier', onclick: () => shift(-1) }, '← week'),
                h('button', { type: 'button', title: 'One week later', onclick: () => shift(1) }, 'week →'),
                h('button', { type: 'button', onclick: () => { $('#plans').close(); view = 'month'; monthCursor = monthOf(start); render(); } }, 'Show'),
                h('button', { type: 'button', class: 'danger', onclick: () => {
                  if (!confirm(`Delete plan “${plan.name}”? Sessions edited and done marks set inside the plan are deleted with it. Whatever was in those weeks before the plan shows again.`)) return;
                  safety(`Before deleting plan “${plan.name}”`);
                  state.plans = state.plans.filter((p) => p !== plan);
                  commit();
                } }, 'Delete')),
              details);
          })
        : [h('li', { class: 'empty' }, 'No plans yet. A plan is a block of weeks, any length, that you can move as one.')])
    );
  }

  function initPlans() {
    $('#plansBtn').addEventListener('click', () => {
      planDraft = null;
      renderPlanForm();
      renderPlans();
      $('#plans').showModal();
    });
    $('#planAdd').addEventListener('click', openPlanForm);
    $('#plansClose').addEventListener('click', () => $('#plans').close());
    $('#plans').addEventListener('close', () => render());

    // Month view: drag a plan by its handle to another week row.
    let planDrag = null;
    const rowAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const cell = el && el.closest('[data-monday]');
      return cell ? cell.dataset.monday : null;
    };
    const mark = (monday) => {
      for (const el of document.querySelectorAll('.plan-drop')) el.classList.remove('plan-drop');
      if (monday) for (const el of document.querySelectorAll(`[data-monday="${monday}"]`)) el.classList.add('plan-drop');
    };
    document.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.mplan');
      if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const plan = state.plans.find((p) => p.id === handle.dataset.plan);
      if (!plan) return;
      e.preventDefault();
      const row = handle.closest('[data-monday]');
      planDrag = { plan, from: row ? row.dataset.monday : plan.start, shelf: !row, moved: false, pointerId: e.pointerId, to: null };
      document.body.classList.add('dragging-on');
    });
    document.addEventListener('pointermove', (e) => {
      if (!planDrag || e.pointerId !== planDrag.pointerId) return;
      planDrag.moved = true;
      planDrag.to = rowAt(e.clientX, e.clientY);
      mark(planDrag.to && planDrag.to !== planDrag.from ? planDrag.to : null);
    });
    const finish = (e, apply) => {
      if (!planDrag || e.pointerId !== planDrag.pointerId) return;
      const d = planDrag;
      planDrag = null;
      mark(null);
      document.body.classList.remove('dragging-on');
      if (!apply) return;
      if (d.to && d.to !== d.from) {
        if (movePlan(d.plan, dayDiff(parseDate(d.to), parseDate(d.from)) / 7)) commit();
      } else if (d.shelf && !d.to) {
        // Plain click on a shelf chip: jump to the month the plan starts in.
        monthCursor = monthOf(parseDate(d.plan.start));
        render();
      }
    };
    document.addEventListener('pointerup', (e) => finish(e, true));
    document.addEventListener('pointercancel', (e) => finish(e, false));

    // Keep the time line current.
    setInterval(() => { if (!drag && !document.querySelector('dialog[open]')) placeNowLine(); }, 60000);
  }

  // ---------- header actions ----------
  function initHeader() {
    $('#palette').replaceChildren(
      ...SPORTS.map((s) => h('div', { class: 'chip', 'data-sport': s.id, style: `--c:${s.color}`, title: 'Drag onto a day' }, s.label))
    );

    const step = (dir) => {
      if (monthMode()) monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + dir, 1);
      else cursor = Store.addDays(cursor, 7 * dir);
      render();
    };
    $('#prev').addEventListener('click', () => step(-1));
    $('#next').addEventListener('click', () => step(1));
    $('#today').addEventListener('click', () => {
      cursor = Store.mondayOf(new Date());
      monthCursor = monthOf(cursor);
      render();
    });
    $('#viewWeek').addEventListener('click', () => { view = 'week'; render(); });
    $('#viewMonth').addEventListener('click', () => { view = 'month'; monthCursor = monthOf(cursor); render(); });

    fillSelect($('#weekType'), [['', '— none —'], ...WEEK_TYPES.map((t) => [t.id, t.label])]);
    fillSelect($('#tplType'), WEEK_TYPES.map((t) => [t.id, t.label]));

    $('#weekTpl').addEventListener('change', (e) => setWeekTemplate(viewKey(), e.target.value));
    $('#weekType').addEventListener('change', (e) => setWeekType(viewKey(), e.target.value));

    // Template editing banner
    $('#tplName').addEventListener('input', (e) => {
      tplById(editingTpl).name = e.target.value.trim() || 'Template';
      commit('tplName');
    });
    $('#tplType').addEventListener('change', (e) => {
      tplById(editingTpl).type = e.target.value;
      commit();
    });
    $('#tplDone').addEventListener('click', () => { editingTpl = null; render(); });
    $('#templates').addEventListener('click', openManager);

    $('#incOpt').addEventListener('change', (e) => {
      state.settings.includeOptional = e.target.checked;
      commit();
    });

    $('#resetWeek').addEventListener('click', () => {
      if (!confirm(currentTpl() ? 'Discard changes to this week and follow the template again?' : 'Remove all sessions from this week?')) return;
      write(viewKey(), 'activities', null);
      write(viewKey(), 'dismissed', null);
      write(viewKey(), 'status', null);
      commit();
    });

    $('#undo').addEventListener('click', undo);
    $('#redo').addEventListener('click', redo);
    $('#unmuteRules').addEventListener('click', () => {
      state.settings.mutedRules = [];
      commit();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (monthMode()) render(); }, 150);
    });

    $('#restoreDismissed').addEventListener('click', () => {
      write(viewKey(), 'dismissed', null);
      commit();
    });

    $('#export').addEventListener('click', () => {
      download(`training-plan-${dateStamp()}.json`, state);
    });

    $('#import').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const next = Store.normalize(await readJson(file));
      if (!next) return alert('This file is not a training plan backup.');
      if (!confirm('Replace everything (all templates and all weeks) with the backup file?')) return;
      safety('Before restoring a backup file');
      const rev = state.rev | 0;
      state = Store.upgrade(next);
      state.rev = Math.max(rev, state.rev | 0); // continue this browser's save numbering
      editingTpl = null;
      commit();
    });
  }

  initHeader();
  initEditor();
  initManager();
  initRaces();
  initStorage();
  initCollapse();
  initPlans();
  initDrag();
  render();
})();
