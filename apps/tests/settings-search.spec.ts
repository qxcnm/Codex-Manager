import { expect, test, type Page } from "@playwright/test";

const envKey = "CODEXMANAGER_COMPACT_UPSTREAM_PATH";

async function openSettings(page: Page, locale = "zh-CN") {
  const writes: unknown[] = [];
  const settings = {
    locale, localeOptions: ["zh-CN", "en", "ko", "ru"], codexCliGuideDismissed: true,
    theme: "tech", appearancePreset: "classic", serviceAddr: "localhost:48760",
    serviceListenMode: "loopback", routeStrategy: "ordered",
    sseKeepaliveEnabled: false, sseKeepaliveIntervalMs: 15_000,
    envOverrides: {}, envOverrideCatalog: [{
      key: envKey, label: "Compact 上游路径", defaultValue: "/v1/responses/compact",
      scope: "service", applyMode: "runtime", riskLevel: "medium",
      effectScope: "runtime_global", safetyNote: "修改后立即生效。",
    }],
  };
  await page.route(/\/api\/runtime\/?(?:\?.*)?$/, (route) => route.fulfill({ json: {
    mode: "web-gateway", rpcBaseUrl: "/api/rpc", canManageService: false,
    canSelfUpdate: false, canCloseToTray: false,
  } }));
  await page.route(/\/api\/rpc\/?(?:\?.*)?$/, (route) => {
    const { id, method, params } = route.request().postDataJSON();
    if (method === "appSettings/set") {
      writes.push(params);
      if (typeof params?.theme === "string") settings.theme = params.theme;
    }
    const results: Record<string, unknown> = {
      "appSettings/get": settings, "appSettings/set": settings,
      initialize: { codexHome: "C:/Test/.codex", userAgent: "codex_cli_rs/0.1.19", platformFamily: "windows", platformOs: "windows" },
      "accountManager/session/current": {
        mode: "none", role: "system_admin", currentUser: null, permissions: [], distributionEnabled: false,
      },
      "aggregateApi/list": { items: [] },
      "gateway/concurrencyRecommendation/get": {
        usageRefreshWorkers: 4, httpWorkerFactor: 4, httpWorkerMin: 8,
        httpStreamWorkerFactor: 1, httpStreamWorkerMin: 2, accountMaxInflight: 1,
      },
    };
    return route.fulfill({ json: { jsonrpc: "2.0", id, result: results[method] ?? {} } });
  });
  await page.goto("/settings/");
  return writes;
}

const search = (page: Page, name = "搜索设置") => page.getByRole("combobox", { name, exact: true });
const row = (page: Page, target: string) => page.locator(`[data-setting-target="${target}"]`);

test("appearance shortcut opens the cached settings gallery and saves the full theme", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const writes = await openSettings(page);
  await page.getByRole("link", { name: /聚合\s*API/ }).click();
  await expect(page).toHaveURL(/\/aggregate-api\/$/);
  await page.locator(".header-appearance").click();
  await expect(page).toHaveURL(/\/settings\/$/);
  const gallery = page.locator(".theme-gallery");
  await expect(gallery).toBeInViewport();
  await expect(gallery.getByRole("button")).toHaveCount(8);
  await expect(gallery.locator(".theme-miniature")).toHaveCount(8);
  expect((await gallery.locator(".theme-miniature").first().boundingBox())!.width).toBeGreaterThan(100);
  for (const theme of ["cyberpunk", "orbit", "graphite", "grove", "iris", "mono", "tech", "paper"]) {
    const button = row(page, `theme-${theme}`).getByRole("button");
    await button.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => writes).toContainEqual(expect.objectContaining({ theme }));
    if (theme === "orbit") {
      await page.screenshot({ path: testInfo.outputPath("gallery.png"), animations: "disabled" });
    }
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await page.locator(".header-appearance").click();
  await expect(gallery).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(row(page, "theme-paper").getByRole("button")).toHaveAttribute("aria-pressed", "true");
  expect(await gallery.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("keyboard browsing, IME and clearing leave the current panel untouched until selection", async ({ page }) => {
  const writes = await openSettings(page);
  const input = search(page);
  await input.fill("not-a-setting");
  await expect(page.getByText("未找到匹配的设置", { exact: true })).toBeVisible();
  await input.press("Enter");
  await page.getByRole("button", { name: "清除搜索" }).click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await input.fill("超时");
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await input.fill("超时");
  const selected = page.getByRole("option", { selected: true });
  await expect(selected).toContainText("上游总超时");
  await input.press("ArrowUp");
  await expect(selected).toContainText("上游流式空闲超时");
  await input.press("ArrowDown");
  await expect(selected).toContainText("上游总超时");
  await input.press("ArrowDown");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(page.getByRole("tab", { name: "通用", selected: true })).toBeVisible();
  await expect(input).toBeFocused();
  await input.press("Enter");
  await expect(row(page, "upstreamStreamTimeoutMs")).toBeFocused();
  await expect(page.getByRole("tab", { name: "网关", selected: true })).toBeVisible();
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(input).toHaveValue("");
  await input.fill("SSE 保活间隔");
  await page.getByRole("option", { name: /已禁用/ }).click();
  await expect(row(page, "sseKeepaliveIntervalMs")).toBeFocused();
  await expect(page.locator("#sse-keepalive-interval-ms")).toBeDisabled();
  await expect(page.locator("#sse-keepalive-enabled")).not.toBeChecked();
  await input.fill("青竹庭院");
  await input.press("Enter");
  await expect(row(page, "theme-grove")).toBeFocused();
  await page.keyboard.press("Enter");
  await input.fill("单账号并发上限");
  await input.press("Enter");
  await expect(row(page, "advanced")).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("jumping to an environment key clears its local filter, keeps drafts and resets stale popups on return", async ({ page }) => {
  const writes = await openSettings(page);
  const input = search(page);
  await input.fill(envKey);
  await page.getByRole("option", { name: /Compact 上游路径/ }).click();
  await expect(row(page, "envDetail")).toBeFocused();
  const value = page.locator("#env-override-value");
  await value.fill("/draft");
  const filter = page.getByPlaceholder("搜索变量...");
  await filter.fill("unrelated");
  await input.fill("语言");
  await input.press("Enter");
  await expect(row(page, "locale")).toBeFocused();
  await input.fill("compact upstream");
  await input.press("Enter");
  await expect(row(page, "envDetail")).toContainText(envKey);
  await expect(filter).toHaveValue("");
  await expect(value).toHaveValue("/draft");
  await input.fill("网关");
  await expect(page.getByRole("listbox", { name: "搜索设置" })).toBeVisible();
  await page.getByRole("link", { name: /聚合\s*API/ }).click();
  await expect(page).toHaveURL(/\/aggregate-api\/$/);
  await page.getByRole("link", { name: "系统设置", exact: true }).click();
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  expect(writes).toEqual([]);
});

for (const [locale, name, theme] of [
  ["en", "Search settings", "Theme"], ["ko", "설정 검색", "인터페이스 테마"], ["ru", "Поиск настроек", "Тема"],
]) {
  test(`narrow settings search wraps long keys and finds translated titles (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const writes = await openSettings(page, locale);
    const input = search(page, name);
    await input.fill(envKey);
    const list = page.getByRole("listbox", { name });
    await expect(list.getByRole("option")).toContainText(envKey);
    expect(await list.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    await input.fill(theme);
    await page.getByRole("option", { name: new RegExp(theme) }).first().click();
    await expect(row(page, "theme")).toBeFocused();
    await expect(row(page, "theme")).toContainText(theme);
    expect(writes).toEqual([]);
  });
}
