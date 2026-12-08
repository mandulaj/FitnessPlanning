# Training planner

Week and month planner for multi-sport training. Static page: no server, no build, no dependencies.

## Use

Open the live page at https://mandulaj.github.io/FitnessPlanning/ or open `index.html` locally in a Chromium-based browser (Chromium, Chrome, Edge, Brave).

**Keep your data safe.** Click the storage chip in the header ("Browser only") and choose "Save to a new file…". From then on every change is written to that JSON file as well as kept in the browser. After a browser restart one click on "Reconnect" may be needed. Without a linked file the plan lives only in this browser profile.

- "Backup" / "Restore": whole plan as one JSON file.
- Storage chip → History: automatic copies (daily, and before deletes and restores).
- Firefox works too, but cannot link a file; use "Backup" regularly there.

## How it fits together

| Thing | What it is |
|---|---|
| Week | Empty unless a template or a plan is assigned. Sessions can also be added by hand. |
| Template | A reusable week: sessions, week type, weekly goals, optional goal progression. |
| Plan | A block of weeks, each with a template. Built around races, moved as one in month view. A plan hides whatever was set by hand in the weeks it covers and gives it back when moved away. |
| Race | Date, priority (A/B/C), category. Plans and suggestions use them. |
| Suggestions | Soft checks on the plan. Dismiss per week or mute a kind. |

## Tune

| File | What |
|---|---|
| `colors.css` | All colors: sports, week types, suggestion categories, races. |
| `js/sports.js` | Sports, day segments, goal definitions, day-load color strength (`DAY_LOAD`). |
| `js/guidelines.js` | Thresholds behind the suggestions, with their sources and links. |
| `js/store.js` | Starter templates (`STARTERS`). |

## Code

Plain scripts, loaded in order by `index.html`. No modules, so the page opens from `file://`.

| File | Role |
|---|---|
| `js/sports.js`, `js/guidelines.js` | Definitions and thresholds. |
| `js/store.js` | State shape, validation and migration of saved data, file formats, browser storage. |
| `js/persist.js` | Linked file and snapshots (IndexedDB). |
| `js/rules.js` | Suggestions engine. Pure. |
| `js/planner.js` | Plan structure around races. Pure. |
| `js/trend.js` | Load trend chart (SVG). |
| `js/app/*.js` | The page itself; files share one top-level scope. `core.js` first, `main.js` last. |

## Tests

```
npm test            # everything
npm run test:unit   # store, rules, planner: fast, no browser
npm run test:e2e    # drives headless Chromium
```

Needs Node 22+ and a Chromium-based browser on `PATH` (or `CHROMIUM=/path/to/browser`). No packages to install.

The real file picker cannot be opened by a headless browser, so the linked-file tests use a stand-in with the same interface; picking a file and reconnecting after restart are checked by hand.
