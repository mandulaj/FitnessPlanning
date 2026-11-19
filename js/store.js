// State persistence, week helpers, seed template, export/import.

const Store = (function () {
  const KEY = 'fitnessplan.v1';

  function uid() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function clone(list) {
    return list.map((a) => ({ ...a }));
  }

  // --- week helpers (ISO weeks, Monday start) ---
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  function addDays(date, n) {
    const d = new Date(date);
    d.setDate(d.getDate() + n);
    return d;
  }

  function isoWeek(date) {
    const t = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3); // Thursday of this week
    const year = t.getUTCFullYear();
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const week = 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
    return { year, week };
  }

  function weekKey(date) {
    const { year, week } = isoWeek(date);
    return `${year}-W${String(week).padStart(2, '0')}`;
  }

  // --- starter templates ---
  // Row: [day (0 = Mon), segment (0 = early morning … 5 = late evening), sport, title, extra fields]
  const MON = [
    [0, 1, 'rest', 'Rest day', {}],
    [0, 3, 'strength', 'Knee strength', { intensity: 'easy', durationMin: 40 }],
    [0, 4, 'dancing', 'Class + social', { durationMin: 150, locked: true }],
  ];
  // Tue–Fri of a normal base week.
  const BASE_MIDWEEK = [
    [1, 1, 'run', '', { distance: 10, durationMin: 55 }],
    [1, 2, 'strength', '', { durationMin: 45, optional: true }],
    [1, 3, 'intervals', '', { distance: 8, durationMin: 60 }],
    [1, 3, 'dancing', 'Dancing class', { durationMin: 75, optional: true, locked: true }],
    [1, 4, 'dancing', 'Social dancing', { durationMin: 120 }],

    [2, 4, 'hiit', 'Super Kondi', { durationMin: 60, time: '19:00', locked: true }],
    [2, 5, 'swim', '', { distance: 2000, durationMin: 45 }],

    [3, 1, 'run', 'Open: run / swim / bike', { intensity: 'easy', durationMin: 45, optional: true }],
    [3, 3, 'strength', '', { durationMin: 60 }],

    [4, 1, 'trail', 'Uetliberg', { distance: 12, durationMin: 75, elevationM: 450 }],
    [4, 2, 'hiit', 'Super Kondi', { durationMin: 60, locked: true }],
    [4, 4, 'swim', 'Open swim', { distance: 1500, durationMin: 40, optional: true }],
  ];

  const STARTER_VERSION = 3; // 2: starters carry weekly goals. 3: Recovery template added
  const STARTERS = [
    {
      name: 'Base Running', type: 'base', goals: { runKm: 75, swimM: 2000, hours: 17.5 },
      rows: [
        ...MON, ...BASE_MIDWEEK,
        [5, 1, 'run', 'Long run', { distance: 24, durationMin: 150 }],
        [6, 1, 'trail', 'Long trail run', { distance: 20, durationMin: 180, elevationM: 1000 }],
      ],
    },
    {
      name: 'Base Skiing', type: 'base', goals: { runKm: 30, swimM: 2000, hours: 20.5, elevM: 3000 },
      rows: [
        ...MON, ...BASE_MIDWEEK,
        [5, 0, 'ski', 'Ski tour', { durationMin: 300, elevationM: 1500 }],
        [6, 1, 'ski', 'Ski tour (easier)', { intensity: 'easy', durationMin: 210, elevationM: 1000 }],
      ],
    },
    {
      name: 'Build', type: 'build', goals: { runKm: 100, swimM: 4500, hours: 21 },
      rows: [
        ...MON,
        [1, 1, 'run', '', { distance: 12, durationMin: 65 }],
        [1, 2, 'strength', '', { durationMin: 45, optional: true }],
        [1, 3, 'intervals', 'Intervals (long reps)', { distance: 11, durationMin: 75 }],
        [1, 4, 'dancing', 'Social dancing', { durationMin: 120 }],

        [2, 1, 'cycling', 'Easy spin', { intensity: 'easy', distance: 30, durationMin: 75, optional: true }],
        [2, 4, 'hiit', 'Super Kondi', { durationMin: 60, time: '19:00', locked: true }],
        [2, 5, 'swim', '', { distance: 2500, durationMin: 55 }],

        [3, 1, 'run', 'Steady run', { distance: 12, durationMin: 65 }],
        [3, 3, 'strength', '', { durationMin: 60 }],

        [4, 1, 'trail', 'Uetliberg', { distance: 14, durationMin: 90, elevationM: 600 }],
        [4, 2, 'hiit', 'Super Kondi', { durationMin: 60, locked: true }],
        [4, 4, 'swim', 'Open swim', { distance: 2000, durationMin: 45 }],

        [5, 1, 'run', 'Long run', { distance: 28, durationMin: 170 }],
        [6, 1, 'trail', 'Long trail run', { distance: 24, durationMin: 210, elevationM: 1300 }],
      ],
    },
    {
      name: 'Peak', type: 'peak', goals: { runKm: 72, swimM: 2500, bikeKm: 50, hours: 14 },
      rows: [
        ...MON,
        [1, 1, 'run', 'Easy run', { intensity: 'easy', distance: 8, durationMin: 45 }],
        [1, 3, 'intervals', 'Race-pace intervals', { distance: 12, durationMin: 75 }],
        [1, 4, 'dancing', 'Social dancing', { durationMin: 120, optional: true }],

        [2, 4, 'hiit', 'Super Kondi', { durationMin: 60, time: '19:00', optional: true, locked: true }],
        [2, 5, 'swim', '', { distance: 2500, durationMin: 55 }],

        [3, 1, 'run', 'Tempo run', { intensity: 'hard', distance: 12, durationMin: 60 }],
        [3, 3, 'strength', 'Strength (light)', { intensity: 'easy', durationMin: 40 }],

        [4, 1, 'trail', 'Uetliberg (easy)', { intensity: 'easy', distance: 10, durationMin: 65, elevationM: 400 }],
        [4, 4, 'swim', 'Open swim', { distance: 1500, durationMin: 40, optional: true }],

        [5, 1, 'run', 'Long run with race-pace finish', { intensity: 'hard', distance: 30, durationMin: 180 }],
        [6, 1, 'cycling', 'Recovery ride', { intensity: 'easy', distance: 50, durationMin: 120 }],
      ],
    },
    {
      name: 'Race (Taper)', type: 'race', goals: { runKm: 54, swimM: 1500, hours: 7.5 },
      rows: [
        [0, 1, 'rest', 'Rest day', {}],
        [0, 3, 'strength', 'Knee strength', { intensity: 'easy', durationMin: 30 }],
        [0, 4, 'dancing', 'Class + social', { durationMin: 120, optional: true }],

        [1, 1, 'run', 'Easy run', { intensity: 'easy', distance: 8, durationMin: 45 }],
        [1, 3, 'intervals', 'Short race-pace reps', { distance: 6, durationMin: 40 }],

        [2, 4, 'hiit', 'Super Kondi', { durationMin: 60, time: '19:00', optional: true, locked: true }],
        [2, 5, 'swim', 'Easy swim', { intensity: 'easy', distance: 1500, durationMin: 35 }],

        [3, 1, 'run', 'Easy run + strides', { intensity: 'easy', distance: 6, durationMin: 35 }],

        [4, 1, 'rest', 'Rest / travel', {}],
        [4, 4, 'swim', 'Loosen-up swim', { intensity: 'easy', distance: 1000, durationMin: 25, optional: true }],

        [5, 1, 'run', 'Shakeout', { intensity: 'easy', distance: 4, durationMin: 25 }],
        [6, 1, 'trail', 'RACE', { intensity: 'hard', distance: 30, durationMin: 240, elevationM: 1500 }],
      ],
    },
    {
      name: 'Recovery', type: 'transition', goals: { runKm: 30, swimM: 1500, hours: 7.5 },
      rows: [
        ...MON,
        [1, 1, 'run', 'Easy run', { intensity: 'easy', distance: 8, durationMin: 45 }],
        [2, 4, 'hiit', 'Super Kondi', { durationMin: 60, time: '19:00', optional: true, locked: true }],
        [2, 5, 'swim', 'Easy swim', { intensity: 'easy', distance: 1500, durationMin: 35 }],
        [3, 3, 'strength', 'Strength (light)', { intensity: 'easy', durationMin: 40 }],
        [4, 1, 'trail', 'Uetliberg (easy)', { intensity: 'easy', distance: 8, durationMin: 55, elevationM: 300 }],
        [5, 1, 'run', 'Easy long run', { intensity: 'easy', distance: 14, durationMin: 85 }],
        [6, 1, 'rest', 'Rest day', {}],
      ],
    },
  ];

  function buildActivities(rows) {
    const perCell = {};
    return rows.map(([day, segment, sport, title, extra]) => {
      const cell = `${day}-${segment}`;
      const order = (perCell[cell] = (perCell[cell] ?? -1) + 1);
      return { id: uid(), sport, title, day, segment, order, intensity: SPORT_BY_ID[sport].intensity, ...extra };
    });
  }

  // Adds the starter templates whose names are not there yet. Returns how many were added.
  function addStarters(state) {
    const names = new Set(state.templates.map((t) => t.name));
    let added = 0;
    for (const starter of STARTERS) {
      if (names.has(starter.name)) {
        // Existing starter saved before goals existed: fill in goals, never overwrite.
        const existing = state.templates.find((t) => t.name === starter.name);
        if (!Object.keys(existing.goals || {}).length) existing.goals = { ...starter.goals };
        continue;
      }
      state.templates.push({ id: uid(), name: starter.name, type: starter.type, goals: { ...starter.goals }, progression: { ...DEFAULT_PROGRESSION }, activities: buildActivities(starter.rows) });
      added++;
    }
    state.starters = STARTER_VERSION;
    return added;
  }

  function fresh() {
    const state = { version: 2, model: 2, rev: 0, savedAt: null, templates: [], defaultTemplateId: null, weeks: {}, weekMeta: {}, plans: [], status: {}, races: [], dismissed: {}, settings: { includeOptional: false, mutedRules: [], noTimeSports: [] } };
    addStarters(state);
    state.defaultTemplateId = state.templates[0].id;
    return state;
  }

  // --- validation (used for load and import) ---
  function cleanList(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((a) => a && SPORT_BY_ID[a.sport] && a.day >= 0 && a.day <= 6 && a.segment >= 0 && a.segment < SEGMENTS.length)
      .map((a) => ({ ...a, id: a.id || uid(), intensity: INTENSITIES.includes(a.intensity) ? a.intensity : SPORT_BY_ID[a.sport].intensity }));
  }

  function cleanGoals(goals) {
    const out = {};
    for (const g of GOALS) if (goals && +goals[g.id] > 0) out[g.id] = +goals[g.id];
    return out;
  }

  function cleanRaces(list) {
    return (Array.isArray(list) ? list : [])
      .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
      .map((r) => ({
        id: r.id || uid(),
        name: String(r.name || 'Race').slice(0, 60),
        date: r.date,
        priority: RACE_PRIORITIES.includes(r.priority) ? r.priority : 'A',
        category: RACE_CATEGORY_BY_ID[r.category] ? r.category : 'run',
        notes: r.notes ? String(r.notes) : undefined,
      }));
  }

  // --- race files ---
  function racesFile(races) {
    return { kind: 'fitnessplan-races', version: 1, races: races.map(({ name, date, priority, category, notes }) => ({ name, date, priority, category, notes })) };
  }

  // Races (with fresh ids) from a race file or a full backup, or null.
  function parseRaces(obj) {
    let list = null;
    if (obj && obj.kind === 'fitnessplan-races' && Array.isArray(obj.races)) list = obj.races;
    else if (obj && obj.version && Array.isArray(obj.races) && (obj.templates || obj.template)) list = obj.races;
    if (!list) return null;
    return cleanRaces(list.map((r) => ({ ...r, id: null })));
  }

  function cleanTemplate(t) {
    if (!t || !Array.isArray(t.activities)) return null;
    return {
      id: typeof t.id === 'string' && t.id ? t.id : uid(),
      name: String(t.name || 'Template').slice(0, 60),
      type: WEEK_TYPE_BY_ID[t.type] ? t.type : 'base',
      goals: cleanGoals(t.goals),
      progression: {
        enabled: !!(t.progression && t.progression.enabled),
        pct: t.progression && t.progression.pct > 0 && t.progression.pct <= 100 ? +t.progression.pct : DEFAULT_PROGRESSION.pct,
        scaleSessions: !!(t.progression && t.progression.scaleSessions),
      },
      activities: cleanList(t.activities),
    };
  }

  // Accepts current (v2) data and migrates v1 (single unnamed template).
  function normalize(obj) {
    if (!obj) return null;
    let templates;
    if (obj.version === 1 && Array.isArray(obj.template)) {
      templates = [cleanTemplate({ name: 'Default', type: 'base', activities: obj.template })];
    } else if (obj.version === 2 && Array.isArray(obj.templates)) {
      templates = obj.templates.map(cleanTemplate).filter(Boolean);
    } else return null;
    if (!templates.length) return null;

    const ids = new Set(templates.map((t) => t.id));
    const weekOk = (k) => /^\d{4}-W\d{2}$/.test(k);
    const weeks = {};
    for (const [k, v] of Object.entries(obj.weeks || {})) if (weekOk(k) && Array.isArray(v)) weeks[k] = cleanList(v);
    const weekMeta = {};
    for (const [k, v] of Object.entries(obj.weekMeta || {})) {
      if (!weekOk(k) || !v) continue;
      const meta = {};
      if (ids.has(v.templateId)) meta.templateId = v.templateId;
      if (WEEK_TYPE_BY_ID[v.type]) meta.type = v.type;
      const own = cleanGoals(v.goals); // goals set for this week only
      if (Object.keys(own).length) meta.goals = own;
      if (meta.templateId || meta.type || meta.goals) weekMeta[k] = meta;
    }
    const status = {};
    for (const [k, v] of Object.entries(obj.status || {})) {
      if (!weekOk(k) || !v || typeof v !== 'object') continue;
      const week = {};
      for (const [id, s] of Object.entries(v)) if (STATUSES.includes(s)) week[id] = s;
      if (Object.keys(week).length) status[k] = week;
    }
    const races = cleanRaces(obj.races);
    // Training plans: a named run of weeks from a start Monday, each week with template and type.
    const plans = (Array.isArray(obj.plans) ? obj.plans : [])
      .filter((p) => p && /^\d{4}-\d{2}-\d{2}$/.test(p.start) && Array.isArray(p.weeks) && p.weeks.length)
      .map((p) => {
        const [y, m, d] = p.start.split('-').map(Number);
        const monday = mondayOf(new Date(y, m - 1, d));
        return {
          id: p.id || uid(),
          name: String(p.name || 'Plan').slice(0, 60),
          start: `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`,
          weeks: p.weeks.slice(0, 104).map((w) => {
            const week = {};
            if (w && ids.has(w.templateId)) week.templateId = w.templateId;
            if (w && WEEK_TYPE_BY_ID[w.type]) week.type = w.type;
            const own = w ? cleanGoals(w.goals) : {};
            if (Object.keys(own).length) week.goals = own;
            // Plan-owned week data: edited sessions, done marks, dismissed suggestions.
            if (w && Array.isArray(w.activities)) week.activities = cleanList(w.activities);
            if (w && w.status && typeof w.status === 'object') {
              const marks = {};
              for (const [id, s] of Object.entries(w.status)) if (STATUSES.includes(s)) marks[id] = s;
              if (Object.keys(marks).length) week.status = marks;
            }
            if (w && Array.isArray(w.dismissed) && w.dismissed.length) week.dismissed = w.dismissed.filter((d) => typeof d === 'string');
            return week;
          }),
        };
      });
    const defaultTemplateId = ids.has(obj.defaultTemplateId) ? obj.defaultTemplateId : templates[0].id;
    const dismissed = obj.dismissed && typeof obj.dismissed === 'object' ? { ...obj.dismissed } : {};

    // Model 2: weeks are empty unless a template or plan says otherwise, and a plan owns the data of
    // its weeks. Older saves showed the default template everywhere and kept all week data by date.
    if (obj.model !== 2) {
      const inPlan = new Set();
      for (const plan of plans) {
        const [y, m, d] = plan.start.split('-').map(Number);
        plan.weeks.forEach((w, i) => {
          const key = weekKey(addDays(new Date(y, m - 1, d), 7 * i));
          inPlan.add(key);
          if (!w.templateId) w.templateId = defaultTemplateId;
          if (weeks[key]) { w.activities = weeks[key]; delete weeks[key]; }
          if (status[key]) { w.status = status[key]; delete status[key]; }
          if (Array.isArray(dismissed[key])) { w.dismissed = dismissed[key]; delete dismissed[key]; }
        });
      }
      // Weeks that relied on the default template and carry done marks or a type keep showing it.
      for (const key of new Set([...Object.keys(status), ...Object.keys(weekMeta)])) {
        if (inPlan.has(key) || weeks[key] || (weekMeta[key] && weekMeta[key].templateId)) continue;
        weekMeta[key] = { ...weekMeta[key], templateId: defaultTemplateId };
      }
    }

    return {
      version: 2,
      model: 2,
      rev: obj.rev | 0, // bumped on every save; newer copy wins between tabs and between browser and file
      savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : null,
      templates,
      defaultTemplateId,
      weeks,
      weekMeta,
      plans,
      status,
      races,
      starters: obj.starters | 0,
      dismissed,
      settings: {
        includeOptional: !!(obj.settings && obj.settings.includeOptional),
        mutedRules: obj.settings && Array.isArray(obj.settings.mutedRules) ? obj.settings.mutedRules.filter((r) => typeof r === 'string') : [],
        // Sports whose time is left out of weekly time totals (e.g. dancing).
        noTimeSports: obj.settings && Array.isArray(obj.settings.noTimeSports) ? obj.settings.noTimeSports.filter((id) => SPORT_BY_ID[id]) : [],
      },
    };
  }

  // --- template files ---
  function templatesFile(templates) {
    return { kind: 'fitnessplan-templates', version: 1, templates: templates.map((t) => ({ name: t.name, type: t.type, goals: { ...t.goals }, progression: { ...t.progression }, activities: clone(t.activities) })) };
  }

  // Returns templates (with fresh ids) from a template file or a full backup, or null.
  function parseTemplates(obj) {
    let list = null;
    if (obj && obj.kind === 'fitnessplan-templates' && Array.isArray(obj.templates)) list = obj.templates;
    else {
      const full = normalize(obj);
      if (full) list = full.templates;
    }
    if (!list) return null;
    const out = list.map((t) => cleanTemplate({ ...t, id: null })).filter(Boolean);
    return out.length ? out : null;
  }

  // Plans saved before newer starter templates existed get them once.
  function upgrade(state) {
    if (state.starters < STARTER_VERSION) addStarters(state);
    return state;
  }

  // Returns { state, problem, raw }. When stored data exists but cannot be read, `problem` is set,
  // the raw text is kept under a separate key, and the caller must not save over it unasked.
  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch (e) {
      return { state: fresh(), problem: 'Browser storage cannot be read: ' + (e.message || e), raw: null };
    }
    if (!raw) return { state: fresh(), problem: null, raw: null };
    let state = null;
    try {
      state = normalize(JSON.parse(raw));
    } catch (e) { /* handled below */ }
    if (state) return { state: upgrade(state), problem: null, raw };
    try { localStorage.setItem(KEY + '.unreadable', raw); } catch (e) { /* best effort */ }
    return { state: fresh(), problem: 'The stored plan could not be read.', raw };
  }

  // Returns null on success, otherwise the reason it failed.
  function save(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      localStorage.setItem(KEY + '.rev', String(state.rev | 0));
      return null;
    } catch (e) {
      console.warn('Could not save plan.', e);
      return e.name === 'QuotaExceededError' ? 'Browser storage is full.' : 'Browser storage refused the save: ' + (e.message || e.name || e);
    }
  }

  // What is stored right now, without parsing it: used to notice another tab getting ahead.
  function peek() {
    try {
      return { rev: +localStorage.getItem(KEY + '.rev') || 0, raw: localStorage.getItem(KEY) };
    } catch (e) {
      return { rev: 0, raw: null };
    }
  }

  return { uid, clone, mondayOf, addDays, isoWeek, weekKey, fresh, load, save, peek, upgrade, KEY, normalize, templatesFile, parseTemplates, racesFile, parseRaces, addStarters };
})();

if (typeof module !== 'undefined') module.exports = Store;
