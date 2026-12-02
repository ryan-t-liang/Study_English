# 时光 UI V2 与功能补齐验收

日期：2026-12-02（Asia/Shanghai）

## 环境与范围

- 基线：`68872ba`，在现有 `time_entry` 项目内增量修改
- 客户端：macOS Apple Silicon，Tauri 2 release `.app`
- 视口：540 × 760、1100 × 800
- 数据：隔离 UAT PostgreSQL 17.8 的既有 `time_tracker` schema
- 未重建数据库模型，未修改核心唯一运行索引和 Start/Switch/Stop 语义
- 自动化测试技能用于 P0/P1 流程、真实数据库、视觉和回归验收

## 结果摘要

| 模块 | 结果 | 证据 |
| --- | --- | --- |
| 紧凑 macOS UI | Pass | 540 × 760 无横向溢出、按钮无遮挡 |
| 大窗口 | Pass | 内容居中，不拉伸为后台式布局 |
| 底部导航 | Pass | 今日、项目、记录、统计 |
| 快捷键 | Pass | ⌘K 聚焦搜索，⌘N 打开新建任务 |
| 秒表稳定性 | Pass | 连续更新 2 秒，任务 DOM 与滚动位置不变 |
| Save & Start | Pass | 任务插入与计时切换在同一事务 |
| 项目/任务管理 | Pass | 编辑、完成、重开、归档、恢复及运行中归档阻止 |
| 工时管理 | Pass | 补录、修改、删除、重叠拒绝、审计写入 |
| 统计 | Pass | 日/周/月/自定义范围，按区间交集计算 |
| CSV | Pass | 实际下载 `time-entry-2026-12-02.csv`，156 bytes |
| Menu Bar | Pass | 当前任务与实时计时标题、停止和最近任务菜单 |
| 编译 | Pass | TypeScript、Vite、Cargo check、Tauri release build |

## 新增功能 API 验收

14 项真实数据库检查全部通过：

1. 新建项目。
2. 编辑项目名称。
3. 创建任务并立即开始。
4. Dashboard 恢复当前运行任务。
5. 创建第二任务。
6. 自动切换任务。
7. 手动停止。
8. 完成任务。
9. 重新打开任务。
10. 运行中项目归档返回 409。
11. 手动补录工时。
12. 重叠补录返回 409。
13. 调整并删除工时，写入审计。
14. 任务归档状态持久化。

## 截图证据

### 紧凑首页

![紧凑首页](qa-evidence/2026-12-02-v2/01-home-compact.png)

### 运行计时

![运行计时](qa-evidence/2026-12-02-v2/02-running-compact.png)

### 新建任务

![新建任务](qa-evidence/2026-12-02-v2/03-new-task-sheet.png)

### 工时记录

![工时记录](qa-evidence/2026-12-02-v2/04-entries-compact.png)

### 范围统计

![统计](qa-evidence/2026-12-02-v2/05-reports-compact.png)

### 大窗口

![大窗口](qa-evidence/2026-12-02-v2/06-home-wide.png)

### macOS Menu Bar 实时计时

![菜单栏](qa-evidence/2026-12-02-v2/07-menubar-cropped.png)

## 数据映射

本产品的数据链路为：

`User → Project → Task → TimeEntry → Dashboard / Entries / Reports / Menu Bar`

菜单栏最近任务由 Dashboard 中任务的最后启动时间排序得到；点击后仍调用同一服务端 Start/Switch 事务。

## 清理要求

所有 `Mac App *`、`Mac 原生 *` 测试项目、任务、工时与本轮审计在截图和回归结束后清理；只保留空测试用户与 schema。

