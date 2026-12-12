import { expect, test, type Page } from "@playwright/test";

async function mockShell(page: Page, { canManageService = false, locale = "zh-CN", webAuthMode = "none" } = {}) {
  const savedAddrs: string[] = [];
  const settings = {
    serviceAddr: "localhost:48760",
    theme: "tech",
    appearancePreset: "modern",
    locale,
    lowTransparency: false,
    codexCliGuideDismissed: true,
    webAuthMode,
  };
  await page.route("**/api/runtime**", (route) =>
    route.fulfill({
      json: {
        mode: "web-gateway",
        rpcBaseUrl: "/api/rpc",
        canManageService,
        canSelfUpdate: false,
        canCloseToTray: false,
        canOpenLocalDir: false,
        canUseBrowserFileImport: true,
        canUseBrowserDownloadExport: true,
      },
    }),
  );

  await page.route("**/api/rpc**", (route) => {
    const request = route.request().postDataJSON();
    if (request.method === "appSettings/set" && request.params?.serviceAddr) {
      settings.serviceAddr = request.params.serviceAddr;
      savedAddrs.push(settings.serviceAddr);
    }
    const resultByMethod: Record<string, unknown> = {
      "appSettings/get": settings,
      "appSettings/set": settings,
      initialize: {
        version: "0.6.2",
        userAgent: "codex_cli_rs/0.1.19",
        codexHome: "C:/Users/Test/.codex",
        platformFamily: "windows",
        platformOs: "windows",
      },
      "accountManager/session/current": {
        mode: "none",
        currentUser: null,
        role: "system_admin",
        permissions: [],
        distributionEnabled: false,
      },
    };

    return route.fulfill({
      json: {
        jsonrpc: "2.0",
        id: request?.id ?? 1,
        result: resultByMethod[request?.method] ?? {},
      },
    });
  });
  return savedAddrs;
}

test("settings keep navigation and controls readable across window sizes", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/");
  await expect(page.getByText("基础设置", { exact: true })).toBeVisible();

  const navigation = page.getByRole("navigation", { name: "CodexManager" });
  await expect(navigation.getByText("资源接入", { exact: true })).toBeVisible();
  await expect(navigation.getByText("平台配置", { exact: true })).toBeVisible();

  const basics = page.locator('[data-slot="card"]').filter({
    has: page.getByText("基础设置", { exact: true }),
  }).first();
  await expect(basics.locator('[data-slot="card"]')).toHaveCount(0);

  const mainText = await page.locator("main").innerText();
  expect(mainText.indexOf("基础设置")).toBeLessThan(mainText.indexOf("关于 CodexManager"));

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => navigation.evaluate((element) => element.getBoundingClientRect().width)).toBeLessThanOrEqual(60);
  const tab = page.getByRole("tab", { name: "环境" });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const mainOverflow = await page.locator("main").evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(mainOverflow).toBeLessThanOrEqual(1);

  const collapse = page.getByRole("button", { name: "收起侧边栏" });
  const expand = page.getByRole("button", { name: "展开侧边栏" });
  await page.setViewportSize({ width: 1100, height: 600 });
  await expect(collapse).toBeVisible();
  await collapse.click();
  await page.setViewportSize({ width: 390, height: 600 });
  await expand.click();
  await expect(page.getByRole("dialog", { name: "CodexManager" })).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 600 });
  await expect(expand).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
});

test("log pagination fits a narrow window without scrolling the whole page sideways", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 320, height: 420 });
  await page.goto("/logs/");
  const next = page.getByRole("button", { name: "下一页", exact: true });
  await next.scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport({ ratio: 1 });
  const main = page.getByRole("main");
  await expect.poll(() => main.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("short desktop windows can reach the last sidebar entry", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 1100, height: 600 });
  await page.goto("/logs/");

  const sidebar = page.locator('[data-slot="app-sidebar"]');
  const scrollArea = page.locator('[data-slot="app-sidebar-scroll"]');
  const lastEntry = sidebar.getByRole("link", { name: "赞助与推荐" });
  const collapseButton = sidebar.getByRole("button", { name: "收起侧边栏" });

  await expect(lastEntry).toBeAttached();
  await expect.poll(() => scrollArea.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await expect(scrollArea).toHaveCSS("scrollbar-width", "thin");
  await scrollArea.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(lastEntry).toBeInViewport();
  await expect(collapseButton).toBeInViewport();
  await lastEntry.click();
  await expect(lastEntry).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(lastEntry).toBeInViewport();
});

const focusedPanel = (page: Page) => page.evaluate(() =>
  document.activeElement?.closest("[data-shell-path]")?.getAttribute("data-shell-path"),
);

