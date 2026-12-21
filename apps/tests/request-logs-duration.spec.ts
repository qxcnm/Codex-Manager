import { expect, test, type Page } from "@playwright/test";

const SETTINGS_SNAPSHOT = {
  updateAutoCheck: true,
  closeToTrayOnClose: false,
  closeToTraySupported: false,
  lowTransparency: false,
  lightweightModeOnCloseToTray: false,
  codexCliGuideDismissed: true,
  webAccessPasswordConfigured: false,
  locale: "zh-CN",
  localeOptions: ["zh-CN", "en"],
  serviceAddr: "localhost:48760",
  serviceListenMode: "loopback",
  serviceListenModeOptions: ["loopback", "all_interfaces"],
  routeStrategy: "ordered",
  routeStrategyOptions: ["ordered", "balanced"],
  freeAccountMaxModel: "auto",
  freeAccountMaxModelOptions: ["auto", "gpt-5"],
  modelForwardRules: "",
  accountMaxInflight: 1,
  gatewayOriginator: "codex-cli",
  gatewayOriginatorDefault: "codex-cli",
  gatewayUserAgentVersion: "1.0.0",
  gatewayUserAgentVersionDefault: "1.0.0",
  gatewayResidencyRequirement: "",
  gatewayResidencyRequirementOptions: ["", "us"],
  pluginMarketMode: "builtin",
  pluginMarketSourceUrl: "",
  upstreamProxyUrl: "",
  upstreamStreamTimeoutMs: 600000,
  sseKeepaliveIntervalMs: 15000,
  backgroundTasks: {
    usagePollingEnabled: true,
    usagePollIntervalSecs: 600,
    gatewayKeepaliveEnabled: true,
    gatewayKeepaliveIntervalSecs: 180,
    tokenRefreshPollingEnabled: true,
    tokenRefreshPollIntervalSecs: 60,
    usageRefreshWorkers: 4,
    httpWorkerFactor: 4,
    httpWorkerMin: 8,
    httpStreamWorkerFactor: 1,
    httpStreamWorkerMin: 2,
  },
  envOverrides: {},
  envOverrideCatalog: [],
  envOverrideReservedKeys: [],
  envOverrideUnsupportedKeys: [],
  theme: "tech",
  appearancePreset: "classic",
};

const REQUEST_LOG = {
  trace_id: "trace-duration-1",
  key_id: "key-duration-1",
  account_id: "account-duration-1",
  actual_source_kind: "openai_account",
  actual_source_id: "account-duration-1",
  request_path: "/v1/responses",
  original_path: "/v1/responses",
  adapted_path: "/v1/chat/completions",
  method: "POST",
  request_type: "http",
  gateway_mode: "compact",
  model: "gpt-5.3-codex",
  upstream_model: "gpt-5.4-openai-compact",
  upstream_url: "https://chatgpt.com/backend-api/codex/responses",
  status_code: 200,
  duration_ms: 2345,
  first_response_ms: 340,
  input_tokens: 120,
  cached_input_tokens: 0,
  output_tokens: 34,
  total_tokens: 154,
  error: "",
  created_at: 1770000000,
};

