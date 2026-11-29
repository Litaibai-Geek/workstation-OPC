import { createRemoteJWKSet, jwtVerify } from 'jose';

const MAX_STATE = 1500000;
const MAX_FILE = 12 * 1024 * 1024;
const keys = new Map();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

async function authenticate(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || env.ACCESS_AUD.startsWith('REPLACE_')) return false;
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return false;
  try {
    const issuer = new URL(env.ACCESS_TEAM_DOMAIN).origin;
    if (!issuer.startsWith('https://') || !issuer.endsWith('.cloudflareaccess.com')) return false;
    if (!keys.has(issuer)) keys.set(issuer, createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs')));
    const { payload } = await jwtVerify(token, keys.get(issuer), { issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'] });
    return !!payload.sub;
  } catch { return false; }
}

export async function api(request, env, isAuthenticated = authenticate) {
  if (!(await isAuthenticated(request, env))) return json({ error: '未通过身份验证' }, 401);
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== url.origin) return json({ error: '请求来源不正确' }, 403);
  if (url.pathname === '/api/workspace') {
    if (request.method === 'GET') {
      const row = await env.DB.prepare('SELECT data, version, updated_at FROM workspace WHERE id = ?').bind('default').first();
      return json(row ? { data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at } : { data: null, version: 0 });
    }
    if (request.method === 'PUT') {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_STATE) return json({ error: '工作台数据超过 1.5 MB，请导出备份并清理数据' }, 413);
      let body; try { body = JSON.parse(raw); } catch { return json({ error: '无效 JSON' }, 400); }
      if (!body || !Number.isSafeInteger(body.version) || body.version < 0 || !body.data || typeof body.data !== 'object' || Array.isArray(body.data) || !body.data.settings || !Array.isArray(body.data.projects)) return json({ error: '数据格式不正确' }, 400);
      // Never persist the per-browser API key even if a client sends it.
      if (body.data.settings.ai) delete body.data.settings.ai.key;
      const data = JSON.stringify(body.data), now = new Date().toISOString();
      let result;
      if (body.version === 0) result = await env.DB.prepare('INSERT INTO workspace (id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(id) DO NOTHING').bind('default', data, now).run();
      else result = await env.DB.prepare('UPDATE workspace SET data = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?').bind(data, now, 'default', body.version).run();
      if (!result.meta.changes) return json({ error: '云端数据已变化，请先处理冲突' }, 409);
      return json({ version: body.version + 1, updatedAt: now });
    }
    return json({ error: '方法不支持' }, 405);
  }
  const match = url.pathname.match(/^\/api\/files\/([a-zA-Z0-9_-]{1,100})$/);
  if (match) {
    const key = 'files/' + match[1];
    if (request.method === 'GET') {
      const object = await env.FILES.get(key);
      if (!object) return json({ error: '文件不存在' }, 404);
      return new Response(object.body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    if (request.method === 'PUT') {
      const length = Number(request.headers.get('content-length') || 0);
      if (length > MAX_FILE) return json({ error: '文件超过大小限制' }, 413);
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_FILE) return json({ error: '文件超过大小限制' }, 413);
      let file; try { file = JSON.parse(raw); } catch { return json({ error: '文件格式不正确' }, 400); }
      if (!file || typeof file.data !== 'string' || typeof file.enc !== 'boolean' || (file.enc && (typeof file.salt !== 'string' || typeof file.iv !== 'string'))) return json({ error: '文件格式不正确' }, 400);
      await env.FILES.put(key, raw, { httpMetadata: { contentType: 'application/json' } });
      return json({ ok: true });
    }
    // Objects are retained until a future explicit cleanup, so a failed or conflicting
    // workspace save cannot destroy attachments referenced by the current version.
    return json({ error: '方法不支持' }, 405);
  }
  return json({ error: '接口不存在' }, 404);
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      try { return await api(request, env); } catch { return json({ error: '服务暂时不可用，请重试' }, 500); }
    }
    return env.ASSETS.fetch(request);
  }
};
