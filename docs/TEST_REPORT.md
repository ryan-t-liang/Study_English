# 测试报告 — 2026-12-08

## 已通过

- TypeScript 严格类型检查
- React/Vite production build
- Tauri release build、ad-hoc 签名、`.app` 和 Apple Silicon `.dmg` 生成
- 实际启动 release 版 `LINGUA LAB.app`，验证学习总览、词汇库、每周导入、考试中心、学习分析和系统设置均可见并从真实 API 读取数据
- 验证本地 PostgreSQL/API 健康检查、容器持久卷、`restart: unless-stopped` 与 macOS 登录启动恢复；API 停止时页面提供“重新连接”入口
- 真实 PostgreSQL 17 Migration 0001/0002
- PostgreSQL 事务、历史 Occurrence、Answer UPSERT 幂等验证
- Paste/CSV 解析、引号与逗号处理
- 词汇疑似拼写建议不覆盖原始值
- 客观题大小写与多选顺序归一化评分
- AI 试卷必须包含六个 Section 的 Schema 验证
- AI 返回字段别名、字符串评分标准和缺省数组的安全归一化验证
- 当前业务空间模型目录读取：195 个原始模型，过滤不兼容模态后 141 个文本模型
- 模型额度不足、模型不可用与限流错误分类测试
- 真实 `qwen-plus` 组卷成功：6 个 Section、617 道题、623/623 词汇覆盖，模型与响应快照写入审计日志
- 题库列表返回全部试卷及全部作答历史；重复作答不会覆盖旧记录
- 未配置 AI 时返回 503 `AI_NOT_CONFIGURED`
- 个人令牌缺失/错误时返回 401
- API 导入预览、确认写库、Dashboard 查询冒烟
- 真实 `English单词默写回顾.xlsx`：623 条、623 个唯一词、56 个加粗来源标记
- `npm audit --omit=dev`：0 个生产依赖漏洞

## 验证边界

- 已使用用户提供的百炼业务空间 Key 完成真实 `qwen-plus` 调用；Key 仅存在本机忽略文件与运行容器环境，未写入 Git、日志或测试证据。
- 学习分析中的成绩、趋势和词汇掌握度为 PostgreSQL 确定性统计，不调用大模型；主观题批改和个性化学习建议使用用户在页面选择的模型。
- 浏览器 TTS 的声音质量依赖 macOS 可用语音；界面明确标识该降级来源。
- 口语仅保存录音。没有可靠 STT/发音服务时不生成自动发音分数，这是刻意的真实性边界。

## 产物

- App：`src-tauri/target/release/bundle/macos/LINGUA LAB.app`
- DMG：`src-tauri/target/release/bundle/dmg/LINGUA LAB_0.1.0_aarch64.dmg`
