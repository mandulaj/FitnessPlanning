// Load trend: three small bar charts sharing one week axis (time, run distance, hard sessions).
// Hand-drawn SVG, no library. Pure: Trend.render(element, weeks, options).
//
// weeks = [{ monday, week, range, type: { id, label, color }, hours, runKm, hard,
//            goalHours, goalRun, hardRange: [min, max], races: [name], current, inMonth }]
// options = { onOpen(monday) }

const Trend = (function () {
  const NS = 'http://www.w3.org/2000/svg';

  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, v);
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  function html(tag, cls, ...kids) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  const num = (x) => String(Math.round(x * 10) / 10);

  // Smallest "nice" axis maximum at or above v.
  function niceMax(v, integer) {
    if (v <= 0) return integer ? 2 : 1;
    const pow = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of integer ? [1, 2, 4, 6, 8, 10] : [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= v && (!integer || (m * pow) % 2 === 0 || m * pow === 1)) return Math.max(m * pow, integer ? 2 : 0);
    return 10 * pow;
  }

  const CHARTS = [
    { title: 'Weekly time', unit: 'h', value: (w) => w.hours, goal: (w) => w.goalHours },
    { title: 'Run distance', unit: 'km', value: (w) => w.runKm, goal: (w) => w.goalRun },
    { title: 'Hard sessions', unit: '', value: (w) => w.hard, band: (w) => w.hardRange, integer: true },
  ];

  function render(el, weeks, options) {
    el.replaceChildren();
    if (!weeks.length) return;
    const width = Math.max(560, Math.floor(el.clientWidth) || 900);
    const left = 36;
    const right = 10;
    const plotW = width - left - right;
    const step = plotW / weeks.length;
    const barW = Math.max(4, Math.min(22, step - 4));
    const cx = (i) => left + step * i + step / 2;

    // Legend: week types present, in their fixed order, plus the two reference marks.
    const types = [];
    for (const w of weeks) if (!types.some((t) => t.id === w.type.id)) types.push(w.type);
    types.sort((a, b) => WEEK_TYPES.findIndex((t) => t.id === a.id) - WEEK_TYPES.findIndex((t) => t.id === b.id));
    const legend = html('div', 'trend-legend',
      types.map((t) => {
        const sw = html('i', 'sw');
        sw.style.background = t.color;
        return html('span', '', sw, t.label);
      }),
      html('span', '', html('i', 'key-goal'), 'goal / guideline'),
      weeks.some((w) => w.races.length) ? html('span', '', html('i', 'key-race'), 'race') : null);
    el.append(legend);

    const tip = html('div', 'trend-tip');
    tip.hidden = true;
    const columns = []; // per week: highlight rects across the three charts

    const showTip = (i, event) => {
      const w = weeks[i];
      const sw = html('i', 'sw');
      sw.style.background = w.type.color;
      const line = (label, value, unit, extra) => html('div', 'row', html('span', '', label), html('b', '', `${num(value)}${unit ? ' ' + unit : ''}`), extra ? html('span', 'muted', extra) : null);
      tip.replaceChildren(...[
        html('div', 'head', `Week ${w.week} · ${w.range}`),
        html('div', 'type', sw, `${w.type.label} week`),
        line('Time', w.hours, 'h', w.goalHours ? `goal ${num(w.goalHours)}` : ''),
        line('Run', w.runKm, 'km', w.goalRun ? `goal ${num(w.goalRun)}` : ''),
        line('Hard sessions', w.hard, '', w.hardRange ? `target ${w.hardRange[0] === w.hardRange[1] ? w.hardRange[0] : w.hardRange.join('–')}` : ''),
        w.races.length ? html('div', 'race', 'Race: ' + w.races.map((r) => `${r.name} (${r.category})`).join(', ')) : null,
      ].filter(Boolean));
      tip.hidden = false;
      const box = el.getBoundingClientRect();
      const x = event.clientX - box.left;
      tip.style.left = Math.min(Math.max(8, x + 14), box.width - tip.offsetWidth - 8) + 'px';
      tip.style.top = event.clientY - box.top + 14 + 'px';
      columns.forEach((rects, j) => rects.forEach((r) => r.classList.toggle('on', j === i)));
    };
    const hideTip = () => {
      tip.hidden = true;
      columns.forEach((rects) => rects.forEach((r) => r.classList.remove('on')));
    };

    CHARTS.forEach((chart, c) => {
      const first = c === 0;
      const last = c === CHARTS.length - 1;
      const top = first ? 26 : 10;
      const plotH = 84;
      const bottom = last ? 46 : 6;
      const height = top + plotH + bottom;
      const base = top + plotH;

      const peak = Math.max(...weeks.map((w) => Math.max(chart.value(w) || 0, (chart.goal && chart.goal(w)) || 0, (chart.band && chart.band(w) ? chart.band(w)[1] : 0))));
      const max = niceMax(peak, chart.integer);
      const y = (v) => base - (v / max) * plotH;

      const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${chart.title} per week` });

      // Weeks of the shown month sit on a faint band.
      const inMonth = weeks.map((w, i) => (w.inMonth ? i : -1)).filter((i) => i >= 0);
      if (inMonth.length) root.append(svg('rect', { class: 'in-month', x: left + step * inMonth[0], y: top, width: step * inMonth.length, height: plotH }));

      for (const v of [max / 2, max]) {
        root.append(svg('line', { class: 'grid', x1: left, x2: width - right, y1: y(v), y2: y(v) }));
        root.append(svg('text', { class: 'tick', x: left - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
      }
      root.append(svg('text', { class: 'tick', x: left - 6, y: base + 4, 'text-anchor': 'end' }, '0'));

      weeks.forEach((w, i) => {
        const hover = svg('rect', { class: 'hover', x: left + step * i, y: top, width: step, height: plotH });
        (columns[i] = columns[i] || []).push(hover);
        root.append(hover);

        // Target: range band for hard sessions, single tick for a goal.
        const band = chart.band && chart.band(w);
        if (band && band[1] > band[0]) {
          root.append(svg('rect', { class: 'band', x: cx(i) - barW / 2 - 3, y: y(band[1]), width: barW + 6, height: y(band[0]) - y(band[1]) }));
        }

        const value = chart.value(w) || 0;
        if (value > 0) {
          const x = cx(i) - barW / 2;
          const yTop = y(value);
          const r = Math.min(4, barW / 2, base - yTop);
          const bar = svg('path', { class: 'bar', d: `M${x},${base} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + barW - r} Q${x + barW},${yTop} ${x + barW},${yTop + r} V${base} Z` });
          bar.style.fill = w.type.color;
          root.append(bar);
        }

        const goal = band ? (band[1] === band[0] ? band[1] : null) : chart.goal && chart.goal(w);
        if (goal) root.append(svg('line', { class: 'goal', x1: cx(i) - barW / 2 - 4, x2: cx(i) + barW / 2 + 4, y1: y(goal), y2: y(goal) }));

        if (w.races.length) {
          const raceLine = svg('line', { class: 'race', x1: cx(i), x2: cx(i), y1: first ? 14 : top - 6, y2: base });
          raceLine.style.stroke = w.races[0].color;
          root.append(raceLine);
          if (first) {
            const raceName = (w.races[0].flags ? w.races[0].flags + ' ' : '') + w.races[0].name;
            const text = raceName.length > 20 ? raceName.slice(0, 19) + '…' : raceName;
            const anchor = cx(i) < 80 ? 'start' : cx(i) > width - 80 ? 'end' : 'middle';
            root.append(svg('text', { class: 'race-label', x: cx(i), y: 10, 'text-anchor': anchor }, text));
          }
        }

        if (w.current) root.append(svg('line', { class: 'now', x1: left + step * i + 2, x2: left + step * (i + 1) - 2, y1: base + 3, y2: base + 3 }));
        if (last && (step >= 26 || i % 2 === 0)) {
          root.append(svg('text', { class: 'tick' + (w.current ? ' current' : ''), x: cx(i), y: base + 17, 'text-anchor': 'middle' }, 'W' + w.week));
        }
      });

      root.append(svg('line', { class: 'axis', x1: left, x2: width - right, y1: base, y2: base }));

      // Phase strip under the last chart: week type by color AND by name, so identity never
      // depends on color alone.
      if (last) {
        let start = 0;
        for (let i = 1; i <= weeks.length; i++) {
          if (i < weeks.length && weeks[i].type.id === weeks[start].type.id) continue;
          const x = left + step * start + 1;
          const w = step * (i - start) - 2;
          const strip = svg('rect', { class: 'phase', x, y: base + 24, width: w, height: 5, rx: 2 });
          strip.style.fill = weeks[start].type.color;
          root.append(strip);
          const label = weeks[start].type.label;
          const fits = w >= label.length * 6.2 ? label : w >= 14 ? label[0] : '';
          if (fits) root.append(svg('text', { class: 'tick phase-label', x: x + 1, y: base + 41 }, fits));
          start = i;
        }
      }

      // Hit targets: the whole column, on top of everything.
      weeks.forEach((w, i) => {
        const hit = svg('rect', { class: 'hit', x: left + step * i, y: 0, width: step, height });
        hit.addEventListener('mousemove', (e) => showTip(i, e));
        hit.addEventListener('mouseleave', hideTip);
        hit.addEventListener('click', () => options.onOpen(w.monday));
        root.append(hit);
      });

      el.append(html('div', 'trend-title', chart.title + (chart.unit ? ` (${chart.unit})` : '')), root);
    });

    el.append(tip);
  }

  return { render };
})();
