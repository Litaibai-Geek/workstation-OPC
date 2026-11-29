import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../worker/index.js';

function environment() {
  let row = null; const files = new Map();
  return {
    DB: { prepare(sql) { return { bind(...args) { return {
      async first() { return row; },
      async run() {
        if (sql.startsWith('INSERT')) { if (row) return { meta: { changes: 0 } }; row = { data: args[1], version: 1, updated_at: args[2] }; }
        else { if (!row || row.version !== args[3]) return { meta: { changes: 0 } }; row = { data: args[0], version: row.version + 1, updated_at: args[1] }; }
        return { meta: { changes: 1 } };
      }
    }; } }; } },
    FILES: { async put(k, v) { files.set(k, v); }, async get(k) { const v = files.get(k); return v === undefined ? null : { body: v }; } }
  };
}
const allowed = async () => true;
const req = (path, method = 'GET', body, origin = 'https://example.com') => new Request('https://example.com' + path, { method, headers: { origin, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test('API denies unauthenticated and cross-origin requests', async () => {
  const env = environment();
  assert.equal((await api(req('/api/workspace'), env)).status, 401);
  assert.equal((await api(req('/api/workspace', 'PUT', {}, 'https://evil.example'), env, allowed)).status, 403);
});
test('workspace writes use optimistic concurrency and never save AI keys', async () => {
  const env = environment(), data = { settings: { ai: { key: 'secret', model: 'm' } }, projects: [] };
  assert.equal((await api(req('/api/workspace', 'PUT', { version: 0, data }), env, allowed)).status, 200);
  const read = await (await api(req('/api/workspace'), env, allowed)).json();
  assert.equal(read.version, 1); assert.equal(read.data.settings.ai.key, undefined);
  assert.equal((await api(req('/api/workspace', 'PUT', { version: 0, data }), env, allowed)).status, 409);
  assert.equal((await api(req('/api/workspace', 'PUT', { version: 1, data }), env, allowed)).status, 200);
  assert.equal((await (await api(req('/api/workspace'), env, allowed)).json()).version, 2);
});
test('private attachments are uploaded and read via authenticated API', async () => {
  const env = environment(), file = { enc: true, type: 'application/octet-stream', data: 'YWJj', salt: 'AQ==', iv: 'Ag==' };
  assert.equal((await api(req('/api/files/f123', 'PUT', file), env, allowed)).status, 200);
  assert.deepEqual(await (await api(req('/api/files/f123'), env, allowed)).json(), file);
  assert.equal((await api(req('/api/files/f123', 'DELETE', {}), env, allowed)).status, 405);
  assert.equal((await api(req('/api/files/missing'), env, allowed)).status, 404);
});
