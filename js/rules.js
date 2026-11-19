// Soft planning suggestions. Pure functions, no DOM. Thresholds live in guidelines.js.
//
// Rules.check(ctx) -> [{ key, rule, category, level: 'hint' | 'warn', ids, message, source }]
//
// ctx = {
//   acts,        // sessions that count this week (optional ones already filtered as the user chose)
//   sportById,
//   type,        // week type id ('base', 'build', ...)
//   typeLabel,
//   goals,       // { goalId: value } from the week's template (already scaled by progression)
//   stats,       // weekly totals: hours, runKm, swimM, bikeKm, elevM, ...
//   previous,    // [{ type, stats, planned }] newest first, up to 4 weeks back
//   planned,     // true when the user picked a template for this week or edited it
//   races,       // [{ id, name, priority: 'A'|'B'|'C', offset }] offset = days from this week's Monday
// }

const Rules = (function () {
  const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const SLOTS_PER_DAY = 6;
  const CATEGORIES = ['Goals', 'Volume', 'Intensity', 'Recovery', 'Balance', 'Race'];

  const pct = (x) => Math.round(x * 100) + '%';
  const num = (x) => String(Math.round(x * 10) / 10);
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

  function check(ctx) {
    const G = GUIDELINES;
    const sportById = ctx.sportById;
    const name = (a) => a.title || (sportById[a.sport] && sportById[a.sport].label) || a.sport;
    const group = (a) => sportById[a.sport] && sportById[a.sport].group;
    const slot = (a) => a.day * SLOTS_PER_DAY + a.segment;
    const bySlot = (a, b) => slot(a) - slot(b) || (a.order || 0) - (b.order || 0);

    const out = [];
    const seen = new Set();
    // `extra` tells apart several warnings of one rule: a goal id, or the race the warning is about.
    const add = (rule, category, level, ids, message, source, extra) => {
      const race = extra && typeof extra === 'object' ? extra : null;
      const tag = race ? race.name : extra;
      const key = rule + ':' + (tag ? tag + ':' : '') + [...ids].sort().join(',');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, rule, category, level, ids, raceId: race ? race.id : undefined, message, source: G.sources[source] || '', links: (G.links && G.links[source]) || [] });
    };

    const real = (ctx.acts || []).filter((a) => a.sport !== 'rest').sort(bySlot);
    const hard = real.filter((a) => a.intensity === 'hard');
    const stats = ctx.stats || {};
    const goals = ctx.goals || {};
    const previous = ctx.previous || [];
    const races = ctx.races || [];
    const type = ctx.type || 'base';
    const typeLabel = ctx.typeLabel || type;
    const byType = G.byType[type] || G.byType.base;
    const racesThisWeek = races.filter((r) => r.offset >= 0 && r.offset <= 6);

    // ---------- Goals ----------
    if (typeof GOALS !== 'undefined') {
      for (const g of GOALS) {
        if (g.count || !goals[g.id]) continue;
        const ratio = (stats[g.id] || 0) / goals[g.id];
        const text = `${g.label}: ${num(stats[g.id] || 0)} ${g.unit} planned, goal ${num(goals[g.id])} ${g.unit} (${pct(ratio)})`;
        if (ratio < G.goalUnder) add('goal-under', 'Goals', ratio < 0.7 ? 'warn' : 'hint', [], `Under goal — ${text}.`, 'goal', g.id);
        else if (ratio > G.goalOver) add('goal-over', 'Goals', ratio > 1.3 ? 'warn' : 'hint', [], `Over goal — ${text}.`, 'goal', g.id);
      }
    }

    if (real.length) {
      // ---------- Intensity ----------
      const explicitHard = goals.qualitySessions;
      const [minHard, maxHard] = explicitHard ? [explicitHard, explicitHard] : byType.hard;
      const range = minHard === maxHard ? String(minHard) : `${minHard}–${maxHard}`;
      const basis = explicitHard ? 'template goal' : `guideline for a ${typeLabel} week`;
      if (hard.length > maxHard) {
        add('hard-count-high', 'Intensity', hard.length > maxHard + 1 ? 'warn' : 'hint', hard.map((a) => a.id), `${hard.length} hard sessions; ${basis} is ${range}.`, 'hardRange');
      } else if (hard.length < minHard) {
        add('hard-count-low', 'Intensity', 'hint', [], `Only ${hard.length} hard session${hard.length === 1 ? '' : 's'}; ${basis} is ${range}.`, 'hardRange');
      }

      // Race weeks are short on sessions, so a couple of sharp ones dominate the share: skip.
      if (type !== 'race' && real.length >= G.hardShare.minSessions && hard.length / real.length > G.hardShare.max) {
        add('hard-share', 'Intensity', 'hint', hard.map((a) => a.id), `${pct(hard.length / real.length)} of sessions are hard (${hard.length} of ${real.length}); about 20% is typical.`, 'intensity');
      }

      const runs = real.filter((a) => group(a) === 'run');
      if ((type === 'build' || type === 'peak') && runs.length && !runs.some((a) => a.intensity === 'hard')) {
        add('no-quality-run', 'Intensity', 'hint', [], `No hard run (intervals, tempo) in a ${typeLabel} week.`, 'hardRange');
      }

      // ---------- Recovery ----------
      for (let i = 0; i < hard.length - 1; i++) {
        const a = hard[i];
        const b = hard[i + 1];
        if (b.day === a.day) {
          add('same-day-hard', 'Recovery', 'hint', [a.id, b.id], `Two hard sessions on ${DAY[a.day]}: ${name(a)} and ${name(b)}.`, 'recovery');
        } else if (b.day === a.day + 1) {
          const tight = slot(b) - slot(a) <= G.shortGapSlots;
          add('back-to-back-hard', 'Recovery', tight ? 'warn' : 'hint', [a.id, b.id],
            `Hard sessions back-to-back: ${DAY[a.day]} ${name(a)}, then ${DAY[b.day]} ${name(b)}` + (tight ? ' with only a night between.' : '.'), 'recovery');
        }
      }

      for (let d = 0; d + G.cluster.days <= 7; d++) {
        const w = hard.filter((a) => a.day >= d && a.day < d + G.cluster.days);
        if (w.length >= G.cluster.count) {
          add('hard-cluster', 'Recovery', 'warn', w.map((a) => a.id), `${w.length} hard sessions in ${G.cluster.days} days (${DAY[d]}–${DAY[d + G.cluster.days - 1]}).`, 'recovery');
        }
      }

      const loadedDays = new Set(real.filter((a) => a.intensity !== 'easy').map((a) => a.day));
      const restDays = 7 - loadedDays.size;
      const restTarget = goals.restDays || byType.rest;
      if (restDays < restTarget) {
        add('rest-days', 'Recovery', restDays === 0 ? 'warn' : 'hint', [],
          restDays === 0 ? `No rest or easy-only day this week; ${goals.restDays ? 'goal' : 'guideline'} is ${restTarget}.` : `${restDays} rest or easy-only day${restDays === 1 ? '' : 's'}; ${goals.restDays ? 'goal' : `guideline for a ${typeLabel} week`} is ${restTarget}.`, 'rest');
      }

      // Long easy sessions (recovery ride, easy ski tour) are fine after a hard day.
      for (const long of real.filter((a) => (a.durationMin || 0) >= G.longMin && a.intensity !== 'easy')) {
        for (const h of hard.filter((a) => a.day === long.day - 1)) {
          add('hard-before-long', 'Recovery', 'hint', [h.id, long.id], `Long session ${name(long)} on ${DAY[long.day]} comes the day after hard ${name(h)}.`, 'recovery');
        }
      }

      for (const late of real.filter((a) => a.segment === SLOTS_PER_DAY - 1)) {
        for (const early of real.filter((a) => a.segment === 0 && a.day === late.day + 1)) {
          add('short-night', 'Recovery', 'hint', [late.id, early.id], `${name(late)} late on ${DAY[late.day]}, then ${name(early)} early on ${DAY[early.day]} — short night.`, 'recovery');
        }
      }

      for (let d = 0; d < 7; d++) {
        const day = real.filter((a) => a.day === d);
        if (day.length > G.maxPerDay) add('busy-day', 'Recovery', 'hint', day.map((a) => a.id), `${day.length} sessions on ${DAY[d]}.`, 'recovery');
      }

      // ---------- Balance ----------
      const strengthAll = real.filter((a) => a.sport === 'strength');
      const strengthTarget = goals.strengthSessions || byType.strength;
      if (strengthAll.length < strengthTarget) {
        add('strength-count', 'Balance', 'hint', [],
          `${strengthAll.length} strength session${strengthAll.length === 1 ? '' : 's'}; ${goals.strengthSessions ? 'goal' : `guideline for a ${typeLabel} week`} is ${strengthTarget}.`, 'strength');
      }

      const strength = strengthAll.filter((a) => a.intensity !== 'easy');
      const keyRuns = runs.filter((a) => a.intensity === 'hard' || (a.durationMin || 0) >= G.longRunMin);
      for (const s of strength) {
        for (const r of keyRuns) {
          const sameDayLater = r.day === s.day && slot(r) > slot(s);
          if (sameDayLater || r.day === s.day + 1) {
            add('strength-before-run', 'Balance', 'hint', [s.id, r.id], `${name(s)} on ${DAY[s.day]} sits shortly before ${name(r)} on ${DAY[r.day]} — legs may be tired.`, 'recovery');
          }
        }
      }

      // ---------- Volume ----------
      const runKm = stats.runKm || 0;
      const longest = runs.reduce((best, a) => ((a.distance || 0) > (best ? best.distance || 0 : 0) ? a : best), null);
      // Not in race weeks: the race itself is the long run.
      if (longest && type !== 'race' && !racesThisWeek.length && runKm >= G.longRun.minWeekKm && longest.distance / runKm > G.longRun.share) {
        add('long-run-share', 'Volume', 'hint', [longest.id], `${name(longest)} is ${pct(longest.distance / runKm)} of the week's run distance (${num(longest.distance)} of ${num(runKm)} km); around 25–30% is the usual ceiling.`, 'longRun');
      }
    }

    // Volume against earlier weeks. Race and transition weeks are meant to be light.
    const recent = previous.slice(0, 3);
    if (recent.length && !racesThisWeek.length) {
      const ramp = (label, id, unit, min) => {
        const peak = Math.max(...recent.map((p) => p.stats[id] || 0));
        const now = stats[id] || 0;
        if (peak < min || now <= peak) return;
        const up = now / peak - 1;
        if (up > G.ramp.hint) {
          add('ramp', 'Volume', up > G.ramp.warn ? 'warn' : 'hint', [], `${label} up ${pct(up)} on the biggest of the last ${recent.length} weeks (${num(peak)} → ${num(now)} ${unit}).`, 'ramp', id);
        }
      };
      ramp('Total time', 'hours', 'h', G.ramp.minHours);
      ramp('Run distance', 'runKm', 'km', G.ramp.minRunKm);

      const avg = mean(recent.map((p) => p.stats.hours || 0));
      if (recent.length >= 2 && avg >= G.ramp.minHours && G.underwork.types.includes(type) && (stats.hours || 0) < avg * G.underwork.ratio) {
        add('underwork', 'Volume', 'hint', [], `Total time ${pct(1 - stats.hours / avg)} below the last ${recent.length} weeks (${num(stats.hours || 0)} vs ${num(avg)} h).`, 'underwork');
      }
    }

    // No lighter week for a while. Only for weeks the user actually planned, otherwise every
    // untouched week following the default template would be flagged.
    const run = [{ type, stats, planned: ctx.planned }, ...previous].slice(0, G.downWeek.weeks);
    if (!racesThisWeek.length && run.length === G.downWeek.weeks && run.every((w) => w.planned && w.type !== 'race' && w.type !== 'transition')) {
      const hours = run.map((w) => w.stats.hours || 0);
      const peak = Math.max(...hours);
      if (peak >= G.ramp.minHours && hours.every((h) => h >= peak * (1 - G.downWeek.drop))) {
        add('no-down-week', 'Volume', 'hint', [], `${G.downWeek.weeks} weeks in a row at similar load (${hours.map(num).reverse().join(', ')} h). Consider a lighter week.`, 'downWeek');
      }
    }

    // ---------- Race ----------
    for (const race of races) {
      const important = race.priority === 'A' || race.priority === 'B';
      const inWeek = race.offset >= 0 && race.offset <= 6;

      if (inWeek && important && type !== 'race') {
        add('race-week-type', 'Race', 'hint', [], `${race.priority} race ${race.name} is on ${DAY[race.offset]}, but this is a ${typeLabel} week.`, 'race', race);
      }

      if (important) {
        const before = (a) => race.offset - a.day >= 1 && race.offset - a.day <= G.preRaceDays;
        const heavy = real.filter((a) => before(a) && (a.intensity === 'hard' || (a.durationMin || 0) >= G.longMin));
        if (heavy.length) {
          add('pre-race-hard', 'Race', 'warn', heavy.map((a) => a.id), `Hard or long session within ${G.preRaceDays} days of ${race.name}: ${heavy.map((a) => `${DAY[a.day]} ${name(a)}`).join(', ')}.`, 'race', race);
        }
        const lifting = real.filter((a) => before(a) && a.sport === 'strength' && a.intensity !== 'easy');
        if (lifting.length) {
          add('pre-race-strength', 'Race', 'hint', lifting.map((a) => a.id), `Strength session within ${G.preRaceDays} days of ${race.name}: ${lifting.map((a) => `${DAY[a.day]} ${name(a)}`).join(', ')}.`, 'race', race);
        }
      }

      // Taper: volume on the days before the race against the same share of recent weeks.
      if (inWeek && race.priority === 'A' && race.offset >= 2 && recent.length >= 2) {
        const avg = mean(recent.map((p) => p.stats.hours || 0));
        const expected = avg * (race.offset / 7);
        const before = real.filter((a) => a.day < race.offset).reduce((t, a) => t + (a.durationMin || 0), 0) / 60;
        if (expected >= 1) {
          const cut = 1 - before / expected;
          if (cut < G.taper.min) {
            add('taper-volume', 'Race', 'hint', [], `Volume before ${race.name} is ${cut > 0 ? pct(cut) + ' below' : pct(-cut) + ' above'} recent weeks (${num(before)} h in ${race.offset} days); a taper usually cuts 40–60%.`, 'taper', race);
          }
        }
      }

      if (race.priority === 'A' && race.offset < 0 && race.offset >= -7 && type !== 'transition' && hard.length) {
        add('post-race', 'Race', 'hint', hard.map((a) => a.id), `${race.name} was last week: ${hard.length} hard session${hard.length === 1 ? '' : 's'} planned in a ${typeLabel} week. Consider a transition week.`, 'race', race);
      }
    }

    return out.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1));
  }

  return { check, CATEGORIES };
})();

if (typeof module !== 'undefined') module.exports = Rules;
