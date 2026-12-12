# Environment and Runtime Configuration

## 目标

本文档用于集中说明 CodexManager 的环境变量加载规则、设置页持久化规则，以及常用配置项的推荐改法。

源码中的 `CODEXMANAGER_*` 常量仍是最终准入标准；本文档负责给协作者提供稳定入口，不替代源码校验。

## 配置来源与优先级

当前配置来源主要有四层：

1. 系统环境变量 / 启动命令环境变量
2. 可执行文件同目录环境文件：`codexmanager.env` -> `CodexManager.env` -> `.env`
3. `app_settings` 持久化表
4. 桌面端设置页的专属设置卡片 / 高级环境变量编辑器

实际生效优先级可概括为：

- 当前进程已存在环境变量（包括启动前系统环境变量，以及启动时从 `env` 文件读入的值）
- 专属设置卡片 / 持久化 `envOverrides`
- 代码默认值

补充规则：

- 环境文件只会注入“当前进程尚未定义”的变量
- 进程启动后，设置页保存的 `envOverrides` 只会补齐“当前进程还没有”的变量
- 桌面端当前已改为 `env` 优先：如果进程里已经有同名 `CODEXMANAGER_*` 变量，设置页持久化配置不会再覆盖它
- 支持热更新的 service 运行时配置会立即 reload，但同名 `env` 已存在时会优先沿用 `env`
- bootstrap 级变量仍要求在进程启动前准备好

## env 文件放哪

当前进程会按下面顺序在“可执行文件同目录”查找环境文件：

- `codexmanager.env`
- `CodexManager.env`
- `.env`

也就是说：

- 启动桌面端程序时，`env` 文件要放在桌面端实际可执行文件所在目录
- 启动 `codexmanager-start` / `codexmanager-service` / `codexmanager-web` 时，`env` 文件也要放在对应可执行文件旁边
- 三种文件名只会命中一个，优先推荐统一使用 `codexmanager.env`

## 建议如何修改配置

### 优先走设置页的项目

以下变量已有专属设置卡片，不建议再通过通用环境变量编辑器修改：

- `CODEXMANAGER_SERVICE_ADDR`
- `CODEXMANAGER_ROUTE_STRATEGY`
- `CODEXMANAGER_UPSTREAM_PROXY_URL`
- `CODEXMANAGER_UPSTREAM_PROXY_BYPASS_HOSTS`
- `CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS`
- `CODEXMANAGER_UPSTREAM_STREAM_TIMEOUT_MS`
- `CODEXMANAGER_SSE_KEEPALIVE_ENABLED`
- `CODEXMANAGER_SSE_KEEPALIVE_INTERVAL_MS`
- 后台任务相关轮询 / worker 变量

补充说明：

- 历史兼容开关已从主线路径移除，后续不再作为设置页或排障入口保留。

### 必须走系统环境或 env 文件的项目

以下变量属于 bootstrap 配置，不能依赖启动后再补：

- `CODEXMANAGER_DB_PATH`
- `CODEXMANAGER_RPC_TOKEN`
- `CODEXMANAGER_RPC_TOKEN_FILE`

## 常用变量分组

### 账户模型资格缓存

- `CODEXMANAGER_ACCOUNT_MODEL_UNSUPPORTED_TTL_SECS`：账户与最终发送模型的资格拒绝缓存有效期，默认 `1800` 秒。未设置、`0`、负数或非法值均回退默认值。支持通过高级环境变量设置；更新只影响之后写入的拒绝记录，已有记录沿用写入时的有效期。该缓存只在当前 service 进程内生效，桌面端内置 service 与独立 service 各自维护；重启后清空，不写入数据库。仅完整的明确模型资格错误会写入，工具模型与参数错误不会影响主模型；已确认完成的成功响应会清除对应账户与模型记录。

### 地址与入口

- `CODEXMANAGER_SERVICE_ADDR`：service 地址，默认 `localhost:48760`
- `CODEXMANAGER_WEB_ADDR`：web 地址，默认 `localhost:48761`
- `CODEXMANAGER_WEB_ROOT`：web 静态资源目录
- `CODEXMANAGER_LOGIN_ADDR`：本地 OAuth 回调监听地址

