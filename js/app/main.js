// Header actions and start-up. Loaded last.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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
