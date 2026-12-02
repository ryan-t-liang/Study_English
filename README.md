# 时光（Desktop Time Tracker）

独立的 Tauri + React + TypeScript 桌面工时管理应用。正式数据由独立 Node API 写入既有 PostgreSQL 实例的 `time_tracker` schema；桌面包不包含数据库凭据，也不会使用 LocalStorage 保存业务数据（LocalStorage 仅保存外观主题）。

## 架构

- `src/`：桌面 UI，包含今日计时、项目、工时明细、统计和设置。
- `server/`：独立 API 与计时事务服务。Start/Switch/Stop 都以数据库时间戳为事实来源。
- `migrations/`：独立 schema 的可追踪 PostgreSQL Migration；不会修改宿主数据库中的其他业务表。
- `src-tauri/`：macOS 主窗口、Menu Bar、关闭到菜单栏、停止计时与状态同步。

同一用户的 Start/Switch/Stop 先获取 PostgreSQL transaction advisory lock。数据库部分唯一索引 `time_entries_one_running_per_user` 是第二层保护。切换在同一事务、同一时间戳完成，失败时整笔回滚。

## 本地启动

不要创建新数据库。先确认获准复用的 PostgreSQL `DATABASE_URL`，并把 `.env.example` 复制为未跟踪的 `.env`：

```bash
npm install
set -a; source .env; set +a
npm run db:migrate
npm run api:dev
```

另开终端：

```bash
npm run desktop:dev
```

首次使用前需在 `time_tracker.users` 插入受控的用户记录；开发默认 UUID 是 `00000000-0000-4000-8000-000000000001`。该步骤应由环境管理员执行，不由应用静默 Seed。

## 验证与打包

```bash
npm run typecheck
npm test
npm run build
npm run desktop:build
```

macOS 安装包位于 `src-tauri/target/release/bundle/dmg/`。未配置 Apple Developer 签名时，构建产物只能用于本机开发验证；正式分发需要 Developer ID 签名与 notarization。

## 当前边界

- 已完成核心数据库模型、唯一运行约束、自动切换事务、恢复运行状态、项目/任务创建、计时、历史明细、7 日统计、主题与 Menu Bar 基础能力。
- Migration 只提交未执行；没有数据库授权前不会连接或修改现有实例。
- 手动补录/编辑/删除、归档 UI、CSV 实际写盘、完整中英文切换、Windows Tray 验证和签名公证仍需后续完成。
- 当前开发身份头仅适用于本地单用户 MVP；多用户发布前必须接入服务端 Session，不得信任客户端用户 ID。
