// Storage status chip, warning banner, storage and history dialog, sync with linked file and other tabs.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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
    undoLog.undo.length = undoLog.redo.length = 0;
    undoLog.last = snap();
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
  to.push(undoLog.last);
  undoLog.last = from.pop();
  undoLog.tag = null;
  const rev = state.rev;
  state = JSON.parse(undoLog.last);
  state.rev = rev;
  planCache = null;
  if (editingTpl && !tplById(editingTpl)) editingTpl = null;
  persist();
  render();
}
const undo = () => timeTravel(undoLog.undo, undoLog.redo);
const redo = () => timeTravel(undoLog.redo, undoLog.undo);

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