### Docker containers

- `TZ`: container time zone. Docker images default to `Asia/Shanghai`; compose examples use `${TZ:-Asia/Shanghai}`, so they pass through `TZ` from the deployment environment and fall back to `Asia/Shanghai` when unset. Change it to your own IANA time zone when deploying elsewhere.

### 网关与上游

- `CODEXMANAGER_UPSTREAM_BASE_URL`
- `CODEXMANAGER_UPSTREAM_PROXY_URL`
- `CODEXMANAGER_UPSTREAM_PROXY_BYPASS_HOSTS`
- `CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS`: gateway request total timeout in milliseconds. Default `0` means the service does not cut requests off by total duration.
- `CODEXMANAGER_UPSTREAM_STREAM_TIMEOUT_MS`
- `CODEXMANAGER_REQUEST_GATE_SPLIT_STREAM`: off (`0`) by default. Set to `1` under Settings → Environment and save to queue streaming and non-streaming client requests separately for the same platform key, path and model. Requests with explicit session or continuation identifiers still take both slots, as does a single account candidate with a per-account limit of `1`. This can increase upstream load and rate limiting. Changes do not release in-flight requests. Reset restores the startup value, or `0` if unset.
- `CODEXMANAGER_REQUEST_GATE_WAIT_TIMEOUT_MS`: default `0` adds no separate queue timeout. A positive wait limit in milliseconds lets a request bypass the gate on expiry. The overall deadline and client cancellation still apply.
- `CODEXMANAGER_FRONT_PROXY_MAX_BODY_BYTES`: general front-proxy request-body limit in bytes. Default `0` disables the general limit, while zstd requests remain protected by the separate decompression safety limit.
- `CODEXMANAGER_REQUEST_LOG_PAYLOAD_QUEUE_MAX_BYTES`: memory budget of the request-payload log write queue, counted over all queued bodies that are not yet persisted; accepts `134217728`, `128MiB`, `1GiB`, etc. Default: `min(physical memory, container cgroup limit) / 32`, clamped to 32 MiB–1 GiB. Bodies over the budget are appended in order to `request-log-spill/` next to the database and written later; when disk space is low they are dropped and the Logs page shows a notice. Logging never blocks receiving or forwarding requests; the startup log line `event=request_log_payload_queue_budget` prints the final budget and its source.
- `CODEXMANAGER_FRONT_PROXY_ZSTD_MAX_BODY_BYTES`: safety limit for a zstd request body after decompression, in bytes. Default `268435456` (256 MiB). When zstd encoding is declared, the same limit also bounds reading the compressed body; when the general limit is non-zero, the smaller limit wins. This value must be greater than `0`; `0` or an invalid value falls back to the safe default. Saving it in Settings > Environment variables applies it to subsequent requests immediately.
- `CODEXMANAGER_MAX_TEXT_INPUT_CHARS`: local gateway text-input limit, default `1048576` Unicode characters. Zero, negative, or invalid values fall back to the default. It counts `input` on `/v1/responses`, message content on `/v1/chat/completions` and `/v1/messages`, and `instructions`. Saving it in Settings > Environment variables applies it to subsequent requests immediately; desktop and service modes use the same gateway check. Raise it when needed for long transcripts or compaction requests, for example to `2097152`. This setting is separate from byte-based request-body limits and does not raise the upstream model's token or context limit.
- `CODEXMANAGER_USE_WEBSOCKET_UPSTREAM`: makes ChatGPT `/v1/responses` streaming upstream requests try WebSocket first. Default `0`. This is experimental; failures fall back to HTTP streaming and the path uses the configured upstream proxy and connect timeout. When enabled, a WebSocket stream for one account/upstream target enters a 30-second cooldown unless it receives a complete `response.completed`; requests during the cooldown use HTTP, and only one WebSocket probe is allowed after the cooldown. The cooldown is cleared only by a probe that receives `response.completed`. This controls Manager-to-upstream transport only and never forces a Codex session that has already fallen back to HTTP to upgrade its downstream connection to WebSocket.
- `CODEXMANAGER_SSE_KEEPALIVE_ENABLED`: enables downstream SSE comment keepalives. Default `1`; set `0` to disable them without changing the configured interval. This applies only to streaming SSE responses; non-streaming Images JSON responses still rely on sufficiently long client and reverse-proxy read timeouts.
- `CODEXMANAGER_SSE_KEEPALIVE_INTERVAL_MS`
- `CODEXMANAGER_PROXY_LIST`
- `CODEXMANAGER_ROUTE_STRATEGY`

