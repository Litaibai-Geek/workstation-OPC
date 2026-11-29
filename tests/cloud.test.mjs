import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../cloud.js', import.meta.url), 'utf8');
const state = name => ({ settings: { onboarded: true, ai: { key: 'local-key' } }, projects: [{ id: name }], vault: [] });
function harness(meta, local, remote) {
  const storage = new Map([['dev-workbench-cloud-v1', JSON.stringify(meta)], ['work', JSON.stringify(local)]]), calls = [];
  const fileStore = { put: async () => {}, get: async () => null, del: async () => {}, clear: async () => {} };
  const c = { console, Promise, JSON, setTimeout, clearTimeout, FileStore: fileStore, STORE_KEY: 'work', S: local,
    document: { body: { appendChild() {} }, createElement: () => ({ style: {} }) },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    Store: { set(k, v) { storage.set(k, v); return true; } },
    location: { protocol: 'https:', reload() {} },
    fetch: async (path, opts) => { calls.push({ path, opts }); return { ok: true, json: async () => remote }; },
    load: () => JSON.parse(storage.get('work')), migrate: x => x, boot() { c.booted = true; },
    deepClone: x => JSON.parse(JSON.stringify(x)), confirm: () => false, alert() {}, b64e() {}, b64d() {}
  };
  c.window = c; c.addEventListener = () => {}; vm.createContext(c); vm.runInContext(source, c);
  return { c, storage, calls };
}
test('cloud bootstrap retains the browser API key when loading remote data', async () => {
  const h = harness({ enabled: true, version: 1, dirty: false }, state('local'), { data: state('remote'), version: 2 });
  h.c.Cloud.start(); await new Promise(resolve => setImmediate(resolve));
  const restored = JSON.parse(h.storage.get('work'));
  assert.equal(restored.projects[0].id, 'remote'); assert.equal(restored.settings.ai.key, 'local-key'); assert.equal(h.c.booted, true);
});
test('dirty local changes are not overwritten or uploaded on a version conflict', async () => {
  const h = harness({ enabled: true, version: 1, dirty: true }, state('local'), { data: state('remote'), version: 2 });
  h.c.Cloud.start(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(h.storage.get('work')).projects[0].id, 'local');
  assert.equal(JSON.parse(h.storage.get('dev-workbench-cloud-v1')).conflict, true);
  assert.equal(h.calls.length, 1); assert.equal(h.c.booted, true);
});
