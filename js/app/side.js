// Side panels: week summary, goals, suggestions, shared tooltip, collapsing.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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
      h('label', { class: 'check goal-scale' },
        h('input', { type: 'checkbox', checked: prog.scaleSessions, disabled: !prog.enabled, onchange: (e) => { prog.scaleSessions = e.target.checked; commit(); } }),
        'Also grow the run, swim and bike sessions by the same factor'),
      h('p', { class: 'goal-note' }, 'Only weeks where this template is picked in the Template dropdown (or by a plan) count as consecutive. Sessions grow only in weeks that follow the template unedited.'));
    return;
  }

  const { tpl, goals, own, fromTemplate, step, factor, explicit } = weekGoals(cursor);
  if (goalsForWeekOpen) return renderWeekGoalForm(box, st, own, fromTemplate);
  const editBtn = tpl ? h('button', { type: 'button', class: 'link', onclick: () => { editingTpl = tpl.id; render(); } }, 'Edit goals') : null;

  // Count goals fall back to the guideline for the week type.
  const guide = GUIDELINES.byType[currentType().id] || GUIDELINES.byType.base;
  const fallback = { strengthSessions: [guide.strength, guide.strength], qualitySessions: guide.hard, restDays: [guide.rest, guide.rest] };
  const rows = GOALS.map((g) => {
    if (goals[g.id]) return { g, min: goals[g.id], max: goals[g.id], own: !!own[g.id] };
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
    ...rows.map(({ g, min, max, guideline, own: thisWeek }) => {
      const value = st[g.id];
      const met = value >= min && (g.id !== 'qualitySessions' || value <= max);
      const target = min === max ? fmtNum(max) : `${min}–${max}`;
      const done = doneStats && g.id !== 'restDays' ? doneStats[g.id] : null;
      return h('div', { class: 'goal-row' + (met ? ' met' : ''), style: `--c:${g.color}`, title: guideline ? 'No goal in the template: guideline for this week type' : null },
        h('span', {}, g.label, guideline ? h('small', {}, ' guideline') : thisWeek ? h('small', {}, ' this week') : null),
        h('span', { class: 'bar' },
          h('i', { style: `width:${Math.min(100, (value / max) * 100)}%` }),
          done != null && h('b', { style: `width:${Math.min(100, (done / max) * 100)}%` })),
        h('span', { class: 'nums' }, `${fmtNum(value)} / ${target} ${g.unit}` + (done != null ? ` · done ${fmtNum(done)}` : '')),
        h('span', { class: 'pct' }, g.count ? (met ? '✓' : '') : `${Math.round((value / max) * 100)}%`));
    }),
    h('p', { class: 'goal-note' }, note, anyStatus ? 'Darker part of a bar = completed. ' : '', editBtn, editBtn ? ' · ' : '',
      h('button', { type: 'button', class: 'link', onclick: () => { goalsForWeekOpen = true; render(); } }, 'Adjust for this week')));
}

