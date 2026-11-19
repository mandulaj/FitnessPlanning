// Month view: week rows, plan shelf, load trend wiring.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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
  $('#weekPick').hidden = $('#resetWeek').hidden = $('#banner').hidden = $('#hiddenNote').hidden = true;
  $('#copyWeek').disabled = $('#pasteWeek').disabled = true;
  $('#incOpt').checked = state.settings.includeOptional;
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
    const open = () => { if (!monthDragJustEnded) openWeek(monday); };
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
        read(key, 'activities') && h('span', { class: 'mweek-note' }, tpl ? 'customised' : 'own sessions'),
        hiddenUnder(key) && h('span', { class: 'mweek-note hidden-note', title: 'Set by hand before the plan covered this week. Shows again when the plan moves away.' }, `hides: ${hiddenUnder(key)}`))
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
            'data-day': d,
          },
          h('div', { class: 'mdate' }, String(date.getDate())),
          racesOn(date).map((r) => h('div', { class: 'mrace', style: `--c:${raceCat(r).color}`, title: raceTitle(r) }, raceLabel(r))),
          h('div', { class: 'msessions' },
            acts.filter((a) => a.sport !== 'rest').map((a) => {
              const sport = SPORT_BY_ID[a.sport];
              const s = status[a.id];
              return h('div', { class: 'mact' + (a.optional ? ' optional' : '') + (a.intensity === 'hard' ? ' hard' : '') + (s ? ' st-' + s : '') + (a.locked ? ' locked' : ''), 'data-id': a.id, style: `--c:${sport.color}`, title: [a.title || sport.label, metaLine(a), s && STATUS_LABEL[s]].filter(Boolean).join(' · ') },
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

// ---------- month view: drag a session to another day or week ----------
let monthDrag = null;
let monthDragJustEnded = false;

function initMonthDrag() {
  const clear = () => { for (const el of document.querySelectorAll('.mdrop')) el.classList.remove('mdrop'); };
  const end = () => {
    const d = monthDrag;
    monthDrag = null;
    if (!d) return null;
    clearTimeout(d.timer);
    if (d.ghost) d.ghost.remove();
    d.src.classList.remove('dragging');
    document.body.classList.remove('dragging-on');
    clear();
    return d;
  };
  const start = () => {
    const d = monthDrag;
    if (d.src.classList.contains('locked')) {
      end();
      d.src.classList.add('shake');
      setTimeout(() => d.src.classList.remove('shake'), 400);
      return;
    }
    const rect = d.src.getBoundingClientRect();
    d.active = true;
    d.dx = d.x0 - rect.left;
    d.dy = d.y0 - rect.top;
    d.ghost = d.src.cloneNode(true);
    d.ghost.classList.add('ghost');
    d.ghost.style.width = rect.width + 'px';
    document.body.append(d.ghost);
    document.body.classList.add('dragging-on');
    d.src.classList.add('dragging');
  };
  const move = () => {
    const d = monthDrag;
    d.ghost.style.left = d.x - d.dx + 'px';
    d.ghost.style.top = d.y - d.dy + 'px';
    const under = document.elementFromPoint(d.x, d.y);
    const cell = under && under.closest('.mday');
    clear();
    d.cell = cell || null;
    if (cell) cell.classList.add('mdrop');
  };

  document.addEventListener('pointerdown', (e) => {
    const src = e.target.closest('.mact');
    if (!src || monthDrag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    monthDrag = { src, id: src.dataset.id, from: src.closest('.mday'), pointerId: e.pointerId, touch: e.pointerType !== 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false };
    if (monthDrag.touch) monthDrag.timer = setTimeout(() => monthDrag && start(), LONG_PRESS_MS);
  });
  document.addEventListener('pointermove', (e) => {
    if (!monthDrag || e.pointerId !== monthDrag.pointerId) return;
    monthDrag.x = e.clientX;
    monthDrag.y = e.clientY;
    if (!monthDrag.active) {
      const dist = Math.hypot(monthDrag.x - monthDrag.x0, monthDrag.y - monthDrag.y0);
      if (monthDrag.touch) { if (dist > TOUCH_SLOP) end(); }
      else if (dist > MOUSE_THRESHOLD) start();
      return;
    }
    move();
  });
  document.addEventListener('pointerup', (e) => {
    if (!monthDrag || e.pointerId !== monthDrag.pointerId) return;
    const d = end();
    if (!d.active) return; // plain click: the day cell opens its week
    // The click that follows a drag must not open a week (day cells check this flag).
    monthDragJustEnded = true;
    setTimeout(() => { monthDragJustEnded = false; }, 0);
    if (!d.cell) return;
    const fromKey = Store.weekKey(parseDate(d.from.dataset.monday));
    const toKey = Store.weekKey(parseDate(d.cell.dataset.monday));
    if (moveSessionTo(fromKey, d.id, toKey, +d.cell.dataset.day)) commit();
  });
  document.addEventListener('pointercancel', (e) => { if (monthDrag && e.pointerId === monthDrag.pointerId) end(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && monthDrag) end(); });
  document.addEventListener('touchmove', (e) => { if (monthDrag && monthDrag.active && e.cancelable) e.preventDefault(); }, { passive: false });
}
