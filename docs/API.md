# API 文档

默认地址 `http://127.0.0.1:4320`。若配置 `LINGUA_PERSONAL_TOKEN`，除 `/health` 外均需请求头 `x-lingua-token`。

错误统一为：

```json
{
  "error": {
    "code": "INVALID_REQUEST",
    "message": "中文可读错误",
    "details": []
  }
}
```

## 系统与总览

- `GET /health`：数据库与 AI 配置状态
- `GET /api/ai/models`：当前业务空间可用于文本任务的模型目录与默认模型
- `GET /api/dashboard`：累计词汇、考试、最近考试和能力维度
- `GET /api/analytics`：客观题正确率、错词、周趋势和掌握分布

## 导入与词汇

- `POST /api/import/preview`：`{type, content, name?}`；XLSX content 为 Base64
- `POST /api/import/confirm`：确认预览结果并事务写入 Batch
- `GET /api/batches`
- `POST /api/batches/:id/analyze`：AI 质量审核与分类
- `GET /api/vocabulary?search=&page=&pageSize=`
- `PATCH /api/vocabulary/:id/validation`：人工接受或拒绝建议

## 试卷与考试

- `POST /api/exams/generate`：`{batchId,title,model}`
- `GET /api/exams`：题库记录及全部历史作答记录
- `GET /api/exams/:id`
- `POST /api/exams/:id/attempts`：`{mode:"exam"|"practice"}`
- `GET /api/attempts/:id`：恢复进度
- `PUT /api/attempts/:attemptId/answers/:questionId`：保存答案、耗时、信心和标记
- `POST /api/attempts/:id/recordings`：Base64 音频、MIME、时长和 questionId
- `POST /api/attempts/:id/submit`
- `GET /api/attempts/:id/results`：提交后逐题答案与解析
- `POST /api/attempts/:id/evaluate`：`{model}`；AI 批改可评估主观题并保存实际模型
- `GET /api/attempts/:id/feedback`

模型错误包括 `MODEL_QUOTA_EXCEEDED`、`MODEL_RATE_LIMITED`、`MODEL_NOT_AVAILABLE`、`MODEL_ACCESS_DENIED`、`MODEL_NETWORK_ERROR`、`MODEL_TIMEOUT`、`AI_RESPONSE_TRUNCATED` 和 `AI_RESPONSE_INVALID`。失败结果不会写入正式试卷。

## 导出

- `GET /api/export/csv`：UTF-8 BOM、RFC 风格转义、公式注入防护
- `GET /api/export/json`
