import { expect, test, type Page } from "@playwright/test";
import type {
  NetworkDiagnosis,
  NetworkDiagnosisInput,
  ServiceHealthReport,
  ServiceHealthReportInput,
  ServiceHealthSummary,
} from "../src/types/service-health";

interface HealthFixture {
  diagnoses: NetworkDiagnosisInput[];
  networkCase?: "no_proxy" | "proxy_failure" | "trace" | "invalid_trace";
  reports: Array<ServiceHealthReport & { owner: string }>;
  submitted: ServiceHealthReportInput[];
  resolved: string[];
  methods: string[];
  officialFailure?: "components" | "overall" | "both" | "rpc";
  failSummary: boolean;
  samples: number;
}

function fixture(): HealthFixture {
  return { diagnoses: [], reports: [], submitted: [], resolved: [], methods: [], failSummary: false, samples: 0 };
}

function summary(state: HealthFixture, owner: string): ServiceHealthSummary {
  const now = Math.floor(Date.now() / 1000);
  return {
    source: "local", coverage: "this_deployment", scope: "insufficient_data",
    windowStart: now - 3600, windowEnd: now, updatedAt: now,
    sampled: false, sampleLimit: 2000, sampleCount: state.samples,
    sourceCount: state.samples > 0 ? 1 : 0,
    regionCount: new Set(state.reports.map((report) => report.region)).size,
    providers: (["codex", "claude"] as const).map((provider) => {
      const reports = state.reports.filter((report) => report.provider === provider);
      const samples = provider === "codex" ? state.samples : 0;
      return {
        provider, status: samples ? "healthy" : "unknown", sampleCount: samples,
        successCount: samples, rateLimitedCount: 0, upstreamErrorCount: 0,
        localErrorCount: 0, networkErrorCount: 0, unknownErrorCount: 0,
        availabilityPercent: samples ? 100 : null,
        avgFirstResponseMs: samples ? 1300 : null,
        p95FirstResponseMs: samples ? 1800 : null,
        activeReportCount: reports.length,
        reporterCount: new Set(reports.map((report) => report.owner)).size,
        sourceCount: samples ? 1 : 0,
        regions: [...new Set(reports.map((report) => report.region))],
      };
    }),
    myReports: state.reports.filter((report) => report.owner === owner).map((report) => ({
      id: report.id, provider: report.provider, symptom: report.symptom, region: report.region,
      createdAt: report.createdAt, updatedAt: report.updatedAt, expiresAt: report.expiresAt,
    })),
  };
}

