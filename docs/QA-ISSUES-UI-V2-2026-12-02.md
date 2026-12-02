# 时光 UI V2 缺陷记录

## Functional Issues

| ID | 严重度 | 标题 | 实际结果 | 状态 |
| --- | --- | --- | --- | --- |
| TT-V2-001 | S2 | 任务状态参数被同时推断为枚举和文本 | Complete/Reopen 返回 PostgreSQL 400 | 已显式绑定 `task_status`；14 项 API 回归通过 |
| TT-V2-002 | S3 | 菜单栏最近任务初版按创建顺序 | 最近切换任务可能不在前列 | 已按 `MAX(time_entries.started_at)` 排序 |
| TT-V2-003 | S3 | 当前任务今日累计初版不逐秒更新 | 秒表更新但任务今日值静止 | 已用独立 `LiveDuration` 更新，不重绘任务树 |

## Design Consistency Issues

| ID | 严重度 | 检查 | 结果 |
| --- | --- | --- | --- |
| TT-DESIGN-001 | S4 | 540 × 760 内容溢出 | 未发现 |
| TT-DESIGN-002 | S4 | 大面积阴影/渐变/无效留白 | 已移除 |
| TT-DESIGN-003 | S4 | 大窗口后台式横向拉伸 | 已通过最大内容宽度和浮动底栏控制 |

## Remaining Gaps

- 正式多用户 Session 尚未接入，当前仍是受控单用户测试 Header。
- DMG 仍依赖独立 API，不包含安全 sidecar。
- Windows System Tray 尚未实机验证。
- Apple Developer ID 签名与 notarization 尚未配置。

## 先前结论修正

先前问题文档中的 `TT-GAP-001`、`002`、`005`、`007` 已在本轮关闭：工时调整、项目任务状态管理、CSV 和事务化 Save & Start 均已实现并验证。
