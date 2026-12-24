# CodexManager 协作指南

## 范围与入口

从 `ARCHITECTURE.md` 和 `TESTING.md` 定位相关模块。改动 `apps/` 时先读 [前端与桌面端约定](apps/AGENTS.md)。工作树可能同时包含其他研发任务，发布脚本和产品行为分开处理。

- `apps/src/` 负责 Next.js UI，`apps/src-tauri/` 负责 Tauri 生命周期、托盘、窗口和原生命令。
- `crates/core/` 管理核心数据、认证公共逻辑和 SQLite 迁移，持久化改动同时检查 `crates/storage-seaorm/` 和现有存储封装。
- `crates/service/` 负责 HTTP、RPC、网关与业务状态。`crates/web/` 托管静态页面并代理 `/api/runtime`、`/api/rpc`，`crates/start/` 联合启动服务与 Web。普通 Next 开发服务器不能覆盖服务模式。
- 构建、容器和发布入口在 `scripts/`、`docker/`、`.github/`。非发布任务避免改动这些流程。

## 开发约束

- 新逻辑归入对应领域模块、hook 或辅助函数，避免扩大集中入口。优先使用有类型的请求、响应和存储接口。
- 新增或重命名命令时，串联核对 Rust 实现、Tauri 注册、服务 RPC 分发、Web 映射及 `apps/src/lib/api/` 的类型封装。保持下划线命令名到 camelCase RPC 的既有映射。
- 桌面 IPC 复用 `@/lib/api/transport` 的 `invoke` 或 `invokeFirst`，禁止用裸 `fetch` 替代。服务命令用 `withAddr()`，不访问服务的窗口、更新及 `app_*`、`open_*` 等本地命令可省略。Web 回退遵循 `transport.ts`、`transport-web-commands.ts`、`rpc-http.ts` 与 `fetchWithRetry`。
- 网关或协议转换集中在 `crates/service/src/gateway/` 与 `crates/service/src/http/`。保留 Web 访问控制、角色、计费、账号模式与 API 密钥归属校验。
- 设置要定义默认值、存储、运行时同步和 UI/API 暴露方式，明确桌面、独立服务、Web 的适用范围。新增 `CODEXMANAGER_*` 更新文档，仅启动阶段确需时才绕过运行时设置。SQLite 迁移放在 `crates/core/migrations/`，非平凡改变补存储测试。

## 验收

从仓库根按影响叠加检查，无法执行时记录具体命令和原因。

- 前端执行 `pnpm -C apps run build`，运行时逻辑加 `pnpm -C apps run test:runtime`，桌面与静态导出执行 `pnpm -C apps run build:desktop`。
- Rust 或服务执行 `cargo test --workspace`。只有影响明确局限于单个包时，才可缩小到对应包。Web 或传输改动另跑 `cargo test -p codexmanager-web` 及相关运行时探针。
- 网关协议覆盖 `/v1/responses` 和 `/v1/chat/completions`，分别检查 SSE、非流式 JSON、工具及 `tool_calls`。涉及认证或接入链路时，用获准的测试环境完成端到端请求，输出脱敏证据。
- 用户可见行为、环境变量、部署或构建变化，同步 `README.md`、`docs/` 下的本地化文档与应用文档。发布任务核对各处版本、产物及更新兼容性。
