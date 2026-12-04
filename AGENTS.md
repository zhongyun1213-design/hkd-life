# 项目约定（hkd-life）

- 每次功能改动完成后：先跑 `node --test tests/*.test.mjs` 和 `npm run typecheck`，再更新 README / PROJECT_HANDOFF。
- 提交前必须确认 `alerts.config.json`、`alerts-state.json`、`alerts-rates.json`、`*.eml` 等本机凭证/日志没有进入 Git。
- 每次更新都要提交并推送到 GitHub：`git add -A && git commit -m "..." && git push origin main`。
- 若改动涉及 Worker / D1，部署时使用临时 `wrangler.local.jsonc`（含真实 D1 id），部署后删除该临时文件；仓库里的 `sync-worker/wrangler.jsonc` 保持占位 id。
