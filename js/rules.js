// Soft planning suggestions. Pure functions, no DOM.
// check(activities, sportById) -> [{ key, rule, ids, message }]

const Rules = (function () {
  // Thresholds — tune here.
  const T = {
    longMin: 120, // a session this long counts as "long"
    longRunMin: 90, // a run this long is sensitive to tired legs
    maxPerDay: 3, // more sessions than this on one day gets flagged
    clusterDays: 3, // window for hard-session clustering
    clusterCount: 3, // hard sessions inside that window
    shortGapSlots: 3, // e.g. evening -> next morning
  };
  const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const SLOTS_PER_DAY = 6;

  function check(acts, sportById) {
    const name = (a) => a.title || (sportById[a.sport] && sportById[a.sport].label) || a.sport;
    const group = (a) => sportById[a.sport] && sportById[a.sport].group;
    const slot = (a) => a.day * SLOTS_PER_DAY + a.segment;
    const bySlot = (a, b) => slot(a) - slot(b) || (a.order || 0) - (b.order || 0);

    const out = [];
    const seen = new Set();
    const add = (rule, ids, message) => {
      const key = rule + ':' + [...ids].sort().join(',');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, rule, ids, message });
    };

    const real = acts.filter((a) => a.sport !== 'rest').sort(bySlot);
    if (!real.length) return out;
    const hard = real.filter((a) => a.intensity === 'hard');

    // 1. Hard sessions back-to-back (same day or consecutive days).
    for (let i = 0; i < hard.length - 1; i++) {
      const a = hard[i];
      const b = hard[i + 1];
      if (b.day === a.day) {
        add('same-day-hard', [a.id, b.id], `Two hard sessions on ${DAY[a.day]}: ${name(a)} and ${name(b)}.`);
      } else if (b.day === a.day + 1) {
        const tight = slot(b) - slot(a) <= T.shortGapSlots;
        add(
          'back-to-back-hard',
          [a.id, b.id],
          `Hard sessions back-to-back: ${DAY[a.day]} ${name(a)}, then ${DAY[b.day]} ${name(b)}` + (tight ? ' with only a night between.' : '.')
        );
      }
    }

    // 2. Cluster of hard sessions in a short window.
    for (let d = 0; d + T.clusterDays <= 7; d++) {
      const w = hard.filter((a) => a.day >= d && a.day < d + T.clusterDays);
      if (w.length >= T.clusterCount) {
        add('hard-cluster', w.map((a) => a.id), `${w.length} hard sessions in ${T.clusterDays} days (${DAY[d]}–${DAY[d + T.clusterDays - 1]}).`);
      }
    }

    // 3. No rest or easy-only day.
    const loadedDays = new Set(real.filter((a) => a.intensity !== 'easy').map((a) => a.day));
    if (loadedDays.size === 7) add('no-easy-day', [], 'No rest or easy-only day this week.');

    // 4. Hard session the day before a long session.
    // Long easy sessions (recovery ride, easy ski tour) are fine after a hard day.
    for (const long of real.filter((a) => (a.durationMin || 0) >= T.longMin && a.intensity !== 'easy')) {
      for (const h of hard.filter((a) => a.day === long.day - 1)) {
        add('hard-before-long', [h.id, long.id], `Long session ${name(long)} on ${DAY[long.day]} comes the day after hard ${name(h)}.`);
      }
    }

    // 5. Strength shortly before a quality or long run.
    const strength = real.filter((a) => a.sport === 'strength' && a.intensity !== 'easy');
    const keyRuns = real.filter((a) => group(a) === 'run' && (a.intensity === 'hard' || (a.durationMin || 0) >= T.longRunMin));
    for (const s of strength) {
      for (const r of keyRuns) {
        const sameDayLater = r.day === s.day && slot(r) > slot(s);
        if (sameDayLater || r.day === s.day + 1) {
          add('strength-before-run', [s.id, r.id], `${name(s)} on ${DAY[s.day]} sits shortly before ${name(r)} on ${DAY[r.day]} — legs may be tired.`);
        }
      }
    }

    // 6. Very full day.
    for (let d = 0; d < 7; d++) {
      const day = real.filter((a) => a.day === d);
      if (day.length > T.maxPerDay) add('busy-day', day.map((a) => a.id), `${day.length} sessions on ${DAY[d]}.`);
    }

    // 7. Late evening followed by early morning.
    for (const late of real.filter((a) => a.segment === SLOTS_PER_DAY - 1)) {
      for (const early of real.filter((a) => a.segment === 0 && a.day === late.day + 1)) {
        add('short-night', [late.id, early.id], `${name(late)} late on ${DAY[late.day]}, then ${name(early)} early on ${DAY[early.day]} — short night.`);
      }
    }

    return out;
  }

  return { check, T };
})();

if (typeof module !== 'undefined') module.exports = Rules;
