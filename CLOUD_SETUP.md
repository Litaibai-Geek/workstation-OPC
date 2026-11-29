# Cloudflare 单人云同步部署

这是面向单个工作台的部署方案，不支持多个用户的数据隔离。部署前请在旧版「设置 → 数据与备份」导出并保存完整备份。备份包含明文 AI API Key 和附件。

## 资源和认证

1. 在 Cloudflare 创建 D1 数据库 `workstation-opc` 和私有 R2 存储桶 `workstation-opc-files`。不要打开 R2 公共访问。
2. 将 `wrangler.jsonc` 的 `database_id` 替换为 D1 数据库 ID。执行 `npx wrangler d1 migrations apply workstation-opc --remote`；首次执行前须完成 Wrangler 登录并选择正确账户。
3. 在 Cloudflare Zero Trust 设置 Access，创建保护应用域名的 self-hosted 应用，允许指定的个人邮箱（例如一次性邮箱验证码）；复制应用的 Audience (AUD) 和团队域名。将其填入 `wrangler.jsonc` 的 `ACCESS_AUD` 和 `ACCESS_TEAM_DOMAIN`。这两项不是密钥，不要把 API Key 放入此文件。
4. 同时保护 Worker 的其他入口：`workers.dev`、所有启用的预览 URL，以及自定义域名。Worker 级 Access 和域名级策略如同时存在，须确认最终发给 API 的 JWT 的 AUD 与配置一致。最简单是正式环境仅启用一个覆盖所需域名的 Access 应用，并关闭或单独保护其他入口。后端对所有 API 独立验证签名、颁发者、受众和有效期，缺少配置会拒绝请求。
5. 将 Workers 构建命令设置为 `npm run build`，部署命令设置为 `npx wrangler deploy`。`npm install` 由 Workers Builds 根据锁文件安装依赖；`wrangler.jsonc` 配置 Worker、静态资源、D1 和 R2。更新 Git 后部署。

部署后检查：未登录时页面需要 Access 登录，且每个可用入口的 `/api/workspace` 不能匿名访问；登录后应看到云同步状态，再在第二个浏览器验证同步。确认域名的 Cloudflare zone 已激活且 TLS 正常。

## 数据迁移与冲突

- 在原浏览器访问新版且云端为空时，确认导入本地数据；附件上传成功后才保存快照。已有云端数据时，先导出本地备份，再决定是否使用云端版本。
- 不同来源（例如 `file://`、`workers.dev`、自定义域名）有各自的浏览器存储；从旧来源先导出 JSON，在新来源登录后使用「从备份恢复」。附件导入完成后才写入工作台状态。
- 同时修改时，旧版本保存会返回冲突，界面暂停同步。先在设置导出本地备份；点击右下角同步状态并确认，才能采用云端版本。系统不会自动合并变更。
- 首次离线无法连接时只能使用本地数据；已连接过的浏览器离线时会标记待同步，重新联网后刷新或点击状态重试。请保持页面直至显示“已同步”。
- D1 快照请求上限 1.5 MB（含 JSON 包装），较大的 AI 对话需要清理或后续拆表。单个附件经过 Base64 后请求不得超过 12 MiB。加密附件在浏览器加密后上传；未加密附件、工作台数据与 AI 对话存于云端。AI API Key 仍仅留在本地，但导出的备份仍包含明文 Key。
- 为避免快照冲突或恢复失败造成附件永久丢失，删除资料时暂不删除 R2 中的旧对象。长期使用会积累孤立文件，占用 R2 空间；需后续实现安全的垃圾回收。定期保留独立备份。
