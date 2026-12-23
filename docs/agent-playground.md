# Agent Playground 与 Harness

## 使用方式

在账号自动化中选择渠道，先保存账号人设、回复语言及知识库分配，再到 Playground 输入模拟客户消息。这里固定使用 `full` 模式，复用 `agent-engine.ts` 的决策生成、知识检索与产品检索，无需开启正式自动化。

模拟不创建联系人、客户会话、正式消息、任务或发送命令，不访问客户聊天、记忆、资料和真实订单。知识库与产品目录仍是已授权业务数据，Provider 会处理它们与模拟输入。会话及反馈仅允许管理员或有此账号读取权限的主管访问；即使同为主管，也只能访问自己创建的模拟会话。

对话保存于服务器；会话选择器列出当前用户在该账号下最近 50 个模拟会话。每轮生成使用最近 20 轮上下文；更早记录仍可回看，但不进入下一轮提示。生成失败不保存半轮记录，输入保留，重试沿用请求 ID；同一 ID 更换正文会返回冲突。同一会话同时生成时返回忙碌错误，不自动重复调用。

Playground 独立占据设置区整行，桌面左侧为模拟聊天、右侧为 Harness，窄屏先显示聊天再显示规则与样本。仅聊天容器滚动到最新轮次，评分或编辑规则不再触发整页跳动。回复与建议模型、Embedding 模型独立配置；有已分配知识库时检索使用独立 Embedding 连接，没有知识库时不要求配置 Embedding。

模拟生成要求 `decision=auto_reply` 且正文非空；知识缺失时应说明无法核实并澄清。模型返回 `ignore` 或空正文时最多再生成一次；仍无可用回复则返回 502，保留输入，不保存“未回复”的成功轮次。此纠正最多增加一次模型调用费用。历史数据中的正文无论旧决策是否为 `ignore` 都展示，没有正文时显示历史未回复状态及已有决策原因。正式自动化原有的忽略策略与发送门槛保持不变。

## 评分与规则

赞直接保存。踩打开原因弹窗，原因可为空，提交成功后关闭；保存失败保留弹窗与原因，可重试。每轮仅保存当前评分及原因，重新评分覆盖之前评分；这不是不可变的评分历史。正向评分清空旧负向原因。

Harness 聚合当前账号下本人所有模拟会话的赞／踩总数，展示最近 100 条评分，支持按赞／踩筛选，查看原问题、回复、原因、规则版本和当轮规则。旧评分无需回填即可展示。评分成功后重新读取样本；样本读取失败单独提示并保留已载入内容，可刷新重试，不将已保存评分报成提交失败。“加入规则草稿”把所选负向原因追加到编辑区，仍需人工整理并显式保存，不自动训练或修改生效规则。

反馈仅是人工评测记录，不自动改写规则或微调模型。编辑 Harness 规则后显式保存，下一轮生成使用新版本。正式自动回复及跟进同样读取账号规则；历史已生成的回复和排队内容不会因此重算。人设、回复语言、知识库继续由原账号配置保存；回复建议 Agent 的专属策略仍使用原入口。

内置约束由现有 Agent 提示负责，界面提供只读摘要；附加规则不能覆盖事实约束或实际执行权限。规则保存使用乐观版本检查，并写入审计日志。出现冲突时，“载入最新版本”只更新版本基准，保留当前草稿，请人工合并后再保存。

每轮 `context_snapshot` 保存实际生成输入，包括规则文本、版本、人设、语言、模型、检索知识和产品，以及当轮有限历史；不保存 Provider 密钥。界面提供当轮规则文本与模型，完整快照存储在独立评测表供后续评测使用。当前没有自动评测分数、反馈导出、共享他人模拟会话或模型训练流程。

## API

所有接口均在 `/api/v1/accounts/:id/agent-playground` 下，要求用户身份、管理员／主管角色及对应账号权限，不接受 API Key。