async function mockHealth(
  page: Page,
  state: HealthFixture,
  owner = "member-a",
  role: "member" | "admin" | "system_admin" = "member",
  theme = "tech",
) {
  await page.route("**/*", (route) => ["localhost", "127.0.0.1", "::1"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  await page.route("**/api/runtime**", (route) => route.fulfill({ json: {
    mode: "web-gateway", rpcBaseUrl: "/api/rpc", canManageService: false,
    canSelfUpdate: false, canCloseToTray: false, canOpenLocalDir: false,
    canUseBrowserFileImport: true, canUseBrowserDownloadExport: true,
  } }));
  await page.route("**/api/rpc**", async (route) => {
    const { id, method, params = {} } = route.request().postDataJSON();
    state.methods.push(method);
    const ok = (result: unknown) => route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    if (method === "appSettings/get") return ok({
      locale: "zh-CN", theme, lowTransparency: theme === "dark", serviceAddr: "localhost:48760",
      codexCliGuideDismissed: true, webAccessPasswordConfigured: false,
    });
    if (method === "initialize") return ok({ userAgent: "codex_cli_rs/0.164.0", codexHome: "C:/Test", platformFamily: "windows", platformOs: "windows" });
    if (method === "accountManager/session/current") return ok({
      mode: "multi_user", currentUser: { id: owner, username: owner, role },
      role, permissions: role === "member" ? [] : ["system:admin"], distributionEnabled: true,
    });
    if (method === "serviceHealth/officialStatus") {
      expect(params).toEqual({});
      const failure = state.officialFailure;
      if (failure === "rpc") return route.fulfill({ json: {
        jsonrpc: "2.0", id, error: { code: -32000, message: "status unavailable" },
      } });
      return ok({
        checkedAt: 1790000000,
        description: failure ? null : "All Systems Operational",
        pageUpdatedAt: "2026-08-10T12:00:00Z",
        indicator: failure === "overall" || failure === "both" ? null : "none",
        components: failure === "components" || failure === "both" ? null : [
          { name: "Codex API", status: "partial_outage", id: "api-id", updatedAt: "2026-08-09T11:00:00Z" },
          { name: "Responses", status: null },
          { name: "Chat Completions", status: "unexpected" },
        ],
      });
    }
    if (method === "serviceHealth/summary") {
      expect(params).toEqual({});
      if (state.failSummary) return route.fulfill({ json: {
        jsonrpc: "2.0", id, error: { code: -32000, message: "health fixture offline" },
      } });
      return ok(summary(state, owner));
    }
    if (method === "serviceHealth/diagnose") {
      state.diagnoses.push(params);
      if (params.customDoh === "http://localhost") return route.fulfill({ json: {
        jsonrpc: "2.0", id, error: { code: -32000, message: "health_invalid_doh" },
      } });
      const result: NetworkDiagnosis = {
        checkedAt: Math.floor(Date.now() / 1000), globalProxy: true,
        negativeCheck: { verdict: "inconclusive", addresses: [] },
        accountProxies: 1, invalidProxies: 0, skippedUpstreams: 0,
        proxyChecks: [{ route: "account", probe: "site_root", state: "timeout", elapsedMs: 5000, statusCode: null }],
        targets: [{
          host: "chatgpt.com", port: 443, configured: false, bypassed: false, dohDisagreement: false, verdict: "insufficient",
          samples: [[
            { source: "system", route: "direct", state: "ok", addresses: ["2606:4700:1234:1234:abcd:5678:1234:1234"], elapsedMs: 12 },
            { source: "dnspod", route: "direct", state: "timeout", addresses: [], elapsedMs: 2300 },
            { source: "alidns", route: "direct", state: "failed", addresses: [], elapsedMs: 700 },
            { source: "dnspod", route: "global", state: "failed", addresses: [], elapsedMs: 750 },
            { source: "alidns", route: "global", state: "failed", addresses: [], elapsedMs: 800 },
          ]],
          links: [{ address: "2606:4700:1234:1234:abcd:5678:1234:1234",
            tcp: { state: "ok", elapsedMs: 140 }, tls: { state: "failed", elapsedMs: 210 } }],
          referenceLink: null, sameExitIp: null,
          directHttps: { route: "direct", probe: "site_root", state: "timeout", statusCode: null, elapsedMs: 5000 },
          proxy: {
            tcp: { state: "ok", elapsedMs: 15 }, tls: { state: "ok", elapsedMs: 100 },
            https: { route: "global", probe: "site_root", state: "ok", statusCode: 403, elapsedMs: 350 },
          },
        }],
      };
      const target = result.targets[0];
      if (state.networkCase === "trace" || state.networkCase === "invalid_trace") {
        const valid = state.networkCase === "trace";
        target.host = "chat.openai.com";
        target.sameExitIp = valid ? false : null;
        target.directHttps = {
          route: "direct", probe: "cloudflare_trace", state: "ok", statusCode: 200, elapsedMs: 270,
          trace: { location: "JP", colo: "NRT", http: "HTTP/2", tls: "TLSv1.3" },
        };
        target.proxy!.https = {
          route: "global", probe: "cloudflare_trace", state: valid ? "ok" : "failed", statusCode: 200, elapsedMs: 350,
          trace: valid ? { location: "SG", colo: "SIN", http: "HTTP/1.1", tls: "TLSv1.3" } : undefined,
        };
      } else if (state.networkCase === "no_proxy") {
        result.globalProxy = false;
        target.proxy = null;
        target.samples[0] = target.samples[0].filter((a) => a.route === "direct");
      } else if (state.networkCase === "proxy_failure") {
        target.directHttps = { route: "direct", probe: "site_root", state: "ok", statusCode: 200, elapsedMs: 280 };
        target.proxy = {
          tcp: { state: "failed", elapsedMs: 35 }, tls: { state: "skipped", elapsedMs: 0 },
          https: { route: "global", probe: "site_root", state: "failed", statusCode: null, elapsedMs: 50 },
        };
      } else if (params.international) {
        result.negativeCheck = { verdict: "suspected_hijack", addresses: ["10.20.0.1", "10.20.0.1"] };
        result.globalProxy = false;
        target.verdict = "suspected_pollution";
        target.dohDisagreement = true;
        target.samples[0][1] = { source: "dnspod", route: "direct", state: "ok", elapsedMs: 70, addresses: ["2606:4700::3"] };
        target.proxy!.https.route = "system";
        for (const a of target.samples[0]) if (a.route === "global") a.route = "system";
        for (const source of ["cloudflare", "google"] as const) {
          target.samples[0].push(
            { source, route: "direct", state: "timeout", elapsedMs: 2300, addresses: [] },
            { source, route: "system", state: "ok", elapsedMs: 310, addresses: ["2606:4700::1"] },
          );
        }
        const confirmation = target.samples[0].filter((a) => a.state === "ok");
        target.samples.push(confirmation, confirmation);
        target.referenceLink = { address: "2606:4700::1", tcp: { state: "ok", elapsedMs: 50 }, tls: { state: "ok", elapsedMs: 150 } };
      }
      return ok(result);
    }
    if (method === "serviceHealth/report") {
      expect(Object.keys(params).sort()).toEqual(["provider", "region", "symptom"]);
      const input = { provider: params.provider, symptom: params.symptom, region: params.region } as ServiceHealthReportInput;
      state.submitted.push(input);
      const now = Math.floor(Date.now() / 1000);
      const report = { ...input, id: `report-${owner}`, createdAt: now, updatedAt: now, expiresAt: now + 1800 };
      state.reports = state.reports.filter((item) => !(item.owner === owner && item.provider === input.provider && item.region === input.region));
      state.reports.push({ ...report, owner });
      return ok({ report });
    }
    if (method === "serviceHealth/resolve") {
      expect(Object.keys(params)).toEqual(["id"]);
      const ownReport = state.reports.find((report) => report.id === params.id && report.owner === owner);
      expect(ownReport, "members can only resolve their own report").toBeDefined();
      state.resolved.push(params.id);
      state.reports = state.reports.filter((report) => report.id !== params.id);
      return ok({ ok: true });
    }
    return ok({});
  });
}

function expectOnlyDashboardMethods(state: HealthFixture) {
  expect(state.methods.filter((method) => method.startsWith("serviceHealth/") && ![
    "serviceHealth/officialStatus", "serviceHealth/summary", "serviceHealth/report", "serviceHealth/resolve",
  ].includes(method))).toEqual([]);
}

test("official details distinguish the original indicator, component status and missing fields", async ({ page }) => {
  const state = fixture();
  await mockHealth(page, state);
  await page.goto("/service-health/");
  const panel = page.getByTestId("official-status");
  const dialog = page.getByRole("dialog");
  await panel.getByRole("button", { name: /总体/ }).click();
  await expect(dialog).toContainText("status.indicator = none");
  await expect(dialog).toContainText("All Systems Operational");
  await expect(dialog.locator("time")).toHaveAttribute("datetime", "2026-08-10T12:00:00Z");
  await expect(dialog.getByRole("link")).toHaveAttribute("href", "https://status.openai.com/api/v2/status.json");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /Codex API/ }).click();
  await expect(dialog).toContainText("status = partial_outage");
  await expect(dialog).toContainText("api-id");
  await expect(dialog.locator("time")).toHaveAttribute("datetime", "2026-08-09T11:00:00Z");
  await expect(dialog.getByRole("link")).toHaveAttribute("href", "https://status.openai.com/api/v2/components.json");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /Responses/ }).click();
  await expect(dialog).toContainText("status = 未提供");
  await expect(dialog).not.toContainText("运行正常");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /Chat Completions/ }).click();
  await expect(dialog).toContainText("状态未知");
  await expect(dialog).toContainText("status = unexpected");
  expect(state.methods.filter((method) => method === "serviceHealth/officialStatus")).toHaveLength(1);
});

