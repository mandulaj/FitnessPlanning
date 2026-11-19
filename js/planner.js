// Builds the week-by-week structure of a training plan around the races in the calendar.
// Pure: no DOM, no global state. Used by the new-plan form (js/app/plans.js).

const Planner = (function () {
  // Template to use for a week of a given type: the matching starter if present, else any template of that type.
  const PREFERRED = { base: 'Base Running', build: 'Build', peak: 'Peak', race: 'Race (Taper)', transition: 'Recovery' };

  function templateFor(type, templates) {
    return templates.find((t) => t.name === PREFERRED[type] && t.type === type) || templates.find((t) => t.type === type) || null;
  }

  const parse = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };
  const dayDiff = (a, b) => Math.round((a - b) / 864e5);

  // Week types for a plan of `weeks` weeks from Monday `start`:
  //   - A and B race weeks (and the target race) are Race weeks
  //   - the week after a race is a recovery (Transition) week
  //   - the week before an A race or the target is a Peak (taper) week
  //   - the stretches in between run Base -> Build (-> Peak), with a recovery week every fourth week
  // Returns [{ kind, race, week }] where `week` is the plan entry ({ templateId } or { type }).
  function structure({ start, weeks, targetId, races, templates }) {
    const n = weeks;
    const kinds = new Array(n).fill(null);
    const raceIn = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const monday = addDays(start, 7 * i);
      const here = races
        .filter((r) => { const off = dayDiff(parse(r.date), monday); return off >= 0 && off <= 6; })
        .sort((a, b) => (b.id === targetId) - (a.id === targetId) || a.priority.localeCompare(b.priority));
      const main = here.find((r) => r.id === targetId || r.priority !== 'C');
      if (main) { kinds[i] = 'race'; raceIn[i] = main; }
    }
    // Recovery first: with a single week between two races, recovering wins over tapering.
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
      const tpl = templateFor(kind, templates);
      return { kind, race: raceIn[i], week: tpl ? { templateId: tpl.id } : { type: kind } };
    });
  }

  return { structure, templateFor };
})();

if (typeof module !== 'undefined') module.exports = Planner;
