# Codex 0.180.0 与 CodexManager 的兼容性差异（2026-12-23）

**第一批四项修复已在本地实现。** 下文保留修复前的复现结果，便于核对升级前后的行为。第二批为后续建议。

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

## 第二批补丁与功能

| 优先项 | 依据与影响 | 建议验收 |
| --- | --- | --- |
| WS 按连接识别大消息上限 | 官方从[握手响应](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/responses_websocket.rs#L912-L937)读 `x-codex-websocket-max-message-bytes`，[发送前检查序列化字节数](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/responses_websocket.rs#L370-L378)。本地[原生 WS](../../../crates/service/src/http/responses_websocket.rs#L2808-L2833)及[转接通道](../../../crates/service/src/gateway/upstream/attempt_flow/transport.rs#L1780-L1793)丢弃了成功握手的响应。固定 256 MiB 接收上限无法代表远端发送限制。 | 模拟缺失或非法头、刚好等于上限、中文多字节、超限、重连后上限变化、首帧前关闭码 1009。只有确认可以安全重放时才回退。 |
| 账号用量显示支出上限 | [官方快照](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/backend-client/src/client.rs#L802-L831)区分 `spend_control.reached` 和 `individual_limit`，新版[区分 credit 与 usd](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/backend-client/src/client.rs#L908-L928)。[本地解析](../../../crates/core/src/usage/mod.rs#L692-L729)对缺失、false、true 及带个人限额的样例产生相同快照。 | 分开显示额度窗口、个人支出和是否封顶。覆盖未知单位、无个人上限、字段缺失及历史数据，不能把未知解释为未封顶。 |
| 让 Codex 的 `/usage` 展示当前平台用量 | 新版自定义 provider 有 [usage_url](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/model-provider-info/src/lib.rs#L173-L176)，通常指向 `GET /v1/usage/me`。当前 [cm 配置生成](../../../crates/service/src/codex_profile.rs#L2919-L2937)未写入此项。官方要求[单个 UTC 月度周期与美元金额](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/usage.rs#L12-L99)。 | 先明确平台的实际结算口径，按凭据归属隔离用户。验证跨月、无上限、禁用 Key、金额精度。不可将[累计 Token 配额或估算费用](../../../crates/core/src/storage/api_key_quota_limits.rs#L92-L120)直接充当月度美元账单。 |

## 暂缓或保留现状

- 普通 HTTP 的 [thread-id 与 x-client-request-id](../../../crates/service/src/gateway/upstream/headers/codex_headers.rs#L162-L169)共用一个值，[官方标准 HTTP](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/endpoint/responses.rs#L104-L109)也如此。第三方客户端传不同值时另做兼容验证。可选 [x-codex-routing-hint](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/core/src/client.rs#L1716-L1732)依赖最终模型、服务等级和请求角色。它并非通用必填头。
- [response.metadata](https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/codex-api/src/sse/responses.rs#L290-L313)可以包含有实际展示含义的通知。本地[前导事件分类](../../../crates/service/src/http/responses_websocket.rs#L3783-L3807)只将 `codex.response.metadata` 等视为可缓冲事件。不能把所有元数据都丢掉或允许重放。先用真实时序样例验证。
- 已有[中断处理](../../../crates/service/src/http/responses_websocket_control.rs#L10-L56)、[压缩续接用例](../../../crates/service/tests/gateway_logs/compaction.rs#L279-L345)及 [npm 版本同步](../../../crates/service/src/app_settings/gateway.rs#L470-L496)。[静态 UA 默认值](../../../crates/service/src/gateway/core/runtime_config.rs#L103-L104)仍为 0.164.0，运行值可能已变。两个版本的 OAuth 客户端、模型列表请求和连接路由亲和模块文件内容各自相同，其他登录管理代码有变化。没有依据统一替换认证流程或转发任意 Cookie。

## 验证边界与后续跟进

最初分析在临时 Rust 工程中直接使用当前请求重写、WS 序列化模块并提取终态判断和用量解析函数，使用合成 JSON 执行 `cargo run --offline`，退出码为 0。这些结果仅用于描述修复前的函数行为。

修复后，使用隔离的本地数据库和模拟上游执行了真实 HTTP / WebSocket 请求。[协议往返用例](../../../crates/service/tests/gateway_logs/protocol_roundtrip.rs)覆盖 `/v1/responses` 和 `/v1/chat/completions` 的流式、非流式、工具调用和后续结果提交。未使用真实账号或调用在线推理。

后续升级先记录 Release 标签和提交，再对比请求类型、终态分类、WS 握手头、用量结构与 provider 参数。按稳定版本维护样例，单独标注历史遗漏。后续补丁按[网关验收说明](../TESTING.md)覆盖 Responses 与 Chat Completions、流式与非流式、工具调用和多轮续接，再用获准的测试环境验证真实请求。