test("official status stays separate from local samples and clears unavailable results", async ({ page }) => {
  const state = fixture();
  await mockHealth(page, state);
  await page.goto("/service-health/");
  const panel = page.getByTestId("official-status");
  await expect(panel.getByRole("link")).toHaveAttribute("href", "https://status.openai.com/");
  await expect(panel).toContainText("查询于");
  await expect(panel).toContainText("运行正常");
  await expect(panel.getByRole("listitem").filter({ hasText: "Codex API" })).toContainText("部分中断");
  await expect(panel.getByText("状态未知")).toHaveCount(2);
  state.officialFailure = "both";
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(panel).toContainText("总体状态暂不可用");
  await expect(panel).toContainText("未能获取官方组件状态");
  await expect(panel).not.toContainText("运行正常");
  await expect(page.getByTestId("health-provider-codex")).toBeVisible();
});

test("independent official feeds survive partial failures and RPC errors clear old results", async ({ page }) => {
  const state = fixture();
  state.officialFailure = "overall";
  await mockHealth(page, state);
  await page.goto("/service-health/");
  const panel = page.getByTestId("official-status");
  await expect(panel).toContainText("总体状态暂不可用");
  await expect(panel).toContainText("部分中断");
  const refresh = page.getByRole("button", { name: "刷新", exact: true });
  state.officialFailure = "components";
  await refresh.click();
  await expect(panel).toContainText("运行正常");
  await expect(panel).toContainText("未能获取官方组件状态");
  state.officialFailure = "rpc";
  await refresh.click();
  await expect(panel).not.toContainText("运行正常");
  await expect(panel).not.toContainText("查询于");
  await expect(panel).toContainText("未能获取官方组件状态");
  await expect(page.getByTestId("health-provider-codex")).toBeVisible();
});

