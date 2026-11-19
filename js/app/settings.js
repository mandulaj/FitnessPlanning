// Settings dialog (gear in the header): theme, what counts, muted suggestions, backup.
// Part of the app: these files are plain scripts sharing one top-level scope (no modules, so the page
// opens from file://). Load order is set in index.html; main.js runs last.

'use strict';

// ---------- theme ----------
// Preference is kept per browser, not in the plan: 'system' | 'light' | 'dark'.
const THEME_KEY = 'fitnessplan.theme';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function themePreference() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (e) { /* preference only */ }
  return 'system';
}

function applyTheme() {
  const pref = themePreference();
  const dark = pref === 'dark' || (pref === 'system' && systemDark.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}

function setTheme(pref) {
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch (e) { /* preference only */ }
  applyTheme();
  render(); // day-load colours are computed from the theme's colours
}

// ---------- dialog ----------
// Readable names for suggestion kinds, for the muted list.
const RULE_NAMES = {
  'goal-under': 'Under goal', 'goal-over': 'Over goal',
  'ramp': 'Load ramp', 'no-down-week': 'No lighter week', 'underwork': 'Volume far below recent weeks', 'long-run-share': 'Long run share',
  'hard-count-high': 'Too many hard sessions', 'hard-count-low': 'Too few hard sessions', 'hard-share': 'Share of hard sessions', 'no-quality-run': 'No hard run',
  'same-day-hard': 'Two hard sessions in one day', 'back-to-back-hard': 'Hard sessions back-to-back', 'hard-cluster': 'Cluster of hard sessions',
  'rest-days': 'Rest days', 'hard-before-long': 'Hard day before long session', 'short-night': 'Short night', 'busy-day': 'Full day',
  'strength-count': 'Strength sessions', 'strength-before-run': 'Strength before key run',
  'race-week-type': 'Race in non-race week', 'pre-race-hard': 'Hard session before race', 'pre-race-strength': 'Strength before race',
  'taper-volume': 'Taper volume', 'post-race': 'Week after race',
};

function renderSettings() {
  const pref = themePreference();
  for (const radio of document.querySelectorAll('input[name="theme"]')) radio.checked = radio.value === pref;
  $('#incOpt').checked = state.settings.includeOptional;

  const left = state.settings.noTimeSports;
  $('#noTimeSports').replaceChildren(
    ...SPORTS.filter((sport) => sport.id !== 'rest').map((sport) =>
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: left.includes(sport.id), onchange: (e) => {
          state.settings.noTimeSports = e.target.checked ? [...left, sport.id] : left.filter((id) => id !== sport.id);
          commit();
        } }),
        sport.label))
  );

  const muted = state.settings.mutedRules;
  $('#mutedNote').textContent = muted.length
    ? 'Muted kinds of suggestions. Click one to show it again.'
    : 'No muted suggestions. Use “Mute” on a suggestion to hide that kind everywhere.';
  $('#mutedList').replaceChildren(
    ...muted.map((rule) => h('li', {}, h('button', { type: 'button', class: 'left-chip', title: 'Show this kind again', onclick: () => {
      state.settings.mutedRules = muted.filter((r) => r !== rule);
      commit();
    } }, `${RULE_NAMES[rule] || rule} ×`))),
    muted.length > 1 ? h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => { state.settings.mutedRules = []; commit(); } }, 'Unmute all')) : ''
  );
}

function initSettings() {
  $('#settingsBtn').addEventListener('click', () => {
    renderSettings();
    $('#settings').showModal();
  });
  $('#settingsClose').addEventListener('click', () => $('#settings').close());
  $('#settingsStorage').addEventListener('click', () => { $('#settings').close(); openStorage(); });
  for (const radio of document.querySelectorAll('input[name="theme"]')) radio.addEventListener('change', () => setTheme(radio.value));
  // OS theme changed while preference is System.
  systemDark.addEventListener('change', () => { if (themePreference() === 'system') { applyTheme(); render(); } });
}