### Codex image generation

- `CODEXMANAGER_CODEX_IMAGE_GENERATION_ENABLED`: enables the image-generation compatibility path. Default `1`.
- `CODEXMANAGER_CODEX_IMAGE_MAIN_MODEL`: main conversation model used internally by Images API compatibility endpoints. Default `gpt-6-luna`. `auto` and known retired models such as `gpt-5.4-mini` fall back to this concrete default, rather than being forwarded as `auto`.
- `CODEXMANAGER_CODEX_IMAGE_TOOL_MODEL`: image model for native Codex image requests through CM, and the default tool model when an ordinary Images compatibility request omits `model`. Default `gpt-image-2`. Ordinary compatibility requests still give an explicit `model` precedence. `auto` and known retired values fall back to the default. Use an image model such as `gpt-image-2`, `gpt-image-2.5-sunburst` or `gpt-image-2.5-flare`; `gpt-image-2.5` is not a complete official model name, and text models do not belong in this setting.

Notes:

- In Settings → Environment, the image tool model uses a dropdown with the three complete model names above. Unsupported stored values are shown explicitly and cannot be saved until replaced or reset. Saving applies to the next image request without restarting CM or Codex.
- Ordinary `/v1/images/generations` and `/v1/images/edits` compatibility requests use `/v1/responses + image_generation tool` on the account route; native extension requests retain the Images path.
- These compatibility requests do not inject text-model reasoning effort or platform-key text defaults; some upstream image models reject reasoning effort mapped to image complexity. Model selection is forwarded to the tool, though the upstream may report its own internal image model alias.
- In account rotation, Images compatibility requests apply catalog policies to the configured main model after conversion. The tool model does not need a separate text-model catalog entry. Native Images passthrough, aggregate and hybrid routes retain their existing catalog checks.
- Native Codex image generation uses a separate Images request with a client-fixed image model. For JSON Images requests carrying a non-empty `x-codex-image-turn-id`, CM applies the configured image tool model before catalog, access, route and billing checks. This applies to account, aggregate and hybrid routing, including CCSwitch and manually configured providers without CM's local extension marker. Ordinary API requests without this header retain their explicit model; third parties reusing the header also opt into the configured image model. The image main-model setting does not change this native path. See the [source comparison and client limits](../../report/codex-native-image-generation-20261111.md).
- `cm-imagegen` reads the active profile/provider's `experimental_bearer_token` or `env_key`, with legacy top-level bearer and `auth.json` API key fallbacks. ChatGPT sign-in can remain in `auth.json`; do not replace it with a platform key just to use this skill. Update installed copies of `cm-imagegen` to pick up credential and CLI documentation fixes.
- Non-streaming requests return Images JSON (`data[].b64_json`, or `data[].url` for `response_format=url`). Failed or incomplete upstream responses return a JSON error instead of raw SSE with a JSON content type. JSON and multipart edit requests with explicit `stream=true` retain Images streaming events.
- When Codex CLI sends `tools[].type = "image_generation"` natively, the gateway forwards it and does not affect the existing text request path.

## 迁移中的弃用项

以下旧兼容路径已经移除，不再作为配置项继续维护：

迁移方向：

- 项目策略：不再推荐、不再依赖、不再围绕旧兼容开关设计排障路径
- 后续方向：以会话绑定、自动切线程和 `Codex-First` 语义作为主路径

相关决策与设计文档：


### Web 与访问控制

- `CODEXMANAGER_WEB_ADDR`
- `CODEXMANAGER_WEB_ROOT`
- `CODEXMANAGER_WEB_NO_OPEN`
- `CODEXMANAGER_WEB_NO_SPAWN_SERVICE`

补充说明：

- Web 访问密码当前由设置页写入 `app_settings` 的 `web.auth.password_hash`，不是公开环境变量。

### 后台任务与并发