for (const width of [390, 1100]) {
  test(`member sees unknown status without samples and fits a ${width}px viewport`, async ({ page }) => {
    const state = fixture();
    await page.setViewportSize({ width, height: 900 });
    await mockHealth(page, state, "member-a", "member", width === 390 ? "dark" : "tech");
    await page.goto("/service-health/");
    await expect(page.getByRole("heading", { name: "服务健康", exact: true, level: 2 })).toBeVisible();
    await expect(page.getByText("最近 60 分钟暂无请求样本", { exact: false })).toBeVisible();
    await expect(page.getByTestId("health-provider-codex")).toBeVisible();
    await expect(page.getByTestId("health-provider-claude")).toBeVisible();
    await expect(page.getByText("网络链路诊断", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "报告异常", exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expectOnlyDashboardMethods(state);
    await page.screenshot({ path: test.info().outputPath(`service-health-${width}.png`), fullPage: true, animations: "disabled" });
  });
}

test("manual network checks show partial results, never replay or affect shared statistics", async ({ page }) => {
  const state = fixture();
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockHealth(page, state, "operator", "admin");
  await page.goto("/service-health/");
  const run = page.getByRole("button", { name: "开始检测", exact: true });
  await expect(run).toBeEnabled();
  expect(state.diagnoses).toEqual([]);
  await run.click();
  await expect(page.getByText("证据不足", { exact: true })).toBeVisible();
  await expect(page.getByText("TCP 140 ms", { exact: true })).toBeVisible();
  await expect(page.getByText("TLS 失败", { exact: true })).toBeVisible();
  expect(state.diagnoses).toEqual([{ international: false, includeConfigured: true }]);
  await page.locator("summary").filter({ hasText: "chatgpt.com" }).click();
  await expect(page.getByText("HTTP 403 · 350 ms")).toBeVisible();
  await expect(page.getByText(/代理路径已收到 HTTP 响应/)).toBeVisible();
  await expect(page.getByText("超时 · 2300 ms")).toBeVisible();
  await expect(page.getByText("失败 · 210 ms")).toBeVisible();
  await expect(page.getByText("疑似 DNS 污染", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("network-desktop.png"), fullPage: true, animations: "disabled" });
  await page.getByText("检测选项", { exact: true }).click();
  await page.getByLabel("自定义 DoH", { exact: true }).fill("http://localhost");
  await run.click();
  await expect(page.getByText(/请输入公网 HTTPS/)).toBeVisible();
  await expect(page.getByText("HTTP 403 · 350 ms")).toHaveCount(0);
  expect(state.diagnoses).toHaveLength(2);
  expect(state.submitted).toEqual([]);
});

for (const networkCase of ["trace", "invalid_trace"] as const) {
  test(`Cloudflare ${networkCase} distinguishes valid diagnostics from HTTP 200 alone`, async ({ page }) => {
    const state = fixture();
    state.networkCase = networkCase;
    await mockHealth(page, state, "operator", "admin");
    await page.goto("/service-health/");
    await page.getByRole("button", { name: "开始检测" }).click();
    const target = page.locator("summary").filter({ hasText: "chat.openai.com" });
    await target.click();
    await expect(page.getByText("GET /cdn-cgi/trace")).toBeVisible();
    await expect(page.getByText(/出口地区 JP · 节点 NRT/)).toBeVisible();
    if (networkCase === "trace") {
      await expect(target).toContainText("出口 IP 不同");
      await expect(page.getByText(/出口地区 SG · 节点 SIN/)).toBeVisible();
    } else {
      await expect(target).toContainText("未获得有效 Trace");
      await expect(target).not.toContainText("出口 IP");
      await expect(target).toContainText("代理路径异常");
    }
  });
}

test("international DoH compares proxy and direct results and separates hijacking from pollution", async ({ page }) => {
  const state = fixture();
  await page.setViewportSize({ width: 1280, height: 920 });
  await mockHealth(page, state, "operator", "admin", "dark");
  await page.goto("/service-health/");
  await page.getByText("同时查询 Cloudflare 和 Google").click();
  await page.getByRole("button", { name: "开始检测" }).click();
  await expect(page.getByText("疑似 DNS 劫持", { exact: true })).toBeVisible();
  await expect(page.getByText("疑似 DNS 污染", { exact: true })).toBeVisible();
  await page.locator("summary").filter({ hasText: "chatgpt.com" }).click();
  const table = page.getByRole("table").first();
  for (const name of ["Cloudflare", "Google"]) {
    const row = table.getByRole("row").filter({ hasText: name });
    await expect(row.getByRole("cell").nth(1)).toContainText("超时");
    await expect(row.getByRole("cell").nth(2)).toContainText("系统代理");
    await expect(row.getByRole("cell").nth(2)).toContainText("2606:4700::1");
  }
  await expect(table.getByText("代理端 DNS 不可观测")).toBeVisible();
  await expect(table.getByText(/TCP 隧道/)).toContainText("15 ms");
  await expect(page.getByText(/部分 DoH 仅通过代理/)).toBeVisible();
  await expect(page.getByText(/不同 DoH 查询返回的同类地址/)).toBeVisible();
  await page.getByText("查看复测结果").click();
  await expect(page.getByText("第 3 次采样")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(state.diagnoses).toEqual([{ international: true, includeConfigured: true }]);
});

for (const networkCase of ["no_proxy", "proxy_failure"] as const) {
  test(`distinguishes ${networkCase} from DNS poisoning`, async ({ page }) => {
    const state = fixture();
    state.networkCase = networkCase;
    await mockHealth(page, state, "operator", "admin");
    await page.goto("/service-health/");
    await page.getByRole("button", { name: "开始检测" }).click();
    const summary = page.locator("summary").filter({ hasText: "chatgpt.com" });
    await expect(summary).toContainText(networkCase === "no_proxy" ? "未匹配代理，已跳过" : "代理路径异常");
    await summary.click();
    if (networkCase === "no_proxy") await expect(page.getByText(/TCP 隧道/)).toHaveCount(0);
    else await expect(page.getByText(/直连有响应，代理未收到响应/)).toBeVisible();
    await expect(page.getByText("疑似 DNS 污染", { exact: true })).toHaveCount(0);
    expect(state.diagnoses).toHaveLength(1);
  });
}

for (const role of ["admin", "system_admin"] as const) {
  test(`${role} can read the shared health summary without additional health privileges`, async ({ page }) => {
    const state = fixture();
    state.samples = 12;
    await mockHealth(page, state, role, role);
    await page.goto("/service-health/");
    await expect(page.getByRole("heading", { name: "服务健康", exact: true, level: 2 })).toBeVisible();
    const card = page.getByTestId("health-provider-codex");
    await expect(card.getByText("100%", { exact: true })).toBeVisible();
    await expect(card.getByText("样本正常", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "报告异常", exact: true })).toBeEnabled();
    expect([...new Set(state.methods.filter((method) => method.startsWith("serviceHealth/")))].sort()).toEqual(["serviceHealth/officialStatus", "serviceHealth/summary"]);
    expectOnlyDashboardMethods(state);
  });
}

test("members report and resolve their own incident while other members only see shared counts", async ({ page, context }) => {
  const state = fixture();
  await mockHealth(page, state);
  await page.goto("/service-health/");
  await page.getByRole("button", { name: "报告异常", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#health-provider").click();
  await page.getByRole("option", { name: "Claude", exact: true }).click();
  await dialog.locator("#health-symptom").click();
  await page.getByRole("option", { name: "响应缓慢", exact: true }).click();
  await dialog.locator("#health-region").click();
  await page.getByRole("option", { name: "亚太", exact: true }).click();
  await dialog.getByRole("button", { name: "提交报告", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(state.submitted).toEqual([{ provider: "claude", symptom: "slow", region: "apac" }]);
  await expect(page.getByRole("button", { name: "标记恢复", exact: true })).toBeVisible();
  const reportCount = page.getByTestId("health-provider-claude").getByText(/有效反馈/);
  await expect(reportCount).toContainText("有效反馈 1 条");

  const otherMember = await context.newPage();
  await mockHealth(otherMember, state, "member-b");
  await otherMember.goto("/service-health/");
  await expect(otherMember.getByTestId("health-provider-claude").getByText(/有效反馈/)).toContainText("有效反馈 1 条");
  await expect(otherMember.getByRole("button", { name: "标记恢复", exact: true })).toHaveCount(0);
  await expect(otherMember.locator("body")).not.toContainText("member-a");

  await page.getByRole("button", { name: "标记恢复", exact: true }).click();
  await expect.poll(() => state.resolved).toEqual(["report-member-a"]);
  await expect(page.getByRole("button", { name: "标记恢复", exact: true })).toHaveCount(0);
  await expect(reportCount).toContainText("有效反馈 0 条");
  await otherMember.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(otherMember.getByTestId("health-provider-claude").getByText(/有效反馈/)).toContainText("有效反馈 0 条");
  expectOnlyDashboardMethods(state);
});

test("a failed summary is shown as an error and never as a healthy result", async ({ page }) => {
  const state = fixture();
  state.failSummary = true;
  await mockHealth(page, state);
  await page.goto("/service-health/");
  await expect(page.getByText("health fixture offline", { exact: false })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("health-provider-codex")).toHaveCount(0);
  await expect(page.getByTestId("health-provider-claude")).toHaveCount(0);
  expectOnlyDashboardMethods(state);
});
