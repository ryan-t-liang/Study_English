# LINGUA LAB

个人使用的桌面端英语综合评估系统。它把每周词汇导入、AI 词汇审核、六类综合试卷、真实作答记录、口语录音、主观题批改、错题与学习分析串成一个可持续的数据闭环。

## 技术架构

- 桌面端：Tauri 2 + React 19 + TypeScript + Vite
- API：Node.js + Express + Zod
- 数据库：PostgreSQL 17，独立 `lingua_lab` Schema
- AI：OpenAI-compatible Chat Completions 接口，服务端环境变量配置
- 文件：XLSX 在服务端安全解包解析；口语录音保存在 `DATA_DIR`

浏览器和 Tauri 页面只调用 API。AI Key、数据库凭据和完整评分提示词不会进入前端包。

## 本地启动

需要 Node.js 22、Rust/Tauri 构建环境和 PostgreSQL 17。

```bash
cp .env.example .env
npm ci
npm run db:migrate
npm run api:dev
```

另开终端：

```bash
npm run desktop:dev
```

Web 调试可执行 `npm run dev`，访问 `http://127.0.0.1:1420`。

## Docker 后端

```bash
cp .env.example .env
docker compose -f deploy/docker-compose.yml up -d postgres
docker compose -f deploy/docker-compose.yml --profile tools run --rm migrate
docker compose -f deploy/docker-compose.yml up -d api
```

数据库没有向宿主机公开端口；Migration 通过同一 Compose 私有网络中的一次性工具容器执行。
`postgres` 与 `api` 均设置为 `restart: unless-stopped`，Docker Desktop 启动后会自动恢复。`scripts/start-local-backend.sh` 可用于手动恢复本机服务；安装时也可以将等价脚本注册为 macOS LaunchAgent。

## AI 配置

配置 `.env` 中的 `AI_BASE_URL`、`AI_API_KEY` 和 `AI_MODEL`。未配置时，导入、词汇库、考试作答、导出等非 AI 功能仍可使用；AI 分析、组卷和主观题批改会明确返回 `AI_NOT_CONFIGURED`，不会生成伪结果。

AI 流程包括：

- 词汇质量审核与主题分类（原始词和释义不被覆盖）
- 六部分综合考试生成与 Schema 校验
- 服务端缺词补题和数据库覆盖率二次校验
- 写作、翻译及有可靠转写的口语批改
- 基于真实作答记录的学习建议

应用从服务端读取当前业务空间可用于文本生成的模型目录。考试中心可为每次组卷选择模型；学习分析与考试结果页可为主观题批改及个性化建议选择模型。每张试卷和每次 AI 反馈都会固化实际模型名称，历史记录不会因后续切换而改变。额度不足、限流、模型不可用、无权限、网络失败和超时均返回独立中文错误码与提示。

考试中心中的“已生成题库”永久保留每次成功生成的试卷，可预览并重复作答。每次完成后再次考试会创建新的 `exam_attempts` 记录，旧答案和成绩不会覆盖。

## 构建

```bash
npm run build
npm run desktop:build
```

macOS 产物位于：

- `src-tauri/target/release/bundle/macos/LINGUA LAB.app`
- `src-tauri/target/release/bundle/dmg/LINGUA LAB_<version>_aarch64.dmg`

本地构建使用 ad-hoc 签名，没有 Apple notarization。首次在其他 Mac 打开时可能需要在“隐私与安全性”中确认。

## 测试

```bash
npm run typecheck
npm test
DATABASE_URL=postgresql://... npm run db:migrate
DATABASE_URL=postgresql://... npm run test:integration
```

真实样本 `English单词默写回顾.xlsx` 的验收断言为 623 个唯一词、56 个加粗来源标记；测试只读取用户本地文件，不提交到 Git。

更多信息见 [架构说明](docs/ARCHITECTURE.md)、[API 文档](docs/API.md)、[数据字典](docs/DATA_DICTIONARY.md) 和 [测试报告](docs/TEST_REPORT.md)。