async function mockLogs(
  page: Page,
  options: {
    log?: Partial<typeof REQUEST_LOG>;
    role?: "member" | "admin";
    theme?: "tech" | "dark";
    aggregateKey?: boolean;
  } = {},
) {
  const log = { ...REQUEST_LOG, ...options.log };
  const role = options.role || "admin";
  const state = {
    filters: [] as { query: string; statusFilter: string; page: number; startTs?: number }[],
    requestedPages: [] as number[], detailTraces: [] as string[], methods: [] as string[],
    ranges: [] as { startTs: number; endTs: number }[], fail: false, empty: false,
  };
  await page.route("**/*", (route) => ["localhost", "127.0.0.1", "::1"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  await page.route("**/api/runtime*", (route) => route.fulfill({ json: {
    mode: "web-gateway", rpcBaseUrl: "/api/rpc", canManageService: false,
    canSelfUpdate: false, canCloseToTray: false, canOpenLocalDir: false,
    canUseBrowserFileImport: true, canUseBrowserDownloadExport: true,
  } }));
  await page.route("**/api/rpc*", async (route) => {
    const { id, method, params = {} } = route.request().postDataJSON();
    state.methods.push(method);
    const ok = (result: unknown) => route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    if (method === "appSettings/get") return ok({
      ...SETTINGS_SNAPSHOT, theme: options.theme || "tech", lowTransparency: options.theme === "dark",
    });
    if (method === "initialize") return ok({
      userAgent: "codex_cli_rs/0.164.0", codexHome: "C:/Test", platformFamily: "windows", platformOs: "windows",
    });
    if (method === "accountManager/session/current") return ok({
      mode: "multi_user", currentUser: { id: "logs-user", username: "logs-user", role },
      role, permissions: role === "member" ? [] : ["system:admin"], distributionEnabled: true,
    });
    if (method === "account/list") return ok({
      items: [{ id: "account-duration-1", label: "测试账号", status: "active" }], total: 1, page: 1, pageSize: 10,
    });
    if (method === "apikey/list") return ok({ items: [{
      id: log.key_id, name: "测试密钥", aggregateApiId: options.aggregateKey ? "aggregate-fallback" : undefined,
    }] });
    if (method === "aggregateApi/list") return ok({ items: options.aggregateKey ? [{
      id: "aggregate-fallback", supplierName: "不应展示的聚合 API", url: "https://upstream.example/v1",
    }] : [] });
    if (method === "requestlog/list" || method === "requestlog/list_with_summary") {
      const requestedPage = Number(params.page) || 1;
      state.filters.push(params);
      state.requestedPages.push(requestedPage);
      state.ranges.push({ startTs: params.startTs, endTs: params.endTs });
      if (state.fail) return route.fulfill({ json: {
        jsonrpc: "2.0", id, error: { code: -32603, message: "fixture-private-error" },
      } });
      if (state.empty) return ok({
        items: [], total: 0, page: requestedPage, pageSize: 10,
        summary: { totalCount: 30, filteredCount: 0 },
      });
      return ok({
        items: [log], total: 30, page: requestedPage, pageSize: 10,
        summary: {
          totalCount: 30, filteredCount: 30, successCount: log.error ? 0 : 1,
          errorCount: log.error ? 1 : 0, totalTokens: 154, totalCostUsd: 0,
        },
      });
    }
    if (method === "requestlog/detail") {
      state.detailTraces.push(params.traceId);
      return ok({
        traceId: params.traceId, stage: "client", stages: ["client"], storageMode: "preview",
        payload: JSON.stringify({ model: log.model, input: "fixture request payload" }),
        payloadBytes: 74, payloadTruncated: false, redacted: true, complete: true,
        createdAt: log.created_at,
      });
    }
    return ok({});
  });
  return state;
}

test("request logs retain durations, routes and pagination in table view", async ({ page }) => {
  const state = await mockLogs(page);
  await page.goto("/logs/");
  await expect(page.getByTestId("request-log-entry-trace-duration-1")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.getByRole("button", { name: "表格视图", exact: true }).click();

  await expect(page.getByRole("columnheader", { name: "用时 / 首响" })).toBeVisible();
  await expect(page.getByText("2.3s/340ms")).toBeVisible();
  await expect(page.getByText("/v1/responses", { exact: true })).toBeVisible();
  await expect(page.getByText("压缩", { exact: true })).toBeVisible();
  await expect(page.getByText("-> /v1/chat/completions")).toBeVisible();
  await expect(page.getByText("=> chatgpt.com/backend-api/codex/responses")).toBeVisible();
  await expect(page.getByText("转发 gpt-5.4-openai-compact")).toBeVisible();

  await page.getByLabel("跳至").fill("999");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await expect.poll(() => state.requestedPages).toContain(3);
  await expect(page.getByText("第 3 / 3 页")).toBeVisible();
  await expect(page.getByLabel("跳至")).toHaveValue("3");
  await page.getByLabel("跳至").fill("2");
  await page.getByRole("button", { name: "首页", exact: true }).click();
  await expect(page.getByText("第 1 / 3 页")).toBeVisible();
  await expect(page.getByLabel("跳至")).toHaveValue("1");
  await expect(page.getByRole("button", { name: "首页", exact: true })).toBeDisabled();
});

test("timeline expands request metadata without fetching the payload until requested", async ({ page }) => {
  const state = await mockLogs(page);
  await page.goto("/logs/");
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await expect(entry).toBeVisible();
  await entry.locator("summary").click();
  await expect(entry.locator("details")).toHaveAttribute("open", "");
  await expect(entry.getByText("trace-duration-1", { exact: true }).last()).toBeVisible();
  expect(state.detailTraces).toEqual([]);
  await entry.getByRole("button", { name: "查看请求内容", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("fixture request payload");
  expect(state.detailTraces).toEqual(["trace-duration-1"]);
});

test("paged payloads load on demand and copy the full captured stage", async ({ page }) => {
  await mockLogs(page);
  const items = Array.from({ length: 201 }, (_, i) => i);
  const note = "x".repeat(65_537);
  const field = JSON.stringify(note);
  const requests: Record<string, unknown>[] = [];
  const nextWindow = Promise.withResolvers<void>();
  let copied = "";
  await page.exposeFunction("captureRequestCopy", (text: string) => { copied = text; });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: Reflect.get(window, "captureRequestCopy") },
    });
  });
  await page.route("**/api/rpc*", async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    if (method !== "requestlog/detail") return route.fallback();
    requests.push(params);
    if (params.itemLimit === 400) await nextWindow.promise;
    const shown = items.slice(0, params.itemLimit || items.length);
    const value = field.slice(0, params.fieldLimit || field.length);
    return route.fulfill({ json: { id, result: {
      traceId: params.traceId, stage: "client", stages: ["client"], storageMode: "full",
      bodyKind: "json_list", listField: "input", complete: true,
      fields: [{ name: "note", value, truncated: value !== field, bytes: field.length }],
      itemTotal: items.length, items: shown.map(String), hasMore: shown.length < items.length,
    } } });
  });
  await page.goto("/logs/");
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await entry.locator("summary").click();
  await entry.getByRole("button", { name: "查看请求内容" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("200/201");
  expect(requests[0]).toMatchObject({ itemOffset: 0, itemLimit: 200, fieldLimit: 65_536 });
  await dialog.getByRole("button", { name: "复制完整请求" }).click();
  await expect.poll(() => copied.length).toBeGreaterThan(0);
  expect(JSON.parse(copied)).toEqual({ note, input: items });
  expect(requests[1].stage).toBe("client");
  await dialog.getByRole("button", { name: /^#1\b/ }).click();
  const expandedFirstItem = dialog.locator("pre code").filter({ hasText: /^0$/ });
  await expect(expandedFirstItem).toBeVisible();

  const loadMore = dialog.getByRole("button", { name: "加载更多条目" });
  await loadMore.click();
  try {
    await expect.poll(() => requests.at(-1)?.itemLimit).toBe(400);
    await expect(expandedFirstItem).toBeVisible();
    await expect(loadMore).toBeDisabled();
  } finally {
    nextWindow.resolve();
  }
  await expect(loadMore).toHaveCount(0);
  await expect(expandedFirstItem).toBeVisible();
  await dialog.getByRole("button", { name: "展开全部字段" }).click();
  await expect.poll(() => requests.at(-1)?.fieldLimit).toBe(0);
  await expect(dialog.getByRole("button", { name: "展开全部字段" })).toHaveCount(0);
});

test("timeline displays explicit upstream errors as failures even with HTTP 200", async ({ page }) => {
  await mockLogs(page, { log: { status_code: 200, error: "upstream stream closed before completion" } });
  await page.goto("/logs/");
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await expect(entry).toContainText("请求异常");
  await expect(entry.getByText("HTTP 502", { exact: true })).toBeVisible();
  await expect(entry).toContainText("upstream stream closed before completion");
});

test("timeline and expanded metadata prefer the actual account over a key's aggregate binding", async ({ page }) => {
  await mockLogs(page, { aggregateKey: true });
  await page.goto("/logs/");
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await expect(entry.getByText("测试账号", { exact: true }).first()).toBeVisible();
  await entry.locator("summary").click();
  await expect(entry.getByText("测试账号", { exact: true }).last()).toBeVisible();
  await expect(entry.getByText("不应展示的聚合 API", { exact: true })).toHaveCount(0);
});

test("long request metadata fits narrow dark viewports and members cannot clear logs", async ({ page }) => {
  const longValue = "request-metadata-".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockLogs(page, {
    role: "member", theme: "dark",
    log: { original_path: "/v1/" + longValue, model: longValue, error: longValue },
  });
  await page.goto("/logs/");
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await expect(entry).toBeVisible();
  await expect(page.getByRole("button", { name: "清空日志", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await entry.locator("summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("relative log ranges move on refresh, freeze on later pages and preserve custom dates", async ({ page }) => {
  const state = await mockLogs(page);
  await page.clock.install();
  await page.goto("/logs/");
  await expect(page.getByTestId("request-log-entry-trace-duration-1")).toBeVisible();
  await page.getByRole("button", { name: "展开筛选" }).click();
  await page.getByRole("button", { name: "最近30分钟" }).click();
  await expect.poll(() => state.ranges.at(-1)?.endTs).toBeGreaterThan(0);
  const first = state.ranges.at(-1)!;
  expect(first.endTs - first.startTs).toBe(1800);
  const refresh = page.getByRole("button", { name: "刷新", exact: true });
  await expect(refresh).toBeEnabled();
  await page.clock.fastForward(11_000);
  await expect.poll(() => state.ranges.at(-1)?.endTs).toBeGreaterThan(first.endTs);
  await expect(refresh).toBeEnabled();
  const latest = state.ranges.at(-1)!;
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.getByText("第 2 / 3 页")).toBeVisible();
  await expect(page.getByText(/自动刷新已暂停/)).toBeVisible();
  const count = state.ranges.length;
  await page.clock.fastForward(22_000);
  expect(state.ranges).toHaveLength(count);
  await refresh.click();
  await expect.poll(() => state.ranges.length).toBe(count + 1);
  expect(state.ranges.at(-1)).toEqual(latest);
  await page.getByRole("button", { name: "首页", exact: true }).click();
  await expect.poll(() => state.ranges.at(-1)?.endTs).toBeGreaterThan(latest.endTs);
  await expect(refresh).toBeEnabled();
  const end = await page.getByLabel("结束时间").inputValue();
  await page.getByLabel("开始时间").fill("2020-01-01T10:00");
  await expect.poll(() => state.ranges.at(-1)?.startTs).toBeLessThan(first.startTs);
  await expect(page.getByLabel("结束时间")).toHaveValue(end);
  const fixed = state.ranges.at(-1);
  await page.clock.fastForward(22_000);
  await refresh.click();
  await expect(refresh).toBeEnabled();
  expect(state.ranges.at(-1)).toEqual(fixed);
});

test("log query failures keep filters, distinguish stale data and retry without leaking errors", async ({ page }) => {
  const state = await mockLogs(page);
  state.fail = true;
  await page.goto("/logs/?query=fixture");
  await expect(page.getByText("请求日志查询失败，筛选条件已保留。")).toBeVisible();
  await expect(page.getByText(/暂无请求日志|0 条匹配日志|fixture-private-error/)).toHaveCount(0);
  const retry = page.getByRole("button", { name: "重试", exact: true });
  state.fail = false;
  await retry.click();
  const entry = page.getByTestId("request-log-entry-trace-duration-1");
  await expect(entry).toBeVisible();
  await expect(page.getByPlaceholder("搜索路径、账号或密钥 ID...")).toHaveValue("fixture");
  state.fail = true;
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(page.getByText("刷新失败，当前显示上次查询结果。")).toBeVisible();
  await expect(entry).toBeVisible();
  state.fail = false;
  state.empty = true;
  await retry.click();
  await expect(page.getByText("没有符合当前筛选条件的请求日志。")).toBeVisible();
  await expect(entry).toHaveCount(0);
  await expect(retry).toHaveCount(0);
});

test("targeted log visits reset old filters, ordinary navigation keeps them and IDs stay out of URLs", async ({ page }) => {
  const state = await mockLogs(page, { aggregateKey: true, log: { status_code: 200, error: "stream failed" } });
  const input = page.getByLabel("搜索路径、账号或密钥 ID...");
  const errors = page.getByRole("button", { name: "异常请求", exact: true });
  const visitKey = page.getByRole("button", { name: "查看该密钥的请求日志" });
  const keyFilter = { query: "key:=key-duration-1", statusFilter: "all", page: 1 };
  await page.goto("/apikeys/");
  await visitKey.click();
  await expect(page).toHaveURL(/\/logs\/$/);
  await expect(input).toHaveValue(keyFilter.query);
  await expect.poll(() => state.filters.at(-1)).toMatchObject(keyFilter);
  await errors.click();
  await expect.poll(() => state.filters.at(-1)).toMatchObject({ ...keyFilter, statusFilter: "error" });
  await page.getByRole("button", { name: "展开筛选" }).click();
  await page.getByRole("button", { name: "最近30分钟" }).click();
  await expect.poll(() => state.filters.at(-1)?.startTs).toBeGreaterThan(0);
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.getByText("第 2 / 3 页")).toBeVisible();
  await page.getByRole("link", { name: "平台密钥", exact: true }).click();
  await page.getByRole("link", { name: "请求日志", exact: true }).click();
  await expect(errors).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("第 2 / 3 页")).toBeVisible();
  await page.getByRole("link", { name: "平台密钥", exact: true }).click();
  await visitKey.click();
  await expect.poll(() => state.filters.at(-1)).toMatchObject(keyFilter);
  expect(state.filters.at(-1)?.startTs).toBeFalsy();
  await expect(errors).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("link", { name: /聚合\s*API/ }).click();
  await page.getByRole("button", { name: "查看该来源的请求日志" }).click();
  await expect(page).toHaveURL(/\/logs\/$/);
  await expect.poll(() => state.filters.at(-1)).toMatchObject({
    ...keyFilter, query: "source_id:=aggregate-fallback",
  });
  await expect(input).toHaveValue("source_id:=aggregate-fallback");
});

test("the dashboard error link and its direct URL request actual errors", async ({ page }) => {
  const state = await mockLogs(page);
  await page.goto("/");
  const link = page.getByRole("link", { name: "查看异常请求" });
  await expect(link).toHaveAttribute("href", "/logs/?status=error");
  await link.click();
  await expect.poll(() => state.filters.at(-1)?.statusFilter).toBe("error");
  await expect(page.getByRole("button", { name: "异常请求", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goto("/logs/?status=error");
  await expect(page.getByRole("button", { name: "异常请求", exact: true })).toHaveAttribute("aria-pressed", "true");
});
