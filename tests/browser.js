// Minimal headless-Chromium driver for the end-to-end tests. No dependencies: talks to the
// browser over the DevTools protocol with Node's built-in fetch and WebSocket (Node 22+).
//
//   const { launch } = require('../browser');
//   const browser = await launch();
//   const page = await browser.page();      // opens index.html
//   await page.fresh();                     // empty storage, reloaded
//   ... page.ev('expression'), page.click('#id'), page.drag(fromExpr, toExpr) ...
//   await browser.close();

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const INDEX = 'file://' + path.join(ROOT, 'index.html');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const J = JSON.stringify;

function findChromium() {
  const names = [process.env.CHROMIUM, 'chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome', 'brave'].filter(Boolean);
  for (const name of names) if (spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0) return name;
  throw new Error('No Chromium-based browser found. Set CHROMIUM=/path/to/browser.');
}

class Page {
  constructor(socket, targetId) {
    this.socket = socket;
    this.targetId = targetId;
    this.errors = []; // uncaught exceptions thrown in the page
    this.nextId = 0;
    this.waiting = new Map();
    socket.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.id && this.waiting.has(data.id)) {
        this.waiting.get(data.id)(data);
        this.waiting.delete(data.id);
      }
      if (data.method === 'Runtime.exceptionThrown') {
        const details = data.params.exceptionDetails;
        this.errors.push((details.exception && details.exception.description) || details.text);
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.waiting.set(id, (data) => (data.error ? reject(new Error(`${method}: ${data.error.message}`)) : resolve(data.result)));
      this.socket.send(J({ id, method, params }));
    });
  }

  // Evaluate an expression in the page and return its (JSON-serialisable) value. Promises are awaited.
  async ev(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      const e = result.exceptionDetails;
      throw new Error(`Page threw: ${(e.exception && e.exception.description) || e.text}\n  in: ${expression.slice(0, 200)}`);
    }
    return result.result.value;
  }

  wait(ms = 120) { return sleep(ms); }

  async reload() {
    await this.send('Page.reload');
    await this.ready();
  }

  // Wait until the app has rendered its grid.
  async ready() {
    for (let i = 0; i < 100; i++) {
      try {
        if (await this.ev(`document.readyState === 'complete' && !!document.querySelector('#grid .cell')`)) break;
      } catch (e) { /* navigating */ }
      await sleep(50);
    }
    await this.ev(`window.confirm = () => true; window.alert = (m) => { window.__alert = m; }`);
    await sleep(80);
  }

  // Empty browser storage and history, then reload.
  async fresh() {
    await this.ev(`(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('fitnessplan'); q.onsuccess = q.onerror = q.onblocked = () => r(); }); })()`);
    await this.reload();
  }

  // Replace stored state with what `builder` (source of a function taking a fresh state) returns, then reload.
  async seed(builderSource) {
    await this.ev(`(() => { localStorage.clear(); const s = Store.fresh(); (${builderSource})(s); Store.save(s); })()`);
    await this.reload();
  }

  state() { return this.ev(`JSON.parse(localStorage.getItem('fitnessplan.v1'))`); }
  click(selector) { return this.ev(`document.querySelector(${J(selector)}).click()`).then(() => sleep(80)); }
  text(selector) { return this.ev(`(document.querySelector(${J(selector)}) || { textContent: null }).textContent`); }
  texts(selector) { return this.ev(`[...document.querySelectorAll(${J(selector)})].map((e) => e.textContent)`); }
  count(selector) { return this.ev(`document.querySelectorAll(${J(selector)}).length`); }

  // Set a form control's value and fire `event` on it.
  set(selector, value, event = 'change') {
    return this.ev(`(() => { const e = document.querySelector(${J(selector)}); e.value = ${J(String(value))}; e.dispatchEvent(new Event(${J(event)}, { bubbles: true })); })()`).then(() => sleep(80));
  }

  // Choose a <select> option by its visible text.
  choose(selectExpr, label) {
    return this.ev(`(() => { const s = ${selectExpr}; const o = [...s.options].find((o) => o.textContent === ${J(label)}); if (!o) throw new Error('No option ' + ${J(label)}); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`).then(() => sleep(100));
  }

  mouse(type, x, y, extra = {}) {
    return this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  }

  // Centre of the element an expression evaluates to, scrolled into view first.
  centre(elementExpr, scroll = true) {
    return this.ev(`(() => { const e = ${elementExpr}; if (!e) throw new Error('Not found: ' + ${J(elementExpr)}); ${scroll ? `e.scrollIntoView({ block: 'center' });` : ''} const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  }

  async hover(elementExpr) {
    const [x, y] = await this.centre(elementExpr);
    await this.mouse('mouseMoved', x, y, { buttons: 0 });
    await sleep(80);
  }

  // Real mouse drag from one element to another. options.alt holds Alt (duplicate).
  async drag(fromExpr, toExpr, options = {}) {
    await this.centre(toExpr); // bring target into view first; source is re-measured after
    const [x, y] = await this.centre(fromExpr);
    const [tx, ty] = await this.centre(toExpr, false);
    const extra = options.alt ? { modifiers: 1 } : {};
    await this.mouse('mousePressed', x, y);
    for (let i = 1; i <= 8; i++) await this.mouse('mouseMoved', x + ((tx - x) * i) / 8, y + ((ty - y) * i) / 8, extra);
    await sleep(60);
    await this.mouse('mouseReleased', tx, ty, extra);
    await sleep(160);
  }

  async pressClick(elementExpr) {
    const [x, y] = await this.centre(elementExpr);
    await this.mouse('mousePressed', x, y);
    await this.mouse('mouseReleased', x, y);
    await sleep(120);
  }

  key(key, modifiers = 0) {
    return this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: 'Key' + key.toUpperCase(), modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }).then(() => sleep(120));
  }

  async setFiles(selector, files) {
    const doc = await this.send('DOM.getDocument');
    const node = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    await this.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
    await sleep(300);
  }

  emulate(options) { return this.send('Emulation.setDeviceMetricsOverride', { deviceScaleFactor: 1, mobile: false, ...options }).then(() => sleep(200)); }
}

// Expressions for elements that tests need often.
const el = {
  session: (title) => `[...document.querySelectorAll('.act')].find((e) => e.querySelector('.act-title').textContent.startsWith(${J(title)}))`,
  cell: (day, segment) => `document.querySelector('.cell[data-day="${day}"][data-seg="${segment}"]')`,
  chip: (sport) => `document.querySelector('.chip[data-sport="${sport}"]')`,
  byText: (selector, text) => `[...document.querySelectorAll(${J(selector)})].find((e) => e.textContent.trim() === ${J(text)})`,
};

// A stand-in for a FileSystemFileHandle (headless browsers cannot open the real file picker).
// Installed in the page as window.__file; same methods the app calls on a real handle.
const FAKE_FILE = `window.__file = {
  name: 'training-plan.json', content: '', modified: 1, writes: 0, failWrites: false,
  queryPermission: async () => 'granted',
  requestPermission: async () => 'granted',
  getFile: async function () { const f = this; return { lastModified: f.modified, text: async () => f.content }; },
  createWritable: async function () {
    const f = this;
    if (f.failWrites) throw new Error('disk gone');
    let buffer = '';
    f.writes++;
    return { write: async (text) => { buffer = text; }, close: async () => { f.content = buffer; f.modified++; } };
  },
}; Persist.setHandle(window.__file)`;

async function launch(options = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fitnessplan-test-'));
  const width = options.width || 1560;
  const height = options.height || 1000;
  const child = spawn(findChromium(), [
    '--headless=new', '--disable-gpu', '--no-first-run', '--lang=en-US',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });

  // The browser writes the port it picked into its profile folder.
  let port = null;
  for (let i = 0; i < 100 && !port; i++) {
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch (e) { await sleep(100); }
  }
  if (!port) { child.kill(); throw new Error('Browser did not start.'); }
  const base = `http://127.0.0.1:${port}`;

  async function attach(target) {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const page = new Page(socket, target.id);
    await page.send('Runtime.enable');
    await page.send('Page.enable');
    return page;
  }

  const pages = [];
  return {
    // Open index.html in a new tab.
    async page() {
      const target = await (await fetch(`${base}/json/new?${encodeURIComponent(INDEX)}`, { method: 'PUT' })).json();
      const page = await attach(target);
      await page.ready();
      pages.push(page);
      return page;
    },
    async closePage(page) {
      await fetch(`${base}/json/close/${page.targetId}`);
      page.socket.close();
    },
    async close() {
      for (const page of pages) { try { page.socket.close(); } catch (e) { /* already closed */ } }
      child.kill();
      await sleep(200);
      fs.rmSync(profile, { recursive: true, force: true });
    },
  };
}

module.exports = { launch, el, sleep, FAKE_FILE, ROOT };