// Goals for one week only, on top of (or without) the template's.
let goalsForWeekOpen = false;
function renderWeekGoalForm(box, st, own, fromTemplate) {
  const key = viewKey();
  const save = (next) => { setMeta(key, { goals: Object.keys(next).length ? next : null }); commit(); };
  $('#goalsBrief').textContent = 'this week';
  box.replaceChildren(
    ...GOALS.map((g) =>
      h('label', { class: 'goal-edit' },
        h('span', {}, g.label, g.hint ? h('small', {}, ` (${g.hint})`) : null),
        h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: own[g.id] ?? '',
          placeholder: fromTemplate[g.id] ? fmtNum(fromTemplate[g.id]) : g.count ? 'guideline' : 'no goal',
          onchange: (e) => {
            const next = { ...own };
            if (+e.target.value > 0) next[g.id] = +e.target.value;
            else delete next[g.id];
            save(next);
          } }),
        h('span', { class: 'unit' }, g.unit),
        h('span', { class: 'planned' }, `planned ${fmtNum(st[g.id])}`))),
    h('p', { class: 'goal-note' }, 'Filled fields apply to this week only; empty ones follow the template (shown in grey). ',
      Object.keys(own).length ? h('button', { type: 'button', class: 'link', onclick: () => save({}) }, 'Clear all') : '',
      Object.keys(own).length ? ' · ' : '',
      h('button', { type: 'button', class: 'link', onclick: () => { goalsForWeekOpen = false; render(); } }, 'Done')));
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
    [fmtDur(sum(acts, timeOf)) || '0', 'Total time'],
    [Math.round(sum(acts, (a) => a.elevationM)) + ' m', 'Elevation'],
  ];
  $('#tiles').replaceChildren(...tiles.map(([v, k, c]) => h('div', { class: 'tile' + (c ? ' sport' : ''), style: c ? `--c:${c}` : null }, h('div', { class: 'v' }, String(v)), h('div', { class: 'k' }, k))));

  const rows = SPORTS.map((sport) => {
    const mine = acts.filter((a) => a.sport === sport.id);
    return { sport, n: mine.length, min: sum(mine, timeOf), raw: sum(mine, (a) => a.durationMin), left: state.settings.noTimeSports.includes(sport.id), dist: sum(mine, (a) => a.distance), elev: sum(mine, (a) => a.elevationM) };
  }).filter((r) => r.n).sort((a, b) => b.min - a.min || b.n - a.n); // biggest first
  const totalMin = sum(acts, timeOf);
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
      const nums = [r.left ? `${fmtDur(r.raw)} (not counted)` : r.min && fmtDur(r.min), r.dist && `${fmtNum(r.dist)} ${r.sport.distUnit}`, r.elev && `↑${r.elev} m`].filter(Boolean).join(' · ');
      return h('div', { class: 'sport-row' + (pie ? ' no-bar' : '') + (r.left ? ' left-out' : ''), style: `--c:${r.sport.color}` },
        h('span', { class: 'sw' }),
        h('span', { class: 'name' }, r.sport.label, h('span', { class: 'count' }, ` ×${r.n}`)),
        !pie && h('span', { class: 'bar' }, h('i', { style: `width:${share(r)}%` })),
        h('span', { class: 'pct' }, `${Math.round(share(r))}%`),
        h('span', { class: 'nums' }, nums || '–'));
    }),
    timeFilter(rows)
  );
}

// Lets the user leave sports out of weekly time (total, share, time goal, load comparisons).
function timeFilter(rows) {
  const left = state.settings.noTimeSports;
  const toggle = (id) => {
    state.settings.noTimeSports = left.includes(id) ? left.filter((x) => x !== id) : [...left, id];
    commit();
  };
  const pick = h('select', { 'aria-label': 'Leave a sport out of weekly time', onchange: (e) => { if (e.target.value) toggle(e.target.value); } },
    h('option', { value: '' }, 'Leave out of time…'),
    rows.filter((r) => !r.left).map((r) => h('option', { value: r.sport.id }, r.sport.label)));
  return h('div', { class: 'time-filter' },
    left.map((id) => h('button', { type: 'button', class: 'left-chip', title: 'Count its time again', onclick: () => toggle(id) }, `${SPORT_BY_ID[id].label} not in time ×`)),
    pick);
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
  // Hovering a suggestion marks what it is about: the sessions, and the race where there is one.
  const setHighlight = (w, on) => {
    const marks = w.ids.map((id) => `.act[data-id="${id}"]`);
    if (w.raceId) marks.push(`.race-tag[data-race="${w.raceId}"]`);
    for (const selector of marks) {
      const el = document.querySelector(selector);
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
      h('li', { class: w.level, style: `--c:var(--cat-${w.category.toLowerCase()})`, onmouseenter: () => setHighlight(w, true), onmouseleave: () => setHighlight(w, false) },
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
// ---------- collapsible side panels ----------
// Summary breakdown and goals fold away so the suggestions stay on screen next to the calendar.
const COLLAPSE_KEY = 'fitnessplan.collapsed';
const collapsed = { summary: true, goals: true };
try { Object.assign(collapsed, JSON.parse(localStorage.getItem(COLLAPSE_KEY)) || {}); } catch (e) { /* preference only */ }

function applyCollapse() {
  for (const panel of document.querySelectorAll('[data-collapse]')) {
    const id = panel.dataset.collapse;
    const closed = !!collapsed[id] && !(id === 'goals' && (editingTpl || goalsForWeekOpen)); // goal forms are always open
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
