# 时光桌面工时 App — 真实环境验收记录

日期：2026-12-02（Asia/Shanghai）

## 测试环境

- 客户端：macOS Apple Silicon，Tauri 2 release `.app`
- UI 自动化：Google Chrome，1360 × 900
- API：本机 `127.0.0.1:4318`，通过 SSH 临时隧道访问数据库
- 数据库：服务器现有隔离 UAT PostgreSQL 17.8；只新增独立 `time_tracker` schema
- 数据：运行时生成的 `QA-*` 项目、任务和工时；验收结束已清理
- Production、Nginx 和 ProjectAI 业务表：未修改

## 结果摘要

| 范围 | 状态 | 结果 |
| --- | --- | --- |
| Migration | Pass | Schema、类型、表、索引和唯一运行约束创建成功 |
| 单元测试 | Pass | 4/4 |
| TypeScript | Pass | `tsc -b` 无错误 |
| Web build | Pass | Vite production build 成功 |
| macOS build | Pass | `.app` 与 Apple Silicon `.dmg` 生成成功 |
| API 核心计时 | Pass | 9 项核心检查通过 |
| API 重启恢复 | Pass | 运行任务及原始 `startedAt` 恢复成功 |
| 跨午夜统计 | Pass | 23:30–01:00：当日 3600 秒，累计 5400 秒 |
| 真实 UI | Pass | 首页、停止、Save & Start、明细、报表通过 |
| 原生 Tauri 连接 | Pass | 修复 CORS 后 `tauri://localhost` 成功读取真实 API |
| 数据清理 | Pass | 12 工时、7 任务、4 项目、1 临时用户已清理 |

## 核心用例

| ID | 优先级 | 用例 | 结果 |
| --- | --- | --- | --- |
| TT-001 | P0 | 创建项目和任务 | Pass |
| TT-002 | P0 | Save & Start 创建后立即运行 | Pass |
| TT-003 | P0 | 重复 Start 不重置、不新增记录 | Pass |
| TT-004 | P0 | A → B 自动切换使用完全相同的时间戳 | Pass |
| TT-005 | P0 | 三个并发 Start 后仅一条运行记录 | Pass |
| TT-006 | P0 | 手动 Stop 写入结束时间 | Pass |
| TT-007 | P0 | 已完成任务不能重新启动 | Pass |
| TT-008 | P0 | 失败的 Start 不改变原运行任务 | Pass |
| TT-009 | P0 | API 重启后恢复运行任务 | Pass |
| TT-010 | P0 | 跨午夜区间按自然日交集统计 | Pass |
| TT-011 | P1 | 首页项目任务树与实时计时 | Pass |
| TT-012 | P1 | 工时明细读取数据库记录 | Pass |
| TT-013 | P1 | 近七日统计与项目占比渲染 | Pass |
| TT-014 | P1 | 原生 Tauri App 访问 API | Pass after fix |
| TT-015 | P1 | 控制台无资源错误 | Pass after fix |

## 分步截图证据

### 1. API 重启后恢复运行任务

![运行状态恢复](qa-evidence/2026-12-02/01-running-recovered.png)

### 2. 手动停止后进入空状态

![停止计时](qa-evidence/2026-12-02/02-stopped.png)

### 3. 新建任务并立即开始

![保存并开始](qa-evidence/2026-12-02/03-save-and-start.png)

### 4. 工时记录持久化

![工时记录](qa-evidence/2026-12-02/04-entries.png)

### 5. 初次统计报表检查

![统计报表](qa-evidence/2026-12-02/05-reports.png)

### 6. 跨日算法与 favicon 修复后回归

![报表回归](qa-evidence/2026-12-02/06-report-fixed.png)

## 数据映射

本产品没有管理后台、SKU、模型或 AI 生成结果，对应的 `Model → Size → Channel → SKU → URL → Result` 映射不适用。实际映射为：

`User → Project → Task → TimeEntry → Dashboard / Entries / Reports`

所有 API 和数据库记录均以同一 `user_id` 约束；任务通过复合外键绑定项目 owner，工时通过复合外键绑定任务 owner。

## 清理结果

验收结束后数据库计数为：

- `time_entries = 0`
- `tasks = 0`
- `projects = 0`
- 临时跨日用户已删除
- 受控空测试用户保留，便于下一轮验收

