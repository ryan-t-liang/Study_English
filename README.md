# 时光（Desktop Time Tracker）

Tauri + React + TypeScript 桌面工时工具。正式数据通过 HTTPS Node API 写入 PostgreSQL `time_tracker` Schema；DMG 不包含数据库凭据、SSH 配置或设备令牌。

## 架构

- `src/`：今日计时、项目、服务端分页记录、全量筛选 CSV、北京时间统计和设置。
- `server/`：设备认证、API、数据库事务和审计。
- `migrations/`：有迁移账本的增量 PostgreSQL Migration。
- `src-tauri/`：Keychain API 代理、macOS 窗口、Menu Bar、开机启动和关闭到菜单栏。
- `deploy/`：隔离 UAT API Compose 与 Nginx location。

同一用户的写入先获得 PostgreSQL transaction advisory lock。`time_entries_one_running_per_user` 保证唯一运行记录；`time_entries_no_overlap_per_user` 使用 `[start,end)` 排他区间保证任何有效工时不重叠。

## 本地开发

```bash
npm install
export DATABASE_URL='postgresql://...'
npm run db:migrate
export TIME_TRACKER_DEV_USER_ID='00000000-0000-4000-8000-000000000001'
npm run api:dev
```

另开终端执行：

```bash
npm run desktop:dev
```

固定开发用户只在 `TIME_TRACKER_AUTH_MODE=development` 且 `NODE_ENV` 不是 `production` 时生效。正式模式只接受可撤销设备令牌。

## 测试与构建

```bash
npm run typecheck
npm test
DATABASE_URL='postgresql://test...' npm run test:integration
npm run build
npm run desktop:build
```

DMG 位于 `src-tauri/target/release/bundle/dmg/`。当前使用 ad-hoc 签名，可做受控安装；公开分发仍需 Apple Developer ID 与 notarization。

V3.1.1 Final 的冻结结论、完整回归结果和已知问题记录见 [docs/V3.1.1-FINAL-TEST-REPORT-2026-12-02.md](docs/V3.1.1-FINAL-TEST-REPORT-2026-12-02.md) 与 [docs/V3.1.1-FINAL-ISSUES-2026-12-02.md](docs/V3.1.1-FINAL-ISSUES-2026-12-02.md)。V3.1 基线记录保留在 [docs/V3.1-RELEASE-2026-12-02.md](docs/V3.1-RELEASE-2026-12-02.md)。

V3.1.1 的桌面交互与图标热修验证见 [docs/V3.1.1-UI-HOTFIX-2026-12-02.md](docs/V3.1.1-UI-HOTFIX-2026-12-02.md)。
