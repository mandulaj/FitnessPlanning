// Loads the plain browser scripts into one sandbox so unit tests can call them without a browser.
//
//   const { run } = require('../load')();
//   run('Store.weekKey(new Date(2026, 10, 19))')

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.resolve(__dirname, '..', 'js');
const FILES = ['sports.js', 'guidelines.js', 'store.js', 'rules.js'];

module.exports = function load(extraFiles = []) {
  const storage = new Map();
  const context = vm.createContext({
    console: { ...console, warn: () => {} }, // expected failures are asserted, not printed
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)); },
      removeItem: (key) => { storage.delete(key); },
      clear: () => storage.clear(),
    },
  });
  for (const file of [...FILES, ...extraFiles]) vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context, { filename: file });
  return {
    storage,
    // Evaluate source in the sandbox; values come back through JSON so they are plain objects.
    run(source) {
      const json = vm.runInContext(`JSON.stringify((() => { return (${source}); })())`, context);
      return json === undefined ? undefined : JSON.parse(json);
    },
  };
};
