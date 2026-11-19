// Durable storage beside localStorage: a linked file on disk (File System Access API, Chromium)
// and automatic snapshots in IndexedDB. No dependencies, no server.
//
// The app keeps the state; this module only stores copies of it:
//   Persist.queueWrite(json)   write the linked file (debounced, one write at a time)
//   Persist.snapshot(json, why) keep a copy in History
// and reports what happened through Persist.onStatus(callback).

const Persist = (function () {
  const DB_NAME = 'fitnessplan';
  const SNAPSHOT_DAYS = 30; // snapshots older than this are dropped ...
  const SNAPSHOT_KEEP = 10; // ... but never the newest few
  const SNAPSHOT_MAX = 80;
  const WRITE_DELAY = 400; // ms: several quick changes become one file write
  const FILE_TYPES = [{ description: 'Training plan', accept: { 'application/json': ['.json'] } }];

  // ---------- IndexedDB ----------
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const open = indexedDB.open(DB_NAME, 1);
        open.onupgradeneeded = () => {
          const d = open.result;
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          if (!d.objectStoreNames.contains('snapshots')) d.createObjectStore('snapshots', { keyPath: 'id' });
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
    }
    return dbPromise;
  }

  async function run(store, mode, action) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, mode);
      const request = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
  const kvGet = (key) => run('kv', 'readonly', (s) => s.get(key));
  const kvSet = (key, value) => run('kv', 'readwrite', (s) => s.put(value, key));
  const kvDelete = (key) => run('kv', 'readwrite', (s) => s.delete(key));

  // ---------- snapshots ----------
  async function snapshot(json, reason) {
    const now = new Date();
    await run('snapshots', 'readwrite', (s) => s.put({ id: now.getTime(), at: now.toISOString(), reason, json }));
    // Prune: drop old ones, always keeping the newest few.
    const all = await run('snapshots', 'readonly', (s) => s.getAllKeys());
    const sorted = all.sort((a, b) => b - a);
    const cutoff = now.getTime() - SNAPSHOT_DAYS * 864e5;
    const drop = sorted.filter((id, i) => i >= SNAPSHOT_MAX || (i >= SNAPSHOT_KEEP && id < cutoff));
    if (drop.length) await run('snapshots', 'readwrite', (s) => { for (const id of drop) s.delete(id); });
  }

  // One snapshot per calendar day, taken the first time the page is opened that day.
  async function snapshotDaily(json) {
    const today = new Date().toDateString();
    if ((await kvGet('lastDaily')) === today) return false;
    await snapshot(json, 'Start of day');
    await kvSet('lastDaily', today);
    return true;
  }

  async function listSnapshots() {
    const all = await run('snapshots', 'readonly', (s) => s.getAll());
    return all.sort((a, b) => b.id - a.id);
  }

  // ---------- linked file ----------
  let handle = null;
  let fileState = 'none'; // 'none' | 'needs-permission' | 'linked'
  let paused = false; // true while the file holds something we must not overwrite
  let pending = null; // newest JSON waiting to be written
  let writing = false;
  let timer = null;
  let lastWrite = null;
  let lastModified = 0; // file's modification time after our last read or write
  let lastError = null;
  const listeners = [];
  const emit = () => { for (const fn of listeners) fn(status()); };

  function status() {
    return {
      supported: typeof window.showSaveFilePicker === 'function',
      fileState,
      name: handle ? handle.name : null,
      paused,
      dirty: pending != null || writing,
      lastWrite,
      lastError,
    };
  }

  async function init() {
    try {
      handle = (await kvGet('fileHandle')) || null;
      if (handle) fileState = (await handle.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'linked' : 'needs-permission';
    } catch (e) {
      lastError = message(e);
    }
    emit();
    return status();
  }

  const message = (e) => (e && (e.message || e.name)) || String(e);

  // Must be called from a click: the browser asks the user to allow access again.
  async function reconnect() {
    if (!handle) return false;
    const granted = (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
    fileState = granted ? 'linked' : 'needs-permission';
    lastError = null;
    emit();
    if (granted) flush();
    return granted;
  }

  // kind 'new': pick where to save a new file. kind 'open': pick an existing plan file.
  async function link(kind) {
    let picked;
    if (kind === 'new') picked = await window.showSaveFilePicker({ suggestedName: 'training-plan.json', types: FILE_TYPES });
    else [picked] = await window.showOpenFilePicker({ types: FILE_TYPES, multiple: false });
    if ((await picked.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Write access to the file was not allowed.');
    await setHandle(picked);
  }

  async function setHandle(next) {
    handle = next;
    fileState = 'linked';
    paused = false;
    pending = null;
    lastError = null;
    lastWrite = null;
    lastModified = 0;
    try { await kvSet('fileHandle', next); } catch (e) { /* handle not storable (tests): link lasts for this session */ }
    emit();
  }

  async function unlink() {
    handle = null;
    fileState = 'none';
    paused = false;
    pending = null;
    lastError = null;
    clearTimeout(timer);
    await kvDelete('fileHandle');
    emit();
  }

  async function read() {
    const file = await handle.getFile();
    lastModified = file.lastModified;
    return file.text();
  }

  // Text of the file if something other than this page changed it since our last read or write.
  async function changedOutside() {
    if (fileState !== 'linked' || writing || pending != null) return null;
    const file = await handle.getFile();
    if (file.lastModified === lastModified) return null;
    lastModified = file.lastModified;
    return file.text();
  }

  function setPaused(value) {
    paused = value;
    emit();
    if (!paused) flush();
  }

  function queueWrite(json) {
    if (!handle) return;
    pending = json;
    clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY);
    emit();
  }

  async function flush() {
    clearTimeout(timer);
    if (writing || pending == null || fileState !== 'linked' || paused) return;
    writing = true;
    const json = pending;
    pending = null;
    try {
      // The file is only replaced when close() succeeds, so a failed write leaves the old file intact.
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      lastModified = (await handle.getFile()).lastModified;
      lastWrite = new Date();
      lastError = null;
    } catch (e) {
      lastError = message(e);
      if (e && e.name === 'NotAllowedError') fileState = 'needs-permission';
      if (pending == null) pending = json; // keep it for the next attempt
    }
    writing = false;
    emit();
    if (pending != null && !lastError) flush();
  }

  return {
    init, status, onStatus: (fn) => listeners.push(fn),
    link, reconnect, unlink, read, changedOutside, queueWrite, flush, setPaused, setHandle,
    snapshot, snapshotDaily, listSnapshots,
  };
})();
