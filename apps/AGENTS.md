# CodexManager 前端与桌面端协作指南

## 范围与入口

在 `apps/` 执行以下命令。根目录的传输、权限和多模式验证约束同样适用。版本以 `package.json` 和 `pnpm-lock.yaml` 为准。改 Next.js 代码前先读文末对应的本地文档。

- `src/app/` 使用 App Router、React 和严格 TypeScript。`src/components/layout/` 负责外壳与页面缓存，`src/components/modals/` 负责业务弹窗。
- `src/hooks/` 和 `src/lib/` 承载业务逻辑。服务数据走 TanStack Query，客户端状态走 `src/lib/store/` 的 Zustand，翻译和类型分别在 `src/lib/i18n/`、`src/types/`。
- `src-tauri/` 管理 Tauri 命令、生命周期、托盘、桌面 RPC 与打包，`tests/` 包含运行时及 Playwright 回归。

## 开发约束

- 保持生产静态导出 `output: "export"` 与 `trailingSlash: true` 兼容。新增一级页面用 `buildStaticRouteUrl()` 和路由工具，同步导航、图标、懒加载与 keep-alive 映射，核对刷新、返回与资源路径。
- 交互组件标记 `"use client"`，静态布局才使用服务端组件。沿用 `src/components/ui/` 的 shadcn/Base UI 组件和 `lucide-react`，避免嵌套按钮。触发器包裹按钮时用 `render={<span />}` 配合 `nativeButton={false}` 等等效方式。
- 管理界面保持紧凑。Tailwind 与主题变量在 `src/app/globals.css`，导航、顶栏、卡片沿用 `.glass-sidebar`、`.glass-header`、`.glass-card`。`body.low-transparency` 下禁用模糊和网格渐变，使用 `var(--card-solid)`。
- 调整 next-themes 主题时核对 tech、cyberpunk、orbit、paper、graphite、grove、iris、mono 及已有兼容映射，保持 `appearance.ts`、Rust 设置、标签、默认值与 CSS 一致。
- 调用后端走 `src/lib/api/` 类型封装。桌面命令与 Web 回退遵循根目录约定，显示错误用 `getAppErrorMessage()` 和现有错误解包逻辑。

## 验收

- 运行 `pnpm run build`，涉及静态输出、桌面或较大 UI 改动加 `pnpm run build:desktop`。运行时或传输改动执行 `pnpm run test:runtime`。
- 导航与缓存尽量执行 `pnpm run test:navigation`。高风险 UI 流程在 `tests/` 补 Playwright 覆盖，并在目标模式检查实际交互。
- Tauri 命令或生命周期变化从仓库根运行 `cargo test --workspace`，同时核对原生命令注册与桌面行为。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
