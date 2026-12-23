# Agent Playground 与 Harness

## 使用方式

在账号自动化中选择渠道，先保存账号人设、回复语言及知识库分配，再到 Playground 输入模拟客户消息。这里固定使用 `full` 模式，复用 `agent-engine.ts` 的决策生成、知识检索与产品检索，无需开启正式自动化。

模拟不创建联系人、客户会话、正式消息、任务或发送命令，不访问客户聊天、记忆、资料和真实订单。知识库与产品目录仍是已授权业务数据，Provider 会处理它们与模拟输入。会话及反馈仅允许管理员或有此账号读取权限的主管访问；即使同为主管，也只能访问自己创建的模拟会话。

对话保存于服务器；会话选择器列出当前用户在该账号下最近 50 个模拟会话。每轮生成使用最近 20 轮上下文；更早记录仍可回看，但不进入下一轮提示。生成失败不保存半轮记录，输入保留，重试沿用请求 ID；同一 ID 更换正文会返回冲突。同一会话同时生成时返回忙碌错误，不自动重复调用。

## 评分与规则

赞直接保存。踩打开原因弹窗，原因可为空，提交成功后关闭；保存失败保留弹窗与原因，可重试。每轮仅保存当前评分及原因，重新评分覆盖之前评分；这不是不可变的评分历史。正向评分清空旧负向原因。

反馈仅是人工评测记录，不自动改写规则或微调模型。编辑 Harness 规则后显式保存，下一轮生成使用新版本。正式自动回复及跟进同样读取账号规则；历史已生成的回复和排队内容不会因此重算。人设、回复语言、知识库继续由原账号配置保存；回复建议 Agent 的专属策略仍使用原入口。

内置约束由现有 Agent 提示负责，界面提供只读摘要；附加规则不能覆盖事实约束或实际执行权限。规则保存使用乐观版本检查，并写入审计日志。出现冲突时，“载入最新版本”只更新版本基准，保留当前草稿，请人工合并后再保存。

每轮 `context_snapshot` 保存实际生成输入，包括规则文本、版本、人设、语言、模型、检索知识和产品，以及当轮有限历史；不保存 Provider 密钥。界面提供当轮规则文本与模型，完整快照存储在独立评测表供后续评测使用。当前没有自动评测分数、反馈导出、共享他人模拟会话或模型训练流程。

## API

所有接口均在 `/api/v1/accounts/:id/agent-playground` 下，要求用户身份、管理员／主管角色及对应账号权限，不接受 API Key。

| 路径 | 方法 | 内容 |
| --- | --- | --- |
| `/rules` | GET | 当前规则及 `revision`，首次为空、版本为 0 |
| `/rules` | PUT | `{instructions, revision}`，规则最多 8000 字，冲突返回 409 |
| `/sessions` | GET / POST | 最近 50 个自己的会话／创建空会话 |
| `/sessions/:sessionId` | GET | 自己的模拟会话完整轮次，含反馈及快照 |
| `/sessions/:sessionId/turns` | POST | `{requestId, text}`，UUID 请求 ID，消息 1–8000 字 |
| `/sessions/:sessionId/turns/:turnId/feedback` | PUT | `{vote:"up"或"down", reason?}`，原因最多 2000 字 |

数据库迁移 `118_agent_playground.sql` 由 API 与 Worker 的现有启动迁移统一执行，增加 `agent_harness_rules`、`agent_playground_sessions`、`agent_playground_turns`。模拟会话跟随创建用户或账号删除，规则跟随账号删除；本次未提供独立清理入口。

## 验收

`/ui-lab` 使用 `playground-fixture.ts` 内存样例，可操作规则、模拟发送、逐条评分和原因弹窗，不读取登录态或调用客户、消息、Provider API。

在根目录执行 `node scripts/test-agent-playground-browser.mjs`，以真实组件和模拟 HTTP 验证规则冲突保留草稿、失败重试沿用 ID、赞／踩更新、空原因提交、失败保留原因、Escape 关闭及焦点恢复、刷新恢复，以及桌面、390px、320px 与横屏布局。截图位于 `outputs/agent-playground/`。

在 `services/api` 执行 `node --import tsx --test test/agent-playground.test.ts`，验证权限、会话归属、版本冲突、幂等与模拟隔离；完整回归仍需运行该目录 `npm test`、`npm run build` 和根目录 `npm run lint`、`npm test`、`npm run test:ui`。

设置 `PLAYGROUND_PG_BIN` 为本机 PostgreSQL bin 目录后，执行 `node --import tsx --test test/agent-playground.postgres.test.ts`。该测试创建独立临时数据库，使用真实路由与 SQL 验证迁移幂等、并发规则保存、账号／用户隔离、锁竞争、空原因反馈、生成重试、失败回滚和账号删除清理；不会连接业务数据库，结束后停止并清理临时实例。未设置此变量时默认跳过。

本轮已通过 PostgreSQL 14 独立实例回归、四种视口 Playground 交互回归、五种视口组件验收、前后端构建、前端 42 项测试与后端完整套件；lint 为 0 错误、53 条存量警告。真实 Provider、浏览器 200% 缩放、手机软键盘和跨浏览器人工验收尚未完成。
