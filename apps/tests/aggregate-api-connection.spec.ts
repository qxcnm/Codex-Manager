import { expect, test, type Locator, type Page } from "@playwright/test";

const privateDetail = "https://private.invalid/v1?token=synthetic-private Authorization: Bearer synthetic-private";
const probeError = `provider=codex; model=private-model; codex probe http_status=401; ${privateDetail}`;

function supplier(id: string, status = "active") {
  return {
    id, supplierName: `Supplier ${id}`, providerType: "codex", status,
    url: `https://${id}.invalid/v1`, modelSlugs: ["catalog-slug"],
    lastTestAt: 100, lastTestStatus: "success", lastTestError: "",
  };
}

type Supplier = ReturnType<typeof supplier>;
type ProbeResponse = { result: unknown } | { error: { message: string } };

async function openAggregate(page: Page, items: Supplier[], probe: (id: string) => Promise<ProbeResponse>, discovery: unknown = { items: [] }) {
  const calls: { id: string; addr: string; upstreamModel?: string }[] = [];
  const modelCalls: string[] = [];
  await page.route(/\/api\/runtime\/?(?:\?.*)?$/, (route) => route.fulfill({
    json: { mode: "web-gateway", rpcBaseUrl: "/api/rpc", canManageService: false },
  }));
  await page.route(/\/api\/rpc\/?(?:\?.*)?$/, async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    const reply = (result: unknown) => route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    if (method === "appSettings/get") return reply({
      locale: "zh-CN", localeOptions: ["auto", "zh-CN", "en", "ko", "ru"],
      serviceAddr: "localhost:48760", codexCliGuideDismissed: true, theme: "tech", appearancePreset: "classic",
    });
    if (method === "initialize") return reply({ userAgent: "codex_cli_rs/test", codexHome: "C:/Test" });
    if (method === "accountManager/session/current") return reply({ mode: "none", role: "system_admin", permissions: ["system:admin"] });
    if (method === "modelDiscovery/list") return reply(discovery);
    if (method === "aggregateApi/list") return reply({ items });
    if (method === "aggregateApi/testConnection") {
      calls.push({ id: params.id, addr: params.addr, upstreamModel: params.upstreamModel });
      const response = await probe(params.id);
      return route.fulfill({ json: { jsonrpc: "2.0", id, ...response } });
    }
    if (method === "aggregateApi/fetchModels") {
      modelCalls.push(`fetch:${params.id}`);
      return reply({ items: [{ upstreamModel: "new-model", existingModelSlug: null, alreadyLinked: false }] });
    }
    if (method === "aggregateApi/associateModels") {
      modelCalls.push(`link:${params.apiId}:${params.upstreamModels.join(",")}`);
      const item = items.find((row) => row.id === params.apiId);
      if (item) item.modelSlugs = params.upstreamModels;
      return reply({ createdModels: ["new-model"], addedRoutes: ["new-model"], unchangedRoutes: [] });
    }
    return reply({});
  });
  await page.goto("/aggregate-api/");
  const row = (id: string) => page.getByRole("row").filter({ hasText: `Supplier ${id}` });
  await expect(row(items[0].id)).toBeVisible();
  return { calls, modelCalls, row };
}

function testButton(row: Locator) {
  return row.getByRole("button", { name: "测试路由", exact: true });
}

function success(id: string) {
  return { result: { id, ok: true, testedAt: 101, statusCode: 200, latencyMs: 23, message: null } };
}

test.use({ locale: "zh-CN", viewport: { width: 1600, height: 1000 } });

