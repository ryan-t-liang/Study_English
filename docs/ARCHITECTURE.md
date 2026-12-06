# 架构与业务边界

## 数据流

1. 用户上传 XLSX/CSV 或粘贴列表，API 解析并返回导入前预览。
2. 确认导入后，在单一数据库事务中写入 Batch、标准词汇、原始 Occurrence 和 Learning Event。
3. AI 分析只写入建议、分类与扩展字段；`original_word`、`original_meaning` 永远保留，标准词修改需要用户确认接口。
4. AI 生成六类 Section。服务端为 AI 未自然覆盖的词补充明确释义题，并在提交事务中按 Question-Vocabulary 映射再次检查 100% 覆盖率。
5. 开始考试生成持久化 Attempt；每次换题和手动保存均 UPSERT AnswerRecord，可恢复进度。
6. 提交后锁定 Attempt，计算客观题成绩并更新基于多次真实作答的词汇掌握度。
7. 主观题 AI 批改独立执行并保存模型、Prompt 版本、维度分和反馈。无可靠转写的口语只保存录音，不评分。

## 一致性措施

- PostgreSQL 外键、唯一约束和 Check 约束保护实体关系。
- 导入与试卷发布使用事务；覆盖率不是前端计算值。
- Answer UPSERT 以 `(attempt_id, question_id)` 幂等。
- API 校验 Question 和 Attempt 属于同一 Exam；提交后拒绝继续改答或上传录音。
- AI 返回值通过 Zod Schema 校验；输入/输出不一致时拒绝写库。
- AI Generation Log 保存 capability、idempotency key、模型、Prompt 版本、状态和结果快照。

## 时间与隐私

数据库使用 `timestamptz` 和服务端时间；周统计按 `Asia/Shanghai`。API Key 仅存在服务端环境变量。口语文件名由 Attempt/Answer UUID 生成，不采用用户输入文件名。

## 能力降级

- 没有 AI 配置：返回 503 和明确中文错误，不伪造组卷或评分。
- 没有 TTS：听力使用浏览器 Speech Synthesis，并在 UI 标明来源。
- 没有可靠 STT/发音服务：保存原始录音，口语发音维度不评分。