- `CODEXMANAGER_USAGE_POLLING_ENABLED`
- `CODEXMANAGER_USAGE_POLL_INTERVAL_SECS`
- `CODEXMANAGER_GATEWAY_KEEPALIVE_ENABLED`
- `CODEXMANAGER_GATEWAY_KEEPALIVE_INTERVAL_SECS`
- `CODEXMANAGER_TOKEN_REFRESH_POLLING_ENABLED`
- `CODEXMANAGER_TOKEN_REFRESH_POLL_INTERVAL_SECS`
- `CODEXMANAGER_WARMUP_CRON_ENABLED`
- `CODEXMANAGER_WARMUP_CRON_EXPRESSION`
- `CODEXMANAGER_USAGE_REFRESH_WORKERS`
- `CODEXMANAGER_HTTP_WORKER_FACTOR`
- `CODEXMANAGER_HTTP_WORKER_MIN`
- `CODEXMANAGER_HTTP_STREAM_WORKER_FACTOR`
- `CODEXMANAGER_HTTP_STREAM_WORKER_MIN`

### 存储与鉴权

- `CODEXMANAGER_DB_PATH`
- `CODEXMANAGER_RPC_TOKEN`
- `CODEXMANAGER_RPC_TOKEN_FILE`
- `CODEXMANAGER_NO_SERVICE`

### 更新与发布辅助

- `CODEXMANAGER_UPDATE_PRERELEASE`
- `CODEXMANAGER_UPDATE_REPO`
- `CODEXMANAGER_GITHUB_TOKEN`
- `GITHUB_TOKEN`
- `GH_TOKEN`

## env 文件示例

```dotenv
CODEXMANAGER_SERVICE_ADDR=localhost:48760
CODEXMANAGER_WEB_ADDR=localhost:48761
CODEXMANAGER_UPSTREAM_BASE_URL=https://chatgpt.com/backend-api/codex
CODEXMANAGER_USAGE_POLL_INTERVAL_SECS=600
CODEXMANAGER_GATEWAY_KEEPALIVE_INTERVAL_SECS=180
CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS=0
CODEXMANAGER_CODEX_IMAGE_GENERATION_ENABLED=1
CODEXMANAGER_CODEX_IMAGE_TOOL_MODEL=gpt-image-2
# CODEXMANAGER_RPC_TOKEN=replace_with_your_static_token
```

## 文件夹示例

### 桌面端

Windows 桌面端最直观的放法如下：

```text
CodexManager/
├─ CodexManager.exe
├─ codexmanager.env
└─ 其他运行库文件...
```

对应 `codexmanager.env` 示例：

```dotenv
CODEXMANAGER_SERVICE_ADDR=localhost:48760
CODEXMANAGER_UPSTREAM_PROXY_URL=http://127.0.0.1:7890
CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS=0
CODEXMANAGER_UPSTREAM_STREAM_TIMEOUT_MS=600000
CODEXMANAGER_SSE_KEEPALIVE_ENABLED=1
CODEXMANAGER_SSE_KEEPALIVE_INTERVAL_MS=15000
```

补充说明：

- 桌面端会读取程序同目录下的 `codexmanager.env`
- 但桌面端默认数据库不放在程序目录，而是放在系统应用数据目录
- 默认数据库位置可参考根说明里的“默认数据目录”： [../README.md](../README.md)

### Service 版

如果你用的是 `codexmanager-start` 一键启动包，更推荐把程序和 `env` 文件放成下面这样：

```text
codexmanager-service-bundle/
├─ codexmanager-start.exe
├─ codexmanager-service.exe
├─ codexmanager-web.exe
├─ codexmanager.env
└─ web/
   └─ ...
```

对应 `codexmanager.env` 示例：

```dotenv
CODEXMANAGER_SERVICE_ADDR=0.0.0.0:48760
CODEXMANAGER_WEB_ADDR=0.0.0.0:48761
CODEXMANAGER_DB_PATH=./data/codexmanager.db
CODEXMANAGER_RPC_TOKEN_FILE=./data/codexmanager.rpc-token
CODEXMANAGER_UPSTREAM_PROXY_URL=http://127.0.0.1:7890
```

这时目录通常会长成这样：