test("choosing a different upstream model only probes that model on demand", async ({ page }) => {
  const pending = Promise.withResolvers<void>();
  const a = { ...supplier("multi"), probeModels: ["z-default", "a-alternative"] };
  const b = { ...supplier("single"), probeModels: ["single-upstream"] };
  const { calls, modelCalls, row } = await openAggregate(page, [a, b], async (id) => {
    await pending.promise;
    return success(id);
  });
  const select = row(a.id).getByRole("combobox", { name: "测试模型" });
  const value = select.locator('[data-slot="select-value"]');
  try {
    await expect(value).toHaveText("z-default");
    await expect(row(b.id)).toContainText("single-upstream");
    await select.click();
    await expect(page.getByRole("option")).toHaveText(["z-default", "a-alternative"]);
    await page.getByRole("option", { name: "a-alternative" }).click();
    await expect(value).toHaveText("a-alternative");
    await expect(row(a.id)).toContainText("未测试");
    await expect(row(b.id)).toContainText("已连通");
    expect(calls).toEqual([]);
    await testButton(row(a.id)).click();
    await expect(select).toBeDisabled();
    await expect.poll(() => calls.length).toBe(1);
    pending.resolve();
    await expect(row(a.id)).toContainText("HTTP 200 · 23 ms");
    await expect(value).toHaveText("a-alternative");
    await select.click();
    await page.getByRole("option", { name: "z-default" }).click();
    await expect(row(a.id)).not.toContainText("HTTP 200");
    await testButton(row(a.id)).click();
    await expect(row(a.id)).toContainText("HTTP 200 · 23 ms");
    await testButton(row(b.id)).click();
    await expect(row(b.id)).toContainText("HTTP 200 · 23 ms");
    expect(calls.map(({ id, upstreamModel }) => [id, upstreamModel])).toEqual([
      [a.id, "a-alternative"], [a.id, "z-default"], [b.id, "single-upstream"],
    ]);
    expect(modelCalls).toEqual([]);
  } finally {
    pending.resolve();
  }
});

test("reloading after probing another model leaves the default model untested", async ({ page }) => {
  const item = { ...supplier("reload"), probeModels: ["default", "alternate"], lastTestAt: 0, lastTestStatus: "" };
  const { calls, row } = await openAggregate(page, [item], async (id) => {
    item.lastTestAt = 101;
    item.lastTestStatus = "success";
    return success(id);
  });
  const picker = row(item.id).getByRole("combobox", { name: "测试模型" });
  await picker.click();
  await page.getByRole("option", { name: "alternate" }).click();
  await testButton(row(item.id)).click();
  await expect(row(item.id)).toContainText("已连通");
  await page.reload();
  await expect(picker).toContainText("default");
  await expect(row(item.id)).toContainText("未测试");
  expect(calls.map((call) => call.upstreamModel)).toEqual(["alternate"]);
});

test("a removed model never triggers an automatic retry on another route", async ({ page }) => {
  const item = { ...supplier("stale"), probeModels: ["default", "removed"] };
  const { calls, row } = await openAggregate(page, [item], async () => {
    item.probeModels = ["default"];
    return { result: { error: "selected aggregate api model route is unavailable" } };
  });
  await row(item.id).getByRole("combobox", { name: "测试模型" }).click();
  await page.getByRole("option", { name: "removed" }).click();
  await testButton(row(item.id)).click();
  await expect(row(item.id)).toContainText("所选模型路由已失效");
  await expect(row(item.id).getByRole("combobox")).toHaveCount(0);
  await expect(row(item.id)).toContainText("default");
  expect(calls.map((call) => call.upstreamModel)).toEqual(["removed"]);
});

test("malformed sync status leaves connection tests usable", async ({ page }) => {
  const { row } = await openAggregate(page, [supplier("available")], async (id) => success(id), {});
  const entry = row("available");
  await expect(entry.getByRole("button", { name: /状态读取失败/ })).toBeVisible();
  await testButton(entry).click();
  await expect(entry).toContainText("HTTP 200 · 23 ms");
});

