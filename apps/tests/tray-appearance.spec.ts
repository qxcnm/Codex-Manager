import { expect, test, type Page } from "@playwright/test";

const longName = "test".repeat(45);

async function setup(page: Page, theme = "dark-one", showGuide = false) {
  const state = { fail: "", initialized: 0, snapshots: 0, writes: 0 };
  const results: Record<string, unknown> = {
    "appSettings/get": {
      theme, appearancePreset: "modern", locale: "zh-CN", lowTransparency: true,
      codexCliGuideDismissed: !showGuide, webAuthMode: "none", accountsAutoRefreshEnabled: false,
    },
    initialize: { codexHome: "C:/Test/.codex", userAgent: "codex_cli_rs/fixture", platformFamily: "windows", platformOs: "windows" },
    "accountManager/session/current": { mode: "none", role: "system_admin", permissions: [] },
    "startup/snapshot": {
      accounts: [{ id: "account", label: longName, status: "active", hasToken: true }],
      usageSnapshots: [], apiKeys: [], requestLogs: [],
      accountSummary: { accountCount: 1, availableCount: 1 },
      requestLogTodaySummary: { todayTokens: 10 },
    },
  };
  await page.route("**/api/runtime**", (route) =>
    route.fulfill({ json: { mode: "web-gateway", rpcBaseUrl: "/api/rpc" } }),
  );
  await page.route("**/api/rpc**", (route) => {
    const { id, method } = route.request().postDataJSON();
    if (method === "initialize") state.initialized++;
    if (method === "startup/snapshot") state.snapshots++;
    if (method === "appSettings/set") state.writes++;
    if (state.fail === method) return route.abort("internetdisconnected");
    return route.fulfill({ json: { id, jsonrpc: "2.0", result: results[method] ?? {} } });
  });
  return state;
}

test.use({ viewport: { width: 360, height: 430 } });

test("tray keeps both quota windows visible for a long name and scrollable on a short display", async ({ page }) => {
  await setup(page);
  await page.goto("/tray-preview/");
  const overview = page.getByRole("region", { name: "概览" });
  await expect(overview.getByTitle(longName)).toHaveText(longName);
  const lastReset = overview.getByText("暂无重置时间").last();
  await expect(lastReset).toBeInViewport({ ratio: 1 });
  expect(await overview.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await expect(page.locator("section.tray-preview-surface")).toHaveCSS("background-color", "rgb(34, 34, 36)");
  await page.setViewportSize({ width: 300, height: 250 });
  await expect(lastReset).not.toBeInViewport();
  await overview.press("End");
  await expect(lastReset).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "打开" })).toBeInViewport();
});

test("performance mode removes the overlay blur without removing the scrim", async ({ page }) => {
  await setup(page, "dark", true);
  await page.goto("/");
  const overlay = page.locator('[data-slot="dialog-overlay"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCSS("backdrop-filter", "none");
  await expect(overlay).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("dialog")).toHaveCSS("backdrop-filter", "none");
});

for (const theme of ["tech", "graphite", "cyberpunk", "orbit"]) {
  test(`tray startup error is legible in ${theme} and can be retried`, async ({ page }) => {
    const state = await setup(page, theme);
    state.fail = "initialize";
    await page.goto("/tray-preview/");
    const alert = page.getByRole("alert").filter({ hasText: "状态读取失败" });
    await expect(alert).toBeVisible({ timeout: 12_000 });
    const expected = await page.evaluate((light) => {
      const span = document.createElement("span");
      span.style.color = light ? "var(--color-red-700)" : "var(--color-red-200)";
      document.body.append(span);
      const color = getComputedStyle(span).color;
      span.remove();
      return color;
    }, theme === "tech");
    await expect(alert).toHaveCSS("color", expected);
    state.fail = "";
    await alert.getByRole("button", { name: "重试" }).click();
    await expect(page.getByTitle(longName)).toBeVisible();
    expect(state.writes).toBe(0);
  });
}

test("retrying a failed tray snapshot only reloads the snapshot", async ({ page }) => {
  const state = await setup(page);
  state.fail = "startup/snapshot";
  await page.goto("/tray-preview/");
  const retry = page.getByRole("button", { name: "重试" });
  await expect(retry).toBeVisible({ timeout: 15_000 });
  const { initialized, snapshots } = state;
  state.fail = "";
  await retry.click();
  await expect(page.getByTitle(longName)).toBeVisible();
  expect(state.initialized).toBe(initialized);
  expect(state.snapshots).toBe(snapshots + 1);
});

test("a failed web startup recovers once on reconnect, even after duplicate events", async ({ page }) => {
  const state = await setup(page);
  state.fail = "initialize";
  await page.setViewportSize({ width: 320, height: 215 });
  await page.goto("/");
  const heading = page.getByRole("heading", { name: "无法同步核心服务状态" });
  await expect(heading).toBeVisible({ timeout: 12_000 });
  const retry = page.getByRole("button", { name: "重试", exact: true });
  await retry.focus();
  await expect(retry).toBeInViewport({ ratio: 1 });
  const failures = state.initialized;
  state.fail = "";
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
  });
  await expect(heading).toHaveCount(0);
  await expect.poll(() => state.snapshots).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("heading", { name: "正在准备环境" })).toHaveCount(0);
  expect(state.initialized).toBe(failures + 1);
  expect(state.writes).toBe(0);
});