test("narrow navigation skips to content, traps Tab only while open and restores focus on dismissal", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto("/settings/");
  await expect(page.getByText("基础设置", { exact: true })).toBeVisible();
  const sidebar = page.locator('[data-slot="app-sidebar"]');
  const main = page.locator("main");
  const expand = sidebar.getByRole("button", { name: "展开侧边栏" });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  const mainWidth = await main.evaluate((node) => node.clientWidth);

  await page.keyboard.press("Tab");
  const skip = sidebar.getByRole("button", { name: "跳至 系统设置" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedPanel(page)).toBe("/settings");

  await expand.press("Enter");
  const drawer = page.getByRole("dialog", { name: "CodexManager" });
  const collapse = drawer.getByRole("button", { name: "收起侧边栏" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(drawer.getByRole("link", { name: "系统设置" })).toBeFocused();
  await expect(main).toHaveJSProperty("clientWidth", mainWidth);
  await expect(page.locator('[data-slot="app-main-column"]')).toHaveJSProperty("inert", true);
  await page.keyboard.press("End");
  const last = drawer.getByRole("link", { name: "赞助与推荐" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await expect(page).toHaveURL(/\/settings\/$/);
  await page.keyboard.press("Tab");
  await expect(collapse).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(drawer.getByRole("button", { name: "重新打开 Codex 引导" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(collapse).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(expand).toBeFocused();

  await expand.click();
  await expect(drawer).toBeVisible();
  await page.mouse.click(370, 180);
  await expect(expand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(drawer.getByRole("link", { name: "系统设置" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(drawer.getByRole("link", { name: "代理设置" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/proxy-settings\/$/);
  await expect(expand).toBeVisible();
  await expect(page.getByRole("main", { name: "代理设置" })).toBeFocused();
});

test("history restores the active panel's scroll without losing keep-alive state or tabbing into hidden pages", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 1100, height: 420 });
  await page.goto("/settings/");
  const main = page.getByRole("main");
  await expect(page.getByText("基础设置", { exact: true })).toBeVisible();
  await main.evaluate((node) => { node.scrollTop = 112; });
  await expect(main).toHaveJSProperty("scrollTop", 112);
  await page.getByRole("link", { name: "请求日志", exact: true }).click();
  const search = page.getByRole("textbox", { name: "搜索路径、账号或密钥 ID..." });
  await expect(search).toBeVisible();
  await expect(main).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 0);
  await search.fill("keep-alive");
  await main.evaluate((node) => { node.scrollTop = 42; });
  await expect(main).toHaveJSProperty("scrollTop", 42);
  await expect(search).toBeFocused();

  await page.goBack();
  await expect(page.getByRole("main", { name: "系统设置" })).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 112);
  await page.keyboard.press("Tab");
  await expect.poll(() => focusedPanel(page)).toBe("/settings");
  await page.goForward();
  await expect(page.getByRole("main", { name: "请求日志" })).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 42);
  await expect(search).toHaveValue("keep-alive");
});

test("short-window disclaimer starts at the title and returns focus on Escape", async ({ page }) => {
  await mockShell(page);
  await page.setViewportSize({ width: 320, height: 330 });
  await page.goto("/settings/");
  await expect(page.getByText("基础设置", { exact: true })).toBeVisible();
  const trigger = page.locator("header").getByRole("button", { name: "免责声明" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "免责声明" });
  await expect(dialog.getByRole("heading", { name: "免责声明" })).toBeFocused();
  await expect(dialog).toHaveJSProperty("scrollTop", 0);
  await expect(dialog.locator('[data-slot="dialog-close"]')).toBeInViewport();
  await expect(dialog).toHaveCSS("overflow-y", "auto");
  await page.keyboard.press("Tab");
  const accept = dialog.getByRole("button", { name: "我知道了" });
  await expect(accept).toBeFocused();
  await expect(accept).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("managed header keeps its controls separate and only saves a changed valid port", async ({ page }) => {
  const savedAddrs = await mockShell(page, { canManageService: true, locale: "en", webAuthMode: "password" });
  await page.setViewportSize({ width: 640, height: 260 });
  await page.goto("/settings/");
  const header = page.locator("header.glass-header");
  const port = header.getByRole("textbox", { name: "Port", exact: true });
  const toggle = header.getByRole("switch", { name: "Service binding" });
  const title = header.getByRole("heading", { name: "System settings" });
  await expect(title).toBeVisible();
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 260 });
    for (const control of [port, toggle, header.locator(".header-service-refresh"), header.getByRole("button", { name: "Log out" })]) {
      // A scaled switch can report 0.99999946 even when fully visible.
      await expect(control).toBeInViewport({ ratio: 1 - 1e-5 });
    }
    await expect.poll(() => title.evaluate((node) => node.clientWidth)).toBeGreaterThan(40);
    await expect.poll(() => header.evaluate((node) => {
      const strip = node.querySelector(".header-service-strip")!;
      const actions = node.querySelector(".header-action-cluster")!.getBoundingClientRect();
      const service = strip.getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth && strip.scrollWidth <= strip.clientWidth &&
        (service.right <= actions.left || service.bottom <= actions.top);
    })).toBe(true);
  }

  await port.press("Tab");
  await expect(toggle).toBeFocused();
  await port.fill("48762");
  await port.press("Escape");
  await expect(port).toHaveValue("48760");
  await port.press("Tab");
  await port.fill("65536");
  await port.press("Tab");
  await expect(port).toHaveValue("48760");
  await port.fill("48761");
  await port.press("Tab");
  await expect.poll(() => savedAddrs).toEqual(["localhost:48761"]);
  await expect(port).toHaveValue("48761");
});