```text
codexmanager-service-bundle/
├─ codexmanager-start.exe
├─ codexmanager-service.exe
├─ codexmanager-web.exe
├─ codexmanager.env
├─ data/
│  ├─ codexmanager.db
│  └─ codexmanager.rpc-token
└─ web/
   └─ ...
```

补充说明：

- `CODEXMANAGER_DB_PATH=./data/codexmanager.db` 这种相对路径，会按“可执行文件所在目录”解析
- `CODEXMANAGER_RPC_TOKEN_FILE` 也是同样规则
- 如果你不写 `CODEXMANAGER_DB_PATH`，Service 版默认会把数据库放到程序目录下的 `codexmanager.db`

## 排障建议

### OpenAI 上游代理到底作用在哪

`CODEXMANAGER_UPSTREAM_PROXY_URL` / 设置页“OpenAI 上游代理”当前主要接管的是：

- 网关向上游平台发起的请求
- ChatGPT upstream WebSocket requests when `CODEXMANAGER_USE_WEBSOCKET_UPSTREAM=1` is enabled
- 用量查询请求
- `refresh_token` 刷新 access token 的请求

Safety note:

- Login-state refresh paths such as `auth.openai.com` / `oauth/token` must exit from an OpenAI-supported region; do not include restricted locations such as Hong Kong in automatic rotation for this path.
- If the refresh request returns `unsupported_country_region_territory`, Service marks the account as `refresh_token_region_blocked` and pauses subsequent automatic refresh attempts. Fix the proxy route, then manually restore the account.

默认不接管的是：

- 你本机浏览器 / 桌面端访问 `localhost` / `127.0.0.1` 的本地回环请求
- 本地 service 与 web 之间的回环通信
- 登录回调成功后的 OAuth `code -> token` 兑换链路

补充规则：

- 如果同时设置了 `CODEXMANAGER_UPSTREAM_PROXY_URL` 和 `CODEXMANAGER_PROXY_LIST`，单个上游代理优先，代理池会被旁路。
- `CODEXMANAGER_PROXY_LIST` 更适合“按账号稳定分流多个出口”；`CODEXMANAGER_UPSTREAM_PROXY_URL` 更适合“全局统一走一个出口”。
- `CODEXMANAGER_UPSTREAM_PROXY_BYPASS_HOSTS` / the settings page `代理 Bypass 域名` field only affects aggregate API upstream URLs. Use one host per line or comma/semicolon-separated hosts. Exact hosts and `*.example.com` subdomain wildcards are supported. Matching aggregate APIs connect directly and skip `CODEXMANAGER_UPSTREAM_PROXY_URL`.

### 改了 env 文件但没生效

优先检查：

1. 是否重启了对应进程
2. 是否已有同名系统环境变量
3. 是否又被设置页持久化配置覆盖

### 设置页改了但服务行为没变

优先检查：

1. 该配置是否属于“重启后生效”
2. 当前改的是专属设置卡片还是通用环境变量编辑器
3. service 日志里是否出现 reload / apply 失败

### 设置了网关传输参数但长流还是异常

优先检查：

1. Check whether `CODEXMANAGER_UPSTREAM_STREAM_TIMEOUT_MS` is too short and ends long streaming requests early.
2. Check whether `CODEXMANAGER_UPSTREAM_TOTAL_TIMEOUT_MS` is set to a short non-zero value and cuts requests off by total duration.
3. Check whether `CODEXMANAGER_SSE_KEEPALIVE_ENABLED` is disabled or `CODEXMANAGER_SSE_KEEPALIVE_INTERVAL_MS` is too long, letting an intermediate proxy treat SSE as idle.
4. Check client-side timeout or proxy idle limits. In request logs, `120s/1.8s` means total duration / first-response duration; it does not necessarily mean the service total-timeout setting is `120s`.

### 本地回环请求异常

优先检查：

- 是否把系统代理错误地应用到了 `localhost/127.0.0.1`
- 地址是否被写成非预期大小写或非 loopback 主机名

## 相关文档

- 根说明：[README.md](../README.md)
- 架构说明：[ARCHITECTURE.md](../ARCHITECTURE.md)
- 发布说明：[release-and-artifacts.md](../release/release-and-artifacts.md)
