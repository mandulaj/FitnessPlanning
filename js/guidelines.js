// Thresholds behind the suggestions, and where they come from. Tune freely.
//
// These are planning aids, not medical or coaching advice. Sessions only carry easy / moderate / hard,
// not time in heart-rate zones, so the intensity rules are approximations.
//
// Sources were checked when this file was written; entries marked "rule of thumb" are common coaching
// practice without a specific study behind the exact number.

const GUIDELINES = {
  // Goals: planned total outside this band around the goal is flagged.
  goalUnder: 0.9,
  goalOver: 1.1,

  // Volume ramp: this week against the biggest of the previous 3 weeks.
  ramp: { hint: 0.1, warn: 0.3, minHours: 3, minRunKm: 10 },
  // Lighter week: flagged when this many planned weeks in a row all stay within `drop` of their peak.
  downWeek: { weeks: 4, drop: 0.15 },
  // Underworking: total time below this share of the mean of the previous weeks.
  underwork: { ratio: 0.7, types: ['prep', 'base', 'build', 'peak'] },
  // Longest run as share of weekly run distance.
  longRun: { share: 0.3, minWeekKm: 40 },

  // Share of sessions that are hard, checked from this many sessions up.
  hardShare: { max: 0.25, minSessions: 6 },

  // Per week type: range of hard sessions, strength sessions wanted, rest / easy-only days wanted.
  // Used when the template sets no count goal of its own.
  byType: {
    prep: { hard: [0, 1], strength: 2, rest: 1 },
    base: { hard: [1, 2], strength: 2, rest: 1 },
    build: { hard: [2, 3], strength: 2, rest: 1 },
    peak: { hard: [2, 3], strength: 1, rest: 1 },
    race: { hard: [1, 2], strength: 0, rest: 2 },
    transition: { hard: [0, 1], strength: 0, rest: 2 },
    none: { hard: [0, 3], strength: 0, rest: 1 }, // week without template or type: nothing expected

  },

  // Race week: volume before race day should be this much below recent weeks.
  taper: { min: 0.4, max: 0.6 },
  // Days before a race that should stay free of hard, long and heavy strength sessions.
  preRaceDays: 2,
  // A session this long counts as "long".
  longMin: 120,
  // A run this long is sensitive to tired legs.
  longRunMin: 90,
  // More sessions than this on one day gets flagged.
  maxPerDay: 3,
  // Hard-session cluster: this many inside this many days.
  cluster: { days: 3, count: 3 },
  // Slots between two hard sessions on consecutive days that count as "only a night between".
  shortGapSlots: 3,

  // Links shown next to a source text (same keys as `sources`).
  links: {
    ramp: [{ label: 'Nielsen et al. 2014', url: 'https://vbn.aau.dk/da/publications/excessive-progression-in-weekly-running-distance-and-risk-of-runn' }],
    longRun: [{ label: 'Outside: Mastering the long run', url: 'https://www.outsideonline.com/health/running/training-advice/running-101/mastering-the-long-run/' }],
    intensity: [
      { label: 'Seiler 2010', url: 'https://doi.org/10.1123/ijspp.5.3.276' },
      { label: 'Stöggl & Sperlich 2015 (review)', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4621419/' },
    ],
    hardRange: [{ label: 'Seiler 2010', url: 'https://doi.org/10.1123/ijspp.5.3.276' }],
    strength: [{ label: 'Rønnestad & Mujika 2014', url: 'https://doi.org/10.1111/sms.12104' }],
    taper: [{ label: 'Bosquet et al. 2007', url: 'https://pubmed.ncbi.nlm.nih.gov/17762369/' }],
  },

  sources: {
    ramp: 'The "10% rule" is a rule of thumb. Nielsen et al. 2014 (J Orthop Sports Phys Ther 44(10):739–747) saw more distance-related injuries in novice runners who raised distance by more than 30% over two weeks; the difference was not statistically significant.',
    downWeek: 'Rule of thumb: periodization plans commonly schedule a lighter week every third or fourth week (3:1 loading).',
    underwork: 'Rule of thumb. Fine if a recovery week is intended.',
    longRun: 'Commonly attributed to Daniels\' Running Formula: long run around 25–30% of weekly distance. Not checked against the book.',
    intensity: 'Seiler 2010 (Int J Sports Physiol Perform 5(3):276–291): well-trained endurance athletes do about 80% of sessions at low intensity and about 20% hard. Based on training-log studies; applied here to session counts.',
    hardRange: 'Rule of thumb per training phase, in line with the roughly 80/20 session split described by Seiler 2010.',
    strength: 'Session count is a rule of thumb. Benefit of strength work for running and cycling economy: Rønnestad & Mujika 2014 (Scand J Med Sci Sports 24(4):603–612).',
    rest: 'Rule of thumb: at least one rest or easy-only day per week.',
    recovery: 'Rule of thumb: separate hard sessions with easy days.',
    taper: 'Bosquet et al. 2007 (Med Sci Sports Exerc 39(8):1358–1365): best taper results with volume cut 41–60% over about two weeks, intensity and frequency kept.',
    race: 'Rule of thumb.',
    goal: 'Compared with the goals of the week\'s template.',
  },
};

if (typeof module !== 'undefined') module.exports = GUIDELINES;