| 路径 | 方法 | 内容 |
| --- | --- | --- |
| `/rules` | GET | 当前规则及 `revision`，首次为空、版本为 0 |
| `/rules` | PUT | `{instructions, revision}`，规则最多 8000 字，冲突返回 409 |
| `/feedback` | GET | 本账号本人跨会话评分总数及最近 100 条样本，含原问答、原因与规则摘要 |
| `/sessions` | GET / POST | 最近 50 个自己的会话／创建空会话 |
| `/sessions/:sessionId` | GET | 自己的模拟会话完整轮次，含反馈及快照 |
| `/sessions/:sessionId/turns` | POST | `{requestId, text}`，UUID 请求 ID，消息 1–8000 字 |
| `/sessions/:sessionId/turns/:turnId/feedback` | PUT | `{vote:"up"或"down", reason?}`，原因最多 2000 字 |

数据库迁移 `118_agent_playground.sql` 由 API 与 Worker 的现有启动迁移统一执行，增加 `agent_harness_rules`、`agent_playground_sessions`、`agent_playground_turns`。模拟会话跟随创建用户或账号删除，规则跟随账号删除；本次未提供独立清理入口。

迁移 `119_agent_embedding_provider.sql` 新建 `agent_embedding_provider_settings`，一次性继承原 Provider 的连接凭据与嵌入模型，使用迁移标记避免重启覆盖或重新启用配置。回复接口保留 `/api/v1/admin/agent-provider` 与 `/:provider`，新增同结构的 `/api/v1/admin/agent-embedding-provider` 与 `/:provider`（GET 列表、PUT 保存，`model` 为嵌入模型）。两组启用互相独立；旧回复配置中的 `embedding_model` 只保留兼容字段，不再控制检索。API Key 留空保留原值，审计不包含密钥。

Embedding 仍要求 1536 维。更换模型后须重新上传文档、重新保存 FAQ 完成索引；即使同为 1536 维，不同模型的向量也不应混用。目前不提供自动重建索引或切换模型的事务化回填。

## 验收

`/ui-lab` 使用 `playground-fixture.ts` 内存样例，可操作两组独立 Provider、规则、模拟发送、逐条评分、Harness 样本和原因弹窗，不读取登录态或调用客户、消息、Provider API。

在根目录执行 `node scripts/test-agent-playground-browser.mjs`，以真实组件和模拟 HTTP 验证两组 Provider 独立保存、规则冲突保留草稿、失败重试沿用 ID、赞／踩更新到 Harness、空原因提交、负向原因加入草稿、失败保留原因、Escape 关闭及焦点恢复、刷新恢复，以及桌面、390px、320px 与横屏布局。截图位于 `outputs/agent-playground/`。

在 `services/api` 执行 `node --import tsx --test test/agent-playground.test.ts test/agent-providers.test.ts`，验证权限、会话归属、版本冲突、幂等、空回复纠正与失败、独立 Embedding 调用和独立 Provider 保存；完整回归仍需运行该目录 `npm test`、`npm run build` 和根目录 `npm run lint`、`npm test`、`npm run test:ui`。

设置 `PLAYGROUND_PG_BIN` 为本机 PostgreSQL bin 目录后，执行 `node --import tsx --test test/agent-playground.postgres.test.ts`。该测试创建独立临时数据库，使用真实路由与 SQL 验证迁移幂等、并发规则保存、账号／用户隔离、锁竞争、空原因反馈、生成重试、失败回滚和账号删除清理；不会连接业务数据库，结束后停止并清理临时实例。未设置此变量时默认跳过。

本轮已通过 PostgreSQL 14 独立实例回归（含独立 Provider 迁移、空安装和评分隔离）、四种视口 Playground 交互回归、五种视口组件验收、前后端构建、前端 42 项测试、后端 445 项测试（另 9 项环境测试默认跳过）；lint 为 0 错误、53 条存量警告。实际开发页在 1440px、390px 下的独立配置、空原因反馈和跨会话 Harness 交互通过，无业务 API 请求及页面脚本异常。真实 Provider、浏览器 200% 缩放、手机软键盘和跨浏览器人工验收尚未完成。
