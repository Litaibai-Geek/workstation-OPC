/* Cloud synchronization is enabled only when the Worker API is available. */
var Cloud = (function () {
  var metaKey = 'dev-workbench-cloud-v1', enabled = false, paused = false, version = 0;
  var dirty = false, generation = 0, timer = null, saving = false, badge = null, localFiles, checkedFiles = {}, conflict = false;
  function meta() { try { return JSON.parse(localStorage.getItem(metaKey) || '{}'); } catch (_) { return {}; } }
  function persist() { try { localStorage.setItem(metaKey, JSON.stringify({ enabled: true, version: version, dirty: dirty, conflict: conflict })); } catch (_) {} }
  function status(text) {
    if (!badge) { badge = document.createElement('button'); badge.type = 'button'; badge.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:90;border:1px solid #ddd;border-radius:16px;background:white;padding:6px 10px;color:#555;font-size:12px;cursor:pointer'; badge.title = '点击查看同步状态'; badge.onclick = function () {
      if (!paused) { sync(); return; }
      if (!conflict) { location.reload(); return; }
      if (!confirm('请先在设置中导出本地备份。确定用云端数据替换当前浏览器的数据吗？未同步的本地修改将被覆盖。')) return;
      request('/api/workspace').then(function (r) {
        if (!r.data) throw new Error('云端没有数据，无法替换本地数据');
        var incoming = migrate(r.data), key = S && S.settings.ai.key || ''; incoming.settings.ai.key = key;
        if (!Store.set(STORE_KEY, JSON.stringify(incoming))) throw new Error('本地存储失败');
        version = r.version; dirty = false; conflict = false; persist(); location.reload();
      }).catch(function (e) { alert(e.message); });
    }; document.body.appendChild(badge); }
    badge.textContent = text;
  }
  function request(path, options) {
    return fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store', redirect: 'error' }, options || {})).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error(j.error || '云端连接失败（' + r.status + '）'); e.status = r.status; throw e; });
      return r.json();
    });
  }
  function serializeFile(r) { return r.enc ? { enc: true, type: r.type || '', salt: b64e(r.salt), iv: b64e(r.iv), data: b64e(r.data) } : { enc: false, type: r.type || '', data: b64e(r.data) }; }
  function deserializeFile(r) { return r.enc ? { enc: true, type: r.type, salt: b64d(r.salt), iv: b64d(r.iv), data: b64d(r.data).buffer } : { enc: false, type: r.type, data: b64d(r.data).buffer }; }
  function upload(id, rec) { return request('/api/files/' + encodeURIComponent(id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(serializeFile(rec)) }).then(function (r) { checkedFiles[id] = true; return r; }); }
  function referencedFiles(state) {
    var ids = []; (state.vault || []).forEach(function (v) { (v.files || []).forEach(function (f) { ids.push(f.fid); }); }); return ids;
  }
  function uploadExisting(state) {
    return referencedFiles(state).reduce(function (p, id) { return p.then(function () { return localFiles.get(id); }).then(function (rec) { if (!rec) throw new Error('本地缺少附件 ' + id + '，请先恢复备份'); return upload(id, rec); }); }, Promise.resolve());
  }
  function ensureFiles(state) {
    return referencedFiles(state).reduce(function (p, id) {
      return p.then(function () {
        if (checkedFiles[id]) return;
        return localFiles.get(id).then(function (rec) {
          return rec ? upload(id, rec) : request('/api/files/' + encodeURIComponent(id)).then(function () { checkedFiles[id] = true; });
        });
      });
    }, Promise.resolve());
  }
  function wrapFiles() {
    if (localFiles) return;
    localFiles = { put: FileStore.put, get: FileStore.get, del: FileStore.del, clear: FileStore.clear };
    FileStore.put = function (id, rec) { if (!enabled || paused) return localFiles.put(id, rec); return upload(id, rec).then(function () { return localFiles.put(id, rec); }); };
    FileStore.get = function (id) { return localFiles.get(id).then(function (rec) { if (rec || !enabled) return rec; return request('/api/files/' + encodeURIComponent(id)).then(deserializeFile).then(function (data) { return localFiles.put(id, data).then(function () { return data; }); }); }); };
    // Deleting objects is deferred: current or conflicting snapshots may still reference them.
    FileStore.del = function (id) { return localFiles.del(id); };
    FileStore.clear = function () { return localFiles.clear(); };
  }
  function changed() { if (!enabled) return; dirty = true; generation++; persist(); status(paused ? '云同步冲突：请导出备份' : '等待同步'); if (!paused) { clearTimeout(timer); timer = setTimeout(sync, 1200); } }
  function sync() {
    if (!enabled || paused || saving || !dirty || !S) return;
    saving = true; var current = generation, copy = deepClone(S);
    if (copy.settings && copy.settings.ai) delete copy.settings.ai.key;
    status('正在同步');
    ensureFiles(copy).then(function () { return request('/api/workspace', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: version, data: copy }) }); }).then(function (r) {
      version = r.version; dirty = current !== generation; persist(); status(dirty ? '等待同步' : '已同步');
    }).catch(function (e) {
      if (e.status === 409) { paused = true; conflict = true; persist(); status('云同步冲突：请导出备份'); }
      else status('同步失败：点击重试');
      if (window.UI) UI.toast(e.message);
    }).finally(function () { saving = false; if (dirty && !paused && current !== generation) { clearTimeout(timer); timer = setTimeout(sync, 1200); } });
  }
  function start() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') { boot(); return; }
    var m = meta(), local = load(); version = Number(m.version) || 0; dirty = !!m.dirty;
    request('/api/workspace').then(function (remote) {
      enabled = true; wrapFiles();
      if (m.enabled && (m.dirty || m.conflict)) {
        version = Number(m.version) || 0; dirty = true;
        if (m.conflict || !local || remote.version !== version) { paused = true; conflict = true; persist(); status('云同步冲突：请导出备份'); }
        boot(); if (!paused) sync(); return;
      }
      version = remote.version;
      if (remote.data) {
        if (!m.enabled && local && local.settings.onboarded && !confirm('云端已有工作台。是否使用云端数据？取消将保留本地数据并暂停同步。请先导出本地备份。')) { paused = true; conflict = true; dirty = true; persist(); status('同步已暂停：请先导出本地备份'); boot(); return; }
        var key = local && local.settings && local.settings.ai && local.settings.ai.key || '';
        var incoming = migrate(remote.data); incoming.settings.ai.key = key;
        if (!Store.set(STORE_KEY, JSON.stringify(incoming))) throw new Error('无法保存云端数据到本地，请检查浏览器存储空间');
        dirty = false; persist(); status('已同步'); boot(); return;
      }
      if (local && local.settings.onboarded) {
        if (!confirm('云端为空。是否将当前浏览器的工作台和附件上传到云端？建议先导出备份。')) { enabled = false; status('同步已暂停：刷新页面可重新选择'); boot(); return; }
        status('正在上传本地附件');
        return uploadExisting(local).then(function () { dirty = true; persist(); boot(); sync(); });
      }
      dirty = false; persist(); status('云端已连接'); boot();
    }).catch(function (e) {
      if (m.enabled || enabled) { enabled = true; paused = true; wrapFiles(); status('云端连接失败：本地模式'); }
      boot(); if (window.UI) UI.toast(e.message || '云端连接失败');
    });
  }
  window.addEventListener('online', function () { if (enabled && !paused) sync(); });
  return { start: start, changed: changed, active: function () { return enabled; } };
})();
