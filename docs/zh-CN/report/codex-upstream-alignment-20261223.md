# Codex 0.180.0 与 CodexManager 的兼容性差异（2026-12-23）

**两批兼容性修复已实现。** 2026-12-24 再次核对 GitHub 稳定版、提交与 npm latest，均对应 0.180.0。下文保留第一批修复前的复现结果。

## 比较范围

- 从[上次报告](codex-upstream-alignment-20261106.md)的 [0.167.0](https://github.com/openai/codex/blob/086ccc833bc9cf01024ad2dd6af7dbd421b6bf9a/codex-rs/codex-api/src/common.rs#L281-L372) 对照 [0.180.0 稳定版](https://github.com/openai/codex/releases/tag/rust-v0.180.0)，后者的提交为 `cc8ab2ea5654c15673ca3095fee461c88429a0c3`。GitHub Release 与 npm `@openai/codex` 的 latest 一致。本机 `codex --version` 为 0.179.0。
- 本地基线为 `65c92d17f251a9e8820bdfc5ecde85e82e35a725` 加分析时已有的工作区改动。本文核对官方公开客户端与本项目的交界处，包括 Responses、WebSocket、用量、模型目录及 provider 配置。未获取 ChatGPT 服务端私有实现。
- [两个 tag 的 GitHub 对比](https://github.com/openai/codex/compare/rust-v0.167.0...rust-v0.180.0)只返回了 300 个文件条目。下文依据固定版本的具体源文件和本地函数复现，未逐项审查所有提交。只对[当时的 main](https://github.com/openai/codex/blob/11be221f5a8623e7a9e32b446a26106eec7ccca4/codex-rs/codex-api/src/common.rs)额外核对了请求字段。

## 本地修复与验证

| 场景 | 修复后的行为 | 测试依据 |
| --- | --- | --- |
| WebSocket 续接 | 识别仅有错误码的失效 ID，保留旧版消息匹配。恢复时检查历史完整性和已交付内容。 | [跨连接恢复与工具结果](../../../crates/service/src/http/tests/responses_websocket_tool_context_tests.rs) |
| 首条图文指令 | 只提取连续且无附加字段的纯文本指令，保留混合消息和后续消息顺序。 | [请求重写测试](../../../crates/service/src/gateway/request/official_responses_http_tests.rs) |
| 缓存时长 | 普通 Codex Responses 保留显式的 `30m` 和 `12h`。旧 compact 白名单保持不变。 | [原生 WS 帧](../../../crates/service/src/http/responses_websocket_tests.rs)、[HTTP 转 WS](../../../crates/service/src/gateway/upstream/attempt_flow/transport_tests.rs) |
| 预算与工作区策略 | 按[结构化错误码](../../../crates/service/src/gateway/provider_rejection.rs)区分拒绝和限流。HTTP 400、403、429 对完整 JSON 错误体的预读最多 64 KiB、2 秒，仍受请求截止时间限制。流已开始时保留原始流错误语义。 | [双账号本地网关](../../../crates/service/tests/gateway_logs/usage_limit_failover.rs)覆盖两种接口、JSON 和 SSE，核对请求次数、客户端错误码、日志状态和账号状态。 |

### 验证记录（2026-12-24）

- 修复前有 4 项定向回归失败。排除本地其他开发任务的改动后，从暂存的网关源码单独构建，18 项单元测试和 10 项网关集成测试通过。双账号 8 个场景和[聚合优先混合路由](../../../crates/service/tests/gateway_logs/hybrid_routing.rs)的 2 个场景均仅访问一次上游，保留拒绝码。普通限流及临时 503 的回退用例也通过。
- `cargo test --workspace --offline --no-fail-fast` 首轮有 3,299 项通过、2 项失败、19 项忽略。失败的是存储包的 `sqlite_account_provider_domains` 和 `failed_reconciliation_rolls_back_models_and_marker`，分别报迁移失败和连接获取超时。用同一测试程序串行、默认并发各重跑一次整个存储包，两次均为 57 项通过、8 项忽略。未修改存储实现，未确定首次失败原因。
- `cargo test -p codexmanager-service gateway --offline -- --test-threads=1` 有 1,275 项通过、1 项忽略。`cargo test -p codexmanager-web --offline` 有 48 项通过。以上测试范围有重叠。
- 另行启用[常驻网关验收](../../../crates/service/tests/remote_gateway.rs)的隔离 SQLite 模式。最初测试依赖已移出内置目录的模型，改用共享测试模型构造函数后通过，覆盖两个接口的 JSON、SSE 和用量持久化。
- [上一轮 CI](https://github.com/qxcnm/Codex-Manager/actions/runs/51333158182/job/158585279013) 在全仓格式检查失败。按 Rust 1.100.1 修正两处换行后，`cargo fmt --all -- --check` 与 `bash scripts/ci/check-websocket-pins.sh` 均通过。[本地推送检查](../../../TESTING.md)能拦截该旧提交，并放行修复后的源码。

## 第一批补丁的修复前证据

### 1. 识别 WebSocket 续接失败的结构化错误码

[官方错误解析](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/responses_websocket.rs#L1038-L1055)按 `previous_response_not_found` 判断可重试，0.167.0 已有该逻辑。[本地终态解析](../../../crates/service/src/http/responses_websocket.rs#L4345-L4485)在修复前先将消息和错误码合并成一个字符串，再要求状态为 400 且文字命中特定英文模式。下面是同一解析函数的离线结果。

| 模拟上游帧 | 本地判断 |
| --- | --- |
| 400，消息为 `Previous response with id 'x' not found.` | 识别为历史缺失 |
| 400，只有 `error.code=previous_response_not_found` | 未识别 |
| 只有该错误码，无状态和消息 | 推断为 502，未识别 |
| 400，该错误码加消息 `Reference expired` | 未识别 |

保留独立的错误码，文字匹配仅作旧版回退。复用[现有历史恢复](../../../crates/service/src/http/responses_websocket.rs#L4142-L4193)，在未输出正文、未中断、原请求有续接 ID 且能验证完整历史时才允许有限重试。补测错误码与消息并存、无缓存、工具结果、已有输出、用户中断和重复失败。不能只删掉 ID 后重发孤立工具结果。

### 2. 保留首条混合消息中的图片与其他非文本内容

[官方消息类型](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/protocol/src/models.rs#L962-L993)可表达多种内容。[本地重写](../../../crates/service/src/gateway/request/official_responses_http.rs#L158-L250)在修复前只收集文本，却移除整条已提取的消息。离线输入为无顶层 `instructions` 的首条 `developer` 消息，含 `input_text` 和 `input_image`，后接普通用户消息。输出只剩文本指令和用户消息，图片消失。

只提升可以无损转换的纯文本消息。混合内容保留原顺序及元数据，继续遵守上游角色约束。上游明确不接受的组合应返回可理解的错误。补测纯文本、混合内容、已有指令和多条连续指令。该结果证明了本地重写丢失，未验证远端是否接受所有角色与内容组合。

### 3. 透传显式缓存时长

[官方请求定义](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/common.rs#L406-L507)中，HTTP 可序列化顶层字段从 15 增至 17，WS 从 17 增至 19。两个通道都新增 `prompt_cache_options` 和 `request_country`。计数排除了 WS 外层 `type` 和标记为 `serde(skip)` 的 `tool_results`。核对时 main 的字段集合与 0.180.0 相同。

- [官方 TTL 枚举](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/protocol/src/turn_input.rs#L285-L292)支持 `{"prompt_cache_options":{"ttl":"30m"}}` 和 `12h`，用于请求新缓存条目的最短保存时间。[本地白名单](../../../crates/service/src/gateway/request/official_responses_http.rs#L663-L721)在修复前过滤了两档值，`prompt_cache_key` 仍保留。[原生 WS](../../../crates/service/src/http/responses_websocket.rs#L1996-L2017)也先经过共享重写，[HTTP 转 WS](../../../crates/service/src/gateway/upstream/attempt_flow/transport.rs#L1674-L1692)无法恢复已经删除的字段。
- 只在普通 Codex Responses 路径保留客户端显式提供的合法值。缺省不补值，旧 `/compact` 和其他 provider 独立处理。覆盖两档值、缺省、错误类型、未知字段过滤及续接。无法从客户端代码推断实际命中率或节费金额。
- [request_country](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/protocol/src/request_country.rs#L6-L54)由可信宿主选择，省略、明确未知和已知国家含义不同。当前过滤了它。缺乏可信来源时保持省略，不接收任意客户端声明，也不根据代理出口推断。

### 4. 分开处理预算、工作区策略与临时服务错误

[官方分类](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/error.rs#L140-L255)区分会话预算、API Key / 项目 / 组织支出上限、工作区策略拒绝和临时容量错误。[官方 HTTP 429 解析](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/api_bridge.rs#L245-L273)还区分 `spend_limit_reached`。

本地模拟无状态的 `response.failed` 携带 `budget_reached` 时得到 502。403 + `inference_hook_denied` 和 429 + `project_spend_limit_exceeded` 都通过了[按状态码判断是否尝试换号的条件](../../../crates/service/src/http/responses_websocket.rs#L4097-L4110)。这里只确认了分支条件，实际换号还受候选账号、已转发事件等条件限制。

修复后，HTTP、SSE 和 WS 共享结构化错误码分类。明确的策略拒绝和预算封顶直接返回原始原因，避免自动换号、误记账号失效或当成短暂网络故障。普通限流沿用既有重试策略。

## 第二批实现（2026-12-24）

### 连接上限与安全重放

[官方握手](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/responses_websocket.rs#L912-L937)返回的 `x-codex-websocket-max-message-bytes` 只适用于本连接。[原生 WS](../../../crates/service/src/http/responses_websocket.rs) 每次握手重新读取，在记录上行载荷前检查最终文本的 UTF-8 字节数，包括首帧、续接、重建历史、重试和中断。等于上限可发送，零有效，缺失或解析失败时不额外限制。接收上限独立生效。

[HTTP 转 WS](../../../crates/service/src/gateway/upstream/attempt_flow/transport.rs) 用未压缩的最终帧检查。发送前确认超限可以回到原 HTTP 请求。原生 WS 超限返回 413。已提交后收到 1009 时不再重放，首个文本事件前报 `websocket_message_too_large`，已有事件后报流中断。转接流已经发出 HTTP 响应头时通过 SSE 错误事件报告。

### 账号支出与平台账单

- [官方快照](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/backend-client/src/client.rs#L908-L928)中的 `spend_control.reached` 与 `individual_limit` 独立。通过已有 `credits_json` 保存规范化快照，RPC 输出 `spendControl`。窗口与额度仍按原逻辑计算。金额保留原字符串，缺省单位兼容 credit，usd 单列，未知单位或缺失状态不推断。显式 null 的个人限额单独显示。
- 重新应用自定义 `cm` 配置时，从同一 `base_url` 生成 `usage_url`，仅 HTTPS 和回环 HTTP。拒绝含用户信息、查询或片段的地址。其他 provider 保持原配置。已有配置不会被后台批量改写。
- [官方契约](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/usage.rs#L12-L99)只接受单个 UTC 月度周期。[本地端点](../../../crates/service/src/gateway/request/local_usage.rs)复用平台密钥认证，限定当前有效 Key 与当前有效用户或项目钱包，不接受查询参数指定归属。按 UTC 月初含、下月月初不含筛选流水。只计 `request_charge`，与不可变快照逐笔核对 USD、actual、实扣与负流水一致。按整数微美元累加，输出六位小数字符串。没有独立的月度美元上限时，`effective_usage_limit` 为 null，`reached` 为 false。余额、Token 上限、充值、基础定价和估算费用均不充当月度上限或实扣。
- 分销关闭、无有效钱包、无流水或账期内有估算、缺快照、核对失败时返回 404 `usage_unavailable`。读取异常返回 503。官方 [provider](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/model-provider/src/usage_endpoint.rs) 将 404 映射为无数据。[app-server](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/app-server/src/request_processors/account_processor/usage.rs) 对普通自定义 provider 显示 HTTP 404，仅对已注册的内建网关使用 `usageUnavailable`。

### 路由与客户端版本

- [路由提示与连接亲和](../../../crates/service/src/gateway/request/codex_routing.rs)只面向官方允许的安全 ChatGPT 域及 `/backend-api/codex/responses`。使用最终模型和模型策略保留的服务等级生成 `x-codex-routing-hint`。按照[官方条件](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/client.rs#L1716-L1732)，Guardian reviewer 省略提示和服务等级。
- 仅信任[握手中的路由 Cookie](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/http-client/src/chatgpt_routing_affinity.rs) `__oailb` 和 `__cflb`。每条连接独立保存，遵循原有路径、域和有效期。只在 reviewer 新建连接且 `client_metadata.parent_response_id` 唯一匹配存活父连接、平台 Key、账号、上游凭据、租户及目标一致时应用。普通请求不携带该状态。关闭父连接即释放，服务不接收客户端任意 Cookie。
- 静态 UA 回退值为 `0.180.0`。既有 npm 同步默认六小时执行一次。持久化上次自动同步的版本，用户自定义值优先。旧库中来源不明的非默认版本按自定义处理。
- [每周一 03:17 UTC 的只读检查](../../../.github/workflows/codex-upstream.yml)也可手动运行。在已配置 GitHub CLI、Python 3 和 curl 的环境中执行 `python scripts/ci/check-codex-upstream.py`。脚本核对 Release、固定提交、npm 和监控文件的 Git blob，版本或内容变化时生成 Actions 警告、摘要及比较链接。没有合入、写仓库、发版或部署权限。人工完成协议和回归验证后再更新脚本中的标签、SHA 与本文。

### 第二批验证记录

- [原生 WS 与账单链路](../../../crates/service/src/http/tests/codex_alignment_tests.rs)覆盖握手限制变更、1009 后不重放、UTC 月度筛选、禁用 Key、换绑钱包、混入估算后的不可用响应。另用[转接测试](../../../crates/service/src/gateway/upstream/attempt_flow/transport_tests.rs)检查中文序列化后的精确边界和发送前回退，用路由模块测试检查角色、凭据范围、来源、过期与连接隔离。
- 在隔离 SQLite 上运行 [remote_gateway](../../../crates/service/tests/remote_gateway.rs)，通过常驻服务访问本地模拟上游。Responses 和 Chat Completions 各执行 JSON、SSE 两次请求，每笔基础价 8 微美元，倍率 1.5，实扣 12 微美元。重启服务后得到 `0.000048` 美元。
- 使用 npm 官方 Windows 0.180.0 二进制、临时 `CODEX_HOME`、测试凭据和隔离的本地服务。通过 app-server 的 `account/rateLimits/read` 读取另一份 48 微美元的合成账单，结果为 `usd`、`0.000048` 和 `unlimited`。没有访问真实账户账单或在线推理。未连接外部 MySQL、PostgreSQL，未向真实 ChatGPT 边缘节点发送 Cookie。
- 前端生产和桌面静态构建、374 项运行时测试、5 项账号操作及导航 Playwright 测试通过。Web 包 48 项测试通过。稳定版检查对照 12 个文件，另以合成变动验证改名、删除、标签移动和 npm 版本不同步时的提醒。

## 保留现状

- 标准 HTTP 的 `thread-id` 与 `x-client-request-id` 沿用原映射。可信宿主未提供 `request_country` 时继续省略。
- [response.metadata](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/sse/responses.rs#L290-L313)可以包含有实际展示含义的通知。本地[前导事件分类](../../../crates/service/src/http/responses_websocket.rs#L3783-L3807)只将 `codex.response.metadata` 等视为可缓冲事件。不能把所有元数据都丢掉或允许重放。先用真实时序样例验证。

## 验证边界与后续跟进

最初分析在临时 Rust 工程中直接使用当前请求重写、WS 序列化模块并提取终态判断和用量解析函数，使用合成 JSON 执行 `cargo run --offline`，退出码为 0。这些结果仅用于描述修复前的函数行为。

修复后，使用隔离的本地数据库和模拟上游执行了真实 HTTP / WebSocket 请求。[协议往返用例](../../../crates/service/tests/gateway_logs/protocol_roundtrip.rs)覆盖 `/v1/responses` 和 `/v1/chat/completions` 的流式、非流式、工具调用和后续结果提交。未使用真实账号或调用在线推理。

后续升级先记录 Release 标签和提交，再对比请求类型、终态分类、WS 握手头、用量结构与 provider 参数。按稳定版本维护样例，单独标注历史遗漏。后续补丁按[网关验收说明](../TESTING.md)覆盖 Responses 与 Chat Completions、流式与非流式、工具调用和多轮续接，再用获准的测试环境验证真实请求。
