// Week view: grid, session boxes, day-load colours, editor dialog, drag and drop.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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
        !editingTpl && racesOn(Store.addDays(cursor, d)).map((r) => h('span', { class: 'race-tag', 'data-race': r.id, style: `--c:${raceCat(r).color}`, title: raceTitle(r) }, raceLabel(r))))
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