test("missing route explains the block and linking a model never auto-probes", async ({ page }) => {
  const { calls, modelCalls, row } = await openAggregate(page, [
    { ...supplier("empty"), modelSlugs: [] },
  ], async (id) => success(id));
  const empty = row("empty");
  await expect(testButton(empty)).toBeDisabled();
  await expect(testButton(empty)).toHaveAccessibleDescription(/请先关联模型或启用已有路由/);
  await expect(empty).not.toContainText("已连通");
  expect(modelCalls).toEqual([]);
  await empty.getByRole("button", { name: "去关联模型" }).click();
  const dialog = page.getByRole("dialog", { name: "关联目录模型" });
  await dialog.getByRole("button", { name: "关联所选模型 (1)", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(testButton(empty)).toBeEnabled();
  await expect(empty).toContainText("未测试");
  expect(modelCalls).toEqual(["fetch:empty", "link:empty:new-model"]);
  expect(calls).toEqual([]);
  await testButton(empty).click();
  await expect(empty).toContainText("HTTP 200 · 23 ms");
  expect(calls).toEqual([{ id: "empty", addr: "localhost:48760" }]);
});

test("two rows stay independently busy through filtering, repeated clicks and reverse completion", async ({ page }) => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const a = supplier("alpha", "disabled");
  const b = supplier("beta");
  const { calls, row } = await openAggregate(page, [a, b], async (id) => {
    if (id === a.id) {
      await first.promise;
      return success(id);
    }
    await second.promise;
    Object.assign(b, { lastTestAt: 101, lastTestStatus: "failed", lastTestError: probeError });
    return { result: { id, ok: false, testedAt: 101, statusCode: null, latencyMs: 42, message: probeError } };
  });
  const busy = (id: string) => row(id).getByRole("button", { name: "测试中...", exact: true });
  const toast = page.locator("[data-sonner-toast]");
  try {
    await testButton(row(a.id)).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(busy(a.id)).toBeDisabled();
    await expect.poll(() => calls.length).toBe(1);
    await testButton(row(b.id)).click();
    await expect(busy(b.id)).toBeDisabled();
    await expect(busy(a.id)).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => calls.map(({ id }) => id)).toEqual([a.id, b.id]);
    const filter = page.getByRole("combobox", { name: "状态", exact: true });
    await filter.click();
    await page.getByRole("option", { name: "已启用", exact: true }).click();
    await expect(row(a.id)).toHaveCount(0);
    second.resolve();
    await expect(toast.filter({ hasText: b.supplierName })).toContainText("连通性测试失败");
    await expect(testButton(row(b.id))).toBeEnabled();
    await expect(row(b.id)).toContainText("HTTP 401");
    await expect(row(b.id)).toContainText("请检查上游密钥和模型访问权限。");
    await row(b.id).getByText("失败", { exact: true }).hover();
    await expect(page.locator("body")).not.toContainText(/synthetic-private|private-model|private\.invalid/);
    await filter.click();
    await page.getByRole("option", { name: "全部状态", exact: true }).click();
    await expect(busy(a.id)).toBeDisabled();
    first.resolve();
    await expect(toast.filter({ hasText: a.supplierName })).toContainText("连通性测试成功");
    await expect(row(a.id)).toContainText("已连通");
    await expect(row(a.id)).toContainText("HTTP 200 · 23 ms");
    await expect(row(b.id)).toContainText("HTTP 401");
    expect(calls.map(({ id }) => id)).toEqual([a.id, b.id]);
  } finally {
    first.resolve();
    second.resolve();
  }
});

test("RPC rejection and uncertain delivery replace stale success without raw details or automatic retry", async ({ page }) => {
  const { calls, row } = await openAggregate(page, [supplier("reject"), supplier("unknown")], async (id) =>
    id === "reject" ? { error: { message: privateDetail } } : { result: { error: `rpc_result_unknown: ${privateDetail}` } },
  );
  await testButton(row("reject")).click();
  await expect(row("reject")).toContainText("请求失败");
  await expect(row("reject")).not.toContainText("已连通");
  await testButton(row("unknown")).click();
  await expect(row("unknown")).toContainText("测试结果未知");
  await expect(row("unknown")).toContainText("避免重复请求");
  await expect(page.locator("body")).not.toContainText(/synthetic-private|private\.invalid|rpc_result_unknown/);
  expect(calls.map(({ id }) => id)).toEqual(["reject", "unknown"]);
});
