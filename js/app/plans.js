// Training plans: moving, plans dialog, new-plan form.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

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

// Structure and template choice live in js/planner.js (pure, unit-tested); these bind them to the state.
const templateForType = (type) => Planner.templateFor(type, state.templates);
const planStructure = (start, n, targetId) => Planner.structure({ start, weeks: n, targetId, races: state.races, templates: state.templates });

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

// Recompute a plan's week structure from the races now in the calendar. Edited sessions and done
// marks stay with their weeks; only template and type change.
function rebuildPlan(plan) {
  const start = parseDate(plan.start);
  const n = plan.weeks.length;
  const lastMonday = Store.addDays(start, 7 * (n - 1));
  const target = state.races
    .filter((r) => { const off = dayDiff(raceDate(r), lastMonday); return off >= 0 && off <= 6; })
    .sort((a, b) => a.priority.localeCompare(b.priority))[0];
  const next = planStructure(start, n, target ? target.id : '');
  const label = (week) => { const tpl = tplById(week.templateId); return tpl ? tpl.name : week.type ? typeById(week.type).label : 'empty'; };
  const changes = next.map((x, i) => ({ i, from: label(plan.weeks[i]), to: label(x.week) })).filter((c) => c.from !== c.to);
  if (!changes.length) return alert(`“${plan.name}” already matches the races in the calendar.`);
  const text = changes.map((c) => `Week ${c.i + 1}: ${c.from} → ${c.to}`).join('\n');
  if (!confirm(`Rebuild “${plan.name}” around the races now in the calendar?\n\n${text}\n\nSessions you edited and done marks stay as they are.`)) return;
  safety(`Before rebuilding plan “${plan.name}”`);
  next.forEach((x, i) => {
    const week = plan.weeks[i];
    delete week.templateId;
    delete week.type;
    Object.assign(week, x.week);
  });
  commit();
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
              h('button', { type: 'button', title: 'Recompute the week types from the races now in the calendar', onclick: () => rebuildPlan(plan) }, 'Rebuild'),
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
