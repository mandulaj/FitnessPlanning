// Rendering, drag and drop, editor dialog, summary and suggestions.

(function () {
  'use strict';

  let state = Store.load();
  let cursor = Store.mondayOf(new Date()); // Monday of the week shown
  let view = 'week'; // 'week' | 'month'
  let monthCursor = null; // first day of the month shown in month view
  let editingTpl = null; // id of the template being edited; null when a dated week is shown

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
  const weekMeta = (key) => state.weekMeta[key] || {};
  const weekTpl = (key) => tplById(weekMeta(key).templateId) || defaultTpl();
  const currentTpl = () => (editingTpl ? tplById(editingTpl) : weekTpl(Store.weekKey(cursor)));
  const currentType = () => WEEK_TYPE_BY_ID[(!editingTpl && weekMeta(Store.weekKey(cursor)).type) || currentTpl().type] || WEEK_TYPES[1];

  const weekList = (key) => state.weeks[key] || weekTpl(key).activities;
  const weekType = (key) => WEEK_TYPE_BY_ID[weekMeta(key).type || weekTpl(key).type] || WEEK_TYPES[1];
  const monthMode = () => view === 'month' && !editingTpl;
  // A week belongs to the month its Thursday falls in.
  const monthOf = (monday) => { const mid = Store.addDays(monday, 3); return new Date(mid.getFullYear(), mid.getMonth(), 1); };

  function setWeekTemplate(key, tplId) {
    const tpl = tplById(tplId);
    if (state.weeks[key] && !confirm(`Discard the changes made to this week and use template "${tpl.name}"?`)) return render();
    delete state.weeks[key];
    delete state.dismissed[key];
    // The week takes the theme of its new template.
    // Stored even for the default template: an explicit pick is what the goal progression counts.
    setMeta(key, { templateId: tpl.id, type: null });
    commit();
  }

  function setWeekType(key, typeId) {
    setMeta(key, { type: typeId === weekTpl(key).type ? null : typeId });
    commit();
  }

  // Goals for the week starting at `monday`: template goals, scaled when the template's progression is on.
  // Progression step = number of directly preceding weeks explicitly set to the same template.
  function weekGoals(monday) {
    const key = Store.weekKey(monday);
    const tpl = weekTpl(key);
    const explicit = weekMeta(key).templateId === tpl.id;
    let step = 0;
    if (tpl.progression.enabled && explicit) {
      for (let m = Store.addDays(monday, -7); step < 52 && weekMeta(Store.weekKey(m)).templateId === tpl.id; m = Store.addDays(m, -7)) step++;
    }
    const factor = Math.pow(1 + tpl.progression.pct / 100, step);
    const goals = {};
    for (const g of GOALS) if (tpl.goals[g.id]) goals[g.id] = step ? Math.round((tpl.goals[g.id] * factor) / g.round) * g.round : tpl.goals[g.id];
    return { tpl, goals, step, factor, explicit };
  }

  const viewKey = () => (editingTpl ? 'tpl:' + editingTpl : Store.weekKey(cursor));
  const isCustomWeek = () => !editingTpl && !!state.weeks[viewKey()];

  function viewList() {
    if (editingTpl) return tplById(editingTpl).activities;
    return state.weeks[viewKey()] || weekTpl(viewKey()).activities;
  }

  // List to mutate. A dated week becomes its own copy of its template on first change.
  function editList() {
    if (editingTpl) return tplById(editingTpl).activities;
    const key = viewKey();
    if (!state.weeks[key]) state.weeks[key] = Store.clone(weekTpl(key).activities);
    return state.weeks[key];
  }

  function setMeta(key, patch) {
    const meta = { ...weekMeta(key), ...patch };
    for (const k of Object.keys(meta)) if (meta[k] == null) delete meta[k];
    if (Object.keys(meta).length) state.weekMeta[key] = meta;
    else delete state.weekMeta[key];
  }

  function commit() {
    Store.save(state);
    render();
  }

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
    const month = monthMode();
    $('#month').hidden = !month;
    $('.palette').hidden = $('.layout').hidden = month;
    $('#viewWeek').classList.toggle('active', !month);
    $('#viewMonth').classList.toggle('active', month);
    $('#viewWeek').disabled = $('#viewMonth').disabled = !!editingTpl;
    if (month) {
      renderMonthHeader();
      renderMonth();
      if ($('#manager').open) renderManager();
      return;
    }
    const list = viewList();
    const dismissed = state.dismissed[viewKey()] || [];
    const allWarnings = Rules.check(counted(list), SPORT_BY_ID);
    const warnings = allWarnings.filter((w) => !dismissed.includes(w.key));

    renderHeader();
    renderGrid(list, warnings);
    renderSummary(list);
    renderGoals(list);
    renderWarnings(warnings, allWarnings.length - warnings.length);
    if ($('#manager').open) renderManager();
  }

  function renderHeader() {
    const { week } = Store.isoWeek(cursor);
    const sunday = Store.addDays(cursor, 6);
    const tpl = currentTpl();
    const type = currentType();
    document.body.style.setProperty('--week', type.color);

    $('#weekLabel').textContent = editingTpl ? `Template: ${tpl.name}` : `Week ${week} · ${dayMonth(cursor)} – ${dayMonth(sunday)} ${sunday.getFullYear()}`;
    $('#weekStatus').textContent = editingTpl ? `${type.label} week` : `${type.label} week · ${isCustomWeek() ? 'customised from' : 'follows'} ${tpl.name}`;
    for (const id of ['prev', 'next', 'today']) $('#' + id).disabled = !!editingTpl;

    $('#weekPick').hidden = !!editingTpl;
    fillSelect($('#weekTpl'), state.templates.map((t) => [t.id, t.name + (t.id === state.defaultTemplateId ? ' (default)' : '')]));
    $('#weekTpl').value = tpl.id;
    $('#weekType').value = type.id;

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

  function weekStats(list) {
    const acts = counted(list);
    const sum = (arr, f) => arr.reduce((t, a) => t + (f(a) || 0), 0);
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

    if (editingTpl) {
      const tpl = tplById(editingTpl);
      const rows = GOALS.map((g) =>
        h('label', { class: 'goal-edit' },
          h('span', {}, g.label, g.hint ? h('small', {}, ` (${g.hint})`) : null),
          h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: tpl.goals[g.id] ?? '', placeholder: 'no goal',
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
    const active = GOALS.filter((g) => goals[g.id]);
    const editBtn = h('button', { type: 'button', class: 'link', onclick: () => { editingTpl = tpl.id; render(); } }, active.length ? 'Edit goals' : 'Set goals');
    if (!active.length) return box.replaceChildren(h('p', { class: 'goal-note' }, `Template “${tpl.name}” has no goals. `, editBtn));

    let note = `From template “${tpl.name}”. `;
    if (step) note = `Week ${step + 1} in a row on “${tpl.name}”: goals +${Math.round((factor - 1) * 100)}%. `;
    else if (tpl.progression.enabled && !explicit) note += 'Pick the template for this week to count it in the progression. ';
    else if (tpl.progression.enabled) note += `Progression +${tpl.progression.pct}% per week starts here. `;

    box.replaceChildren(
      ...active.map((g) => {
        const ratio = st[g.id] / goals[g.id];
        return h('div', { class: 'goal-row' + (ratio >= 1 ? ' met' : ''), style: `--c:${g.color}` },
          h('span', {}, g.label),
          h('span', { class: 'bar' }, h('i', { style: `width:${Math.min(100, ratio * 100)}%` })),
          h('span', { class: 'nums' }, `${fmtNum(st[g.id])} / ${fmtNum(goals[g.id])} ${g.unit}`),
          h('span', { class: 'pct' }, `${Math.round(ratio * 100)}%`));
      }),
      h('p', { class: 'goal-note' }, note, editBtn));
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

      const tplSel = h('select', { 'aria-label': 'Template', onchange: (e) => setWeekTemplate(key, e.target.value) },
        state.templates.map((t) => h('option', { value: t.id }, t.name)));
      tplSel.value = tpl.id;
      const typeSel = h('select', { 'aria-label': 'Week type', onchange: (e) => setWeekType(key, e.target.value) },
        WEEK_TYPES.map((t) => h('option', { value: t.id }, t.label)));
      typeSel.value = type.id;

      kids.push(
        h('div', { class: 'mweek' + lastRow, style: `--week:${type.color}` },
          h('button', { type: 'button', class: 'mweek-open', title: 'Open this week', onclick: open },
            h('strong', {}, `Week ${Store.isoWeek(monday).week}`),
            h('span', {}, `${dayMonth(monday)} – ${dayMonth(Store.addDays(monday, 6))}`)),
          typeSel,
          tplSel,
          state.weeks[key] && h('span', { class: 'mweek-note' }, 'customised'))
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
            },
            h('div', { class: 'mdate' }, String(date.getDate())),
            h('div', { class: 'msessions' },
              acts.filter((a) => a.sport !== 'rest').map((a) => {
                const sport = SPORT_BY_ID[a.sport];
                return h('div', { class: 'mact' + (a.optional ? ' optional' : '') + (a.intensity === 'hard' ? ' hard' : ''), style: `--c:${sport.color}`, title: [a.title || sport.label, metaLine(a)].filter(Boolean).join(' · ') },
                  a.title || sport.label);
              })),
            h('div', { class: 'mload' + (load.rest ? ' rest' : ''), style: load.rest ? null : `background:${load.background};color:${load.ink}` },
              minutes ? fmtDur(minutes) : load.rest ? 'Rest' : `${scored.length}×`))
        );
      }

      const st = weekStats(list);
      for (const k of Object.keys(total)) total[k] += st[k];
      const hints = Rules.check(counted(list), SPORT_BY_ID).filter((x) => !(state.dismissed[key] || []).includes(x.key));
      kids.push(
        h('div', { class: 'mtotal last-col' + lastRow, style: `--week:${type.color}` },
          h('strong', {}, fmtDur(st.minutes) || '0'),
          h('span', { class: 'mbar' }, h('i', { style: `width:${(st.minutes / maxMinutes) * 100}%` })),
          h('span', {}, `${st.sessions} sessions · ${st.hard} hard`),
          statLines(st, weekGoals(monday).goals).map((line) => h('span', {}, line)),
          hints.length ? h('span', { class: 'mhints', title: hints.map((x) => x.message).join('\n') }, `${hints.length} suggestion${hints.length > 1 ? 's' : ''}`) : null)
      );
    });

    $('#monthGrid').replaceChildren(...kids);
    $('#monthTotalTitle').textContent = `Total of the ${weeks.length} weeks shown`;
    const tiles = [
      [fmtDur(total.minutes) || '0', 'Total time'],
      [fmtDur(Math.round(total.minutes / weeks.length)) || '0', 'Per week'],
      [total.sessions, 'Sessions'],
      [total.hard, 'Hard'],
      [fmtNum(total.runKm) + ' km', 'Run'],
      [Math.round(total.swimM) + ' m', 'Swim'],
      [fmtNum(total.bikeKm) + ' km', 'Bike'],
      [Math.round(total.elev) + ' m', 'Elevation'],
    ];
    $('#monthTiles').replaceChildren(...tiles.map(([v, k]) => h('div', { class: 'tile' }, h('div', { class: 'v' }, String(v)), h('div', { class: 'k' }, k))));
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
          !editingTpl && h('span', { class: 'ddate' }, dayMonth(Store.addDays(cursor, d))))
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
  }

  function actBox(a, flagMessages) {
    const sport = SPORT_BY_ID[a.sport];
    const level = INTENSITIES.indexOf(a.intensity) + 1;
    const meta = metaLine(a);
    const tooltip = [a.title ? sport.label : '', a.notes, ...(flagMessages || [])].filter(Boolean).join('\n');
    return h('div', {
        class: 'act' + (a.optional ? ' optional' : '') + (a.sport === 'rest' ? ' rest' : ''),
        'data-id': a.id,
        style: `--c:${sport.color}`,
        tabindex: 0,
        role: 'button',
        title: tooltip || null,
      },
      h('div', { class: 'act-top' },
        h('span', { class: 'act-title' }, a.title || sport.label),
        flagMessages && h('span', { class: 'flag', 'aria-label': 'Has suggestion' }, '!'),
        a.sport !== 'rest' &&
          h('span', { class: 'meter ' + a.intensity, 'aria-label': a.intensity },
            [1, 2, 3].map((i) => h('i', { class: i <= level ? 'on' : '' })))),
      meta && h('div', { class: 'act-meta' }, meta));
  }

  function renderSummary(list) {
    const acts = counted(list);
    const sum = (arr, f) => arr.reduce((t, a) => t + (f(a) || 0), 0);
    const inGroup = (g) => acts.filter((a) => SPORT_BY_ID[a.sport].group === g);

    const tiles = [
      [fmtDur(sum(acts, (a) => a.durationMin)) || '0', 'Total time'],
      [acts.length, 'Sessions'],
      [acts.filter((a) => a.intensity === 'hard').length, 'Hard'],
      [fmtNum(sum(inGroup('run'), (a) => a.distance)) + ' km', 'Run'],
      [Math.round(sum(inGroup('swim'), (a) => a.distance)) + ' m', 'Swim'],
      [fmtNum(sum(inGroup('bike'), (a) => a.distance)) + ' km', 'Bike'],
      [Math.round(sum(acts, (a) => a.elevationM)) + ' m', 'Elevation'],
    ];
    $('#tiles').replaceChildren(...tiles.map(([v, k]) => h('div', { class: 'tile' }, h('div', { class: 'v' }, String(v)), h('div', { class: 'k' }, k))));

    const rows = SPORTS.map((sport) => {
      const mine = acts.filter((a) => a.sport === sport.id);
      return { sport, n: mine.length, min: sum(mine, (a) => a.durationMin), dist: sum(mine, (a) => a.distance), elev: sum(mine, (a) => a.elevationM) };
    }).filter((r) => r.n);
    const maxMin = Math.max(1, ...rows.map((r) => r.min));

    $('#bySport').replaceChildren(
      ...(rows.length
        ? rows.map((r) => {
            const nums = [r.min && fmtDur(r.min), r.dist && `${fmtNum(r.dist)} ${r.sport.distUnit}`, r.elev && `↑${r.elev} m`].filter(Boolean).join(' · ');
            return h('div', { class: 'sport-row', style: `--c:${r.sport.color}` },
              h('span', { class: 'sw' }),
              h('span', {}, r.sport.label, h('span', { class: 'count' }, ` ×${r.n}`)),
              h('span', { class: 'bar' }, h('i', { style: `width:${(r.min / maxMin) * 100}%` })),
              h('span', { class: 'nums' }, nums || '–'));
          })
        : [h('div', { class: 'empty' }, 'No sessions planned.')])
    );
  }

  function renderWarnings(warnings, dismissedCount) {
    const key = viewKey();
    const setHighlight = (ids, on) => {
      for (const id of ids) {
        const el = document.querySelector(`.act[data-id="${id}"]`);
        if (el) el.classList.toggle('hl', on);
      }
    };
    $('#warnings').replaceChildren(
      ...(warnings.length
        ? warnings.map((w) =>
            h('li', { onmouseenter: () => setHighlight(w.ids, true), onmouseleave: () => setHighlight(w.ids, false) },
              h('span', {}, w.message),
              h('button', {
                type: 'button',
                'aria-label': 'Dismiss',
                title: 'Dismiss for this week',
                onclick: () => {
                  (state.dismissed[key] = state.dismissed[key] || []).push(w.key);
                  commit();
                },
              }, '×')))
        : [h('li', { class: 'ok' }, h('span', {}, 'Nothing to flag.'))])
    );
    const restore = $('#restoreDismissed');
    restore.hidden = !dismissedCount;
    restore.textContent = `Show ${dismissedCount} dismissed`;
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
      time: $('#f-time').value || undefined,
      optional: $('#f-optional').checked || undefined,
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
    const boxes = [...cell.querySelectorAll('.act:not(.dragging)')];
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
      const src = e.target.closest('.act, .chip');
      if (!src || src.closest('dialog') || src.classList.contains('ghost')) return;
      drag = {
        src,
        kind: src.classList.contains('chip') ? 'new' : 'move',
        id: src.dataset.id,
        sport: src.dataset.sport,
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
      moveDrag();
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
    return Object.values(state.weekMeta).filter((m) => m.templateId === id).length;
  }

  function deleteTemplate(tpl) {
    const used = weeksUsing(tpl.id);
    const note = used ? ` ${used} week(s) using it go back to the default template (weeks you already customised keep their sessions).` : '';
    if (!confirm(`Delete template "${tpl.name}"?${note}`)) return;
    state.templates = state.templates.filter((t) => t !== tpl);
    if (state.defaultTemplateId === tpl.id) state.defaultTemplateId = state.templates[0].id;
    for (const key of Object.keys(state.weekMeta)) if (state.weekMeta[key].templateId === tpl.id) setMeta(key, { templateId: null });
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
            onchange: (e) => { tpl.name = e.target.value.trim() || 'Template'; Store.save(state); renderHeader(); } }),
          typeSel,
          h('label', { class: 'check', title: 'Weeks without a chosen template use the default' },
            h('input', { type: 'radio', name: 'defaultTpl', checked: tpl.id === state.defaultTemplateId,
              onchange: () => { state.defaultTemplateId = tpl.id; commit(); } }),
            'Default'),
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

    fillSelect($('#weekType'), WEEK_TYPES.map((t) => [t.id, t.label]));
    fillSelect($('#tplType'), WEEK_TYPES.map((t) => [t.id, t.label]));

    $('#weekTpl').addEventListener('change', (e) => setWeekTemplate(viewKey(), e.target.value));
    $('#weekType').addEventListener('change', (e) => setWeekType(viewKey(), e.target.value));

    // Template editing banner
    $('#tplName').addEventListener('input', (e) => {
      tplById(editingTpl).name = e.target.value.trim() || 'Template';
      commit();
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
      if (!confirm('Discard changes to this week and follow the template again?')) return;
      delete state.weeks[viewKey()];
      delete state.dismissed[viewKey()];
      commit();
    });

    $('#restoreDismissed').addEventListener('click', () => {
      delete state.dismissed[viewKey()];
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
      state = next;
      editingTpl = null;
      commit();
    });
  }

  initHeader();
  initEditor();
  initManager();
  initDrag();
  render();
})();
