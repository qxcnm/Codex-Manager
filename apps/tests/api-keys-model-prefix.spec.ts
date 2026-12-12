import { expect, test } from "@playwright/test";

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

async function mockRuntime(page: import("@playwright/test").Page) {
  await page.route("**/api/runtime**", async (route) => {
    await route.fulfill({
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        mode: "web-gateway",
        rpcBaseUrl: "/api/rpc",
        canManageService: false,
        canSelfUpdate: false,
        canCloseToTray: false,
        canOpenLocalDir: false,
        canUseBrowserFileImport: true,
        canUseBrowserDownloadExport: true,
      }),
    });
  });
}

async function mockApiKeyRpc(
  page: import("@playwright/test").Page,
  options: {
    apiKeys?: unknown[];
    onMethod?: (method: string, payload: Record<string, unknown>) => unknown | undefined;
  } = {},
) {
  const apiKeys =
    options.apiKeys ||
    [
      {
        id: "key-spark",
        name: "Spark Key",
        model_slug: "gpt-5.3-codex-unknown",
        reasoning_effort: "medium",
        service_tier: "default",
        protocol_type: "openai_compat",
        rotation_strategy: "account_rotation",
        status: "enabled",
        created_at: 1_770_000_000,
      },
    ];

  await page.route("**/api/rpc**", async (route) => {
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    const method = typeof payload?.method === "string" ? payload.method : "";
    const id = payload?.id ?? 1;

    const ok = (result: unknown) =>
      route.fulfill({
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          result,
        }),
      });

    const customResult = await options.onMethod?.(method, payload);
    if (customResult !== undefined) {
      await ok(customResult);
      return;
    }

    if (method === "appSettings/get") {
      await ok(SETTINGS_SNAPSHOT);
      return;
    }
    if (method === "initialize") {
      await ok({
        userAgent: "codex_cli_rs/0.1.19",
        codexHome: "C:/Users/Test/.codex",
        platformFamily: "windows",
        platformOs: "windows",
      });
      return;
    }
    if (method === "accountManager/session/current") {
      await ok({
        mode: "none",
        currentUser: null,
        role: "system_admin",
        permissions: ["system:admin"],
        distributionEnabled: false,
      });
      return;
    }
    if (method === "gateway/concurrencyRecommendation/get") {
      await ok({
        usageRefreshWorkers: 4,
        httpWorkerFactor: 4,
        httpWorkerMin: 8,
        httpStreamWorkerFactor: 1,
        httpStreamWorkerMin: 2,
        accountMaxInflight: 1,
      });
      return;
    }
    if (method === "apikey/list") {
      await ok({ items: apiKeys });
      return;
    }
    if (method === "account/list") {
      await ok({
        items: [
          {
            id: "account-team-a",
            label: "Team A account",
            group_name: "team-a",
            status: "active",
            sort: 0,
          },
          {
            id: "account-team-b",
            label: "Team B account",
            group_name: "team-b",
            status: "active",
            sort: 1,
          },
        ],
        total: 2,
        page: 1,
        pageSize: 2,
      });
      return;
    }
    if (method === "apikey/managedModelListV2") {
      await ok({
        items: [
          {
            id: "builtin:gpt-5.3-codex",
            slug: "gpt-5.3-codex",
            displayName: "GPT-5.3 Codex",
            description: "Latest frontier agentic coding model.",
            provider: "openai",
            family: "gpt-5",
            category: "codex",
            tags: ["reasoning", "coding"],
            origin: "builtin",
            enabled: true,
            supportedInApi: true,
            visibility: "list",
            sortOrder: 0,
            contextWindow: 400000,
            maxContextWindow: 400000,
            defaultReasoningEffort: "medium",
            capabilities: { inputModalities: ["text", "image"] },
            instructionsMode: "fallback",
            instructionsText: null,
            fastPolicy: "passthrough",
            builtinRevision: 1,
            userEdited: false,
            price: {
              priceStatus: "official",
              priceSource: "e2e-fixture",
              inputMicrousdPer1m: 1250000,
              cachedInputMicrousdPer1m: 125000,
              outputMicrousdPer1m: 10000000,
            },
            priceTiers: [],
            routes: [],
            permissionGroupIds: [],
            createdAt: 1770000000,
            updatedAt: 1770000000,
          },
          {
            id: "builtin:gpt-image-2",
            slug: "gpt-image-2",
            displayName: "GPT Image 2",
            description: "State-of-the-art image generation and editing model.",
            provider: "openai",
            family: "gpt-image",
            category: "image",
            tags: ["image-generation", "image-editing"],
            origin: "builtin",
            enabled: true,
            supportedInApi: true,
            visibility: "list",
            sortOrder: 44,
            contextWindow: null,
            maxContextWindow: null,
            defaultReasoningEffort: null,
            capabilities: {
              reasoning_efforts: [],
              service_tiers: [],
              additional_speed_tiers: [],
              input_modalities: ["text", "image"],
              output_modalities: ["image"],
              supported_endpoints: [
                "/v1/images/generations",
                "/v1/images/edits",
              ],
              supports_text_generation: false,
            },
            instructionsMode: "passthrough",
            instructionsText: null,
            fastPolicy: "passthrough",
            builtinRevision: 5,
            userEdited: false,
            price: {
              priceStatus: "official",
              priceSource:
                "https://developers.openai.com/api/docs/pricing#image-generation",
              inputMicrousdPer1m: 8000000,
              cachedInputMicrousdPer1m: 2000000,
              outputMicrousdPer1m: 30000000,
            },
            priceTiers: [],
            routes: [],
            permissionGroupIds: [],
            createdAt: 1770000000,
            updatedAt: 1770000000,
          },
        ],
        stats: {
          total: 2,
          enabled: 2,
          builtin: 2,
          custom: 0,
          priceMissing: 0,
          missingRoute: 2,
        },
      });
      return;
    }
    if (method === "apikey/usageStats") {
      await ok([]);
      return;
    }

    await route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: `Unhandled RPC method in test: ${method}`,
        },
      }),
    });
  });
}

test("api key modal reuses prefix model metadata for long model slugs", async ({ page }) => {
  await mockRuntime(page);
  await mockApiKeyRpc(page);

  await page.goto("/apikeys/");
  await expect(page.getByRole("main").getByRole("heading", { name: "平台密钥" })).toBeVisible();
  await expect(page.locator("tr", { hasText: "Spark Key" })).toBeVisible();
  await expect(page.locator("tr", { hasText: "gpt-5.3-codex-unknown" })).toBeVisible();

  await page.locator("tr", { hasText: "Spark Key" }).getByTitle("编辑配置").click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "编辑平台密钥" })).toBeVisible();
  await dialog.getByText("GPT-5.3 Codex", { exact: true }).click();
  await expect(
    page.getByRole("option", { name: /GPT-5\.3 Codex/ }).first(),
  ).toBeVisible();
});

test("api key modal hides image-only models when creating a key", async ({ page }) => {
  await mockRuntime(page);
  await mockApiKeyRpc(page, { apiKeys: [] });

  await page.goto("/apikeys/");
  await page.getByRole("button", { name: "创建密钥" }).click();

  const dialog = page.getByRole("dialog");
  const modelSelect = dialog
    .getByText("绑定模型 (可选)", { exact: true })
    .locator("..")
    .getByRole("combobox");
  await modelSelect.click();

  await expect(page.getByRole("option", { name: "GPT-5.3 Codex" })).toBeVisible();
  await expect(page.getByRole("option", { name: "GPT Image 2" })).toHaveCount(0);
});

test("api key modal can migrate an existing image-only binding to a text model", async ({
  page,
}) => {
  const updatePayloads: Record<string, unknown>[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [
      {
        id: "key-image",
        name: "Image Key",
        model_slug: "gpt-image-2",
        reasoning_effort: "auto",
        service_tier: "auto",
        protocol_type: "openai_compat",
        rotation_strategy: "account_rotation",
        status: "enabled",
        created_at: 1_770_000_002,
      },
    ],
    onMethod: (method, payload) => {
      if (method === "apikey/updateModel") {
        updatePayloads.push(payload);
        return { ok: true };
      }
      return undefined;
    },
  });

  await page.goto("/apikeys/");
  await page.locator("tr", { hasText: "Image Key" }).getByTitle("编辑配置").click();

  const dialog = page.getByRole("dialog");
  const modelSelect = dialog
    .getByText("绑定模型 (可选)", { exact: true })
    .locator("..")
    .getByRole("combobox");
  await expect(modelSelect).toContainText("GPT Image 2");
  await expect(dialog.getByRole("button", { name: "完成" })).toBeDisabled();
  await modelSelect.click();
  await expect(page.getByRole("option", { name: "GPT Image 2" })).toBeVisible();
  await page.getByRole("option", { name: "GPT-5.3 Codex" }).click();
  await expect(modelSelect).toContainText("GPT-5.3 Codex");

  await dialog.getByRole("button", { name: "完成" }).click();

  await expect.poll(() => updatePayloads.length).toBe(1);
  const params = updatePayloads[0]?.params as Record<string, unknown>;
  expect(params.modelSlug).toBe("gpt-5.3-codex");
});

test("api key modal displays and submits hybrid rotation", async ({ page }) => {
  const updatePayloads: Record<string, unknown>[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [
      {
        id: "key-hybrid",
        name: "Hybrid Key",
        model_slug: "gpt-5.3-codex-unknown",
        reasoning_effort: "medium",
        service_tier: "default",
        protocol_type: "anthropic_native",
        rotation_strategy: "hybrid_rotation",
        account_plan_filter: "plus",
        account_group_filter: "team-a",
        status: "enabled",
        created_at: 1_770_000_001,
      },
    ],
    onMethod: (method, payload) => {
      if (method === "apikey/updateModel") {
        updatePayloads.push(payload);
        return { ok: true };
      }
      return undefined;
    },
  });

  await page.goto("/apikeys/");
  const row = page.locator("tr", { hasText: "Hybrid Key" });
  await expect(row).toBeVisible();
  await expect(row.getByText("混合轮转（账号优先）", { exact: true })).toBeVisible();
  await expect(row.getByText("账号分组: team-a", { exact: true })).toBeVisible();

  await row.getByTitle("编辑配置").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "编辑平台密钥" })).toBeVisible();
  await expect(dialog.getByText("混合轮转（账号优先）", { exact: true })).toBeVisible();
  await expect(dialog.getByText("账号计划筛选", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Plus", { exact: true })).toBeVisible();
  await expect(dialog.getByText("账号分组筛选", { exact: true })).toBeVisible();
  await expect(dialog.getByText("team-a", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "完成" }).click();

  await expect.poll(() => updatePayloads.length).toBe(1);
  const params = updatePayloads[0]?.params as Record<string, unknown>;
  expect(params.protocolType).toBe("anthropic_native");
  expect(params.rotationStrategy).toBe("hybrid_rotation");
  expect(params.accountPlanFilter).toBe("plus");
  expect(params.accountGroupFilter).toBe("team-a");
});

test("api key modal can select hybrid rotation on create", async ({ page }) => {
  const createPayloads: Record<string, unknown>[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [],
    onMethod: (method, payload) => {
      if (method === "apikey/create") {
        createPayloads.push(payload);
        return { id: "key-created", key: "cm-test-key" };
      }
      return undefined;
    },
  });

  await page.goto("/apikeys/");
  await page.getByRole("button", { name: "创建密钥" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "创建平台密钥" })).toBeVisible();
  await expect(dialog.getByLabel("自定义 API Key (可选)")).toBeVisible();
  await dialog.getByLabel("自定义 API Key (可选)").fill("sk-cm-custom-fixed");
  await dialog.getByText("账号轮转", { exact: true }).click();
  await page.getByText("混合轮转（账号优先）", { exact: true }).click();
  await expect(dialog.getByText("账号计划筛选", { exact: true })).toBeVisible();
  await expect(dialog.getByText("账号分组筛选", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "完成" }).click();

  await expect.poll(() => createPayloads.length).toBe(1);
  await expect(dialog).not.toBeVisible();
  const params = createPayloads[0]?.params as Record<string, unknown>;
  expect(params.rotationStrategy).toBe("hybrid_rotation");
  expect(params.customKey).toBe("sk-cm-custom-fixed");
});

test("invalid custom keys and quotas block creation without rewriting the input", async ({ page }) => {
  const creates: Record<string, unknown>[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [],
    onMethod(method, payload) {
      if (method === "apikey/create") {
        creates.push(payload.params as Record<string, unknown>);
        return { id: "key-created", key: "synthetic-generated" };
      }
    },
  });
  await page.goto("/apikeys/");
  await page.getByRole("button", { name: "创建密钥" }).click();
  const dialog = page.getByRole("dialog", { name: "创建平台密钥" });
  const save = dialog.getByRole("button", { name: "完成" });
  const key = dialog.locator("#customKey");
  const quota = dialog.locator("#quotaLimitTokens");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("invalid key");
  await expect(key).toHaveAttribute("aria-invalid", "true");
  await expect(save).toBeDisabled();
  await key.fill("🔑".repeat(129));
  await expect(dialog.locator("#customKey-error")).toContainText("512");
  await key.fill(" x ");
  for (const invalid of ["-1", "1e3", "0", "0.0009"]) {
    await quota.fill(invalid);
    await expect(quota).toHaveValue(invalid);
    await expect(quota).toHaveAttribute("aria-invalid", "true");
    await expect(save).toBeDisabled();
  }
  expect(creates).toHaveLength(0);
  await quota.fill("1.001");
  await quota.locator("..").getByRole("combobox").click();
  await page.getByRole("option", { name: "M", exact: true }).click();
  await expect(quota).toHaveValue("0.001001");
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(creates).toHaveLength(1);
  expect(creates[0]).toMatchObject({ customKey: "x", quotaLimitTokens: 1001 });
  await expect(page.locator("body")).not.toContainText("synthetic-generated");
});

test("model search matches names and slugs, clears on close and allows following requests", async ({ page }) => {
  const creates: Record<string, unknown>[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [],
    onMethod(method, payload) {
      if (method === "apikey/create") {
        creates.push(payload.params as Record<string, unknown>);
        return { id: "key-created", key: "synthetic-generated" };
      }
    },
  });
  await page.goto("/apikeys/");
  await page.getByRole("button", { name: "创建密钥" }).click();
  const trigger = page.locator("#api-key-model");
  await trigger.click();
  const search = page.getByPlaceholder("搜索模型名称或标识");
  const textModel = page.getByRole("option", { name: /GPT-5\.3 Codex/ });
  await search.fill("5.3 co");
  await expect(textModel).toBeVisible();
  await expect(page.getByRole("option", { name: "跟随请求" })).toHaveCount(0);
  await search.fill("image");
  await expect(page.getByText("没有匹配的模型", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "清空模型搜索" }).click();
  await expect(search).toHaveValue("");
  await search.fill("3-CoDeX");
  await textModel.click();
  await expect(trigger).toContainText("GPT-5.3 Codex");
  await trigger.click();
  await expect(search).toHaveValue("");
  await page.getByRole("option", { name: "跟随请求" }).click();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect.poll(() => creates.length).toBe(1);
  expect(creates[0]).toMatchObject({ modelSlug: null, customKey: null, quotaLimitTokens: null });
});

test("member edits preserve a long alias and omit admin routing and owner changes", async ({ page }) => {
  const updates: Record<string, unknown>[] = [];
  const ownerChanges: unknown[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    onMethod(method, payload) {
      if (method === "accountManager/session/current") {
        return {
          mode: "accounts", role: "member", permissions: ["apikey:self", "models:read"],
          currentUser: { id: "member-a", username: "member-a", role: "member", status: "active" },
          distributionEnabled: true,
        };
      }
      if (method === "accountManager/apiKeyOwners/set") ownerChanges.push(payload.params);
      if (method === "apikey/updateModel") {
        updates.push(payload.params as Record<string, unknown>);
        return { ok: true };
      }
    },
  });
  await page.goto("/apikeys/");
  await page.locator("tr", { hasText: "Spark Key" }).getByTitle("编辑配置").click();
  const dialog = page.getByRole("dialog", { name: "编辑平台密钥" });
  await expect(dialog.locator("#api-key-model")).toContainText("GPT-5.3 Codex");
  await expect(dialog.getByText("轮转策略", { exact: true })).toHaveCount(0);
  await expect(dialog.locator("#api-key-owner")).toHaveCount(0);
  await dialog.locator("#name").fill("Updated alias");
  await dialog.getByRole("button", { name: "完成" }).click();
  await expect(dialog).toHaveCount(0);
  expect(updates).toHaveLength(1);
  expect(updates[0]).toMatchObject({ name: "Updated alias", modelSlug: "gpt-5.3-codex-unknown" });
  for (const field of ["rotationStrategy", "aggregateApiId", "accountPlanFilter", "accountGroupFilter"]) {
    expect(updates[0]).not.toHaveProperty(field);
  }
  expect(ownerChanges).toHaveLength(0);
});

test("copy never reveals a secret or echoes clipboard errors; explicit reveals can be cleared", async ({ page }) => {
  const writes: string[] = [];
  const secret = "synthetic-secret-for-clipboard";
  let reads = 0;
  await page.exposeFunction("mockKeyWrite", (text: string) => {
    if (writes.length) throw new Error(`Write denied for ${text}`);
    writes.push(text);
  });
  await page.addInitScript(() => {
    const mock = window as typeof window & { mockKeyWrite: (text: string) => Promise<void> };
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: (text: string) => mock.mockKeyWrite(text) },
    });
  });
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    onMethod(method) {
      if (method === "apikey/readSecret") {
        reads++;
        return { key: secret };
      }
    },
  });
  await page.goto("/apikeys/");
  const row = page.locator("tr", { hasText: "Spark Key" });
  const copy = row.getByRole("button", { name: "复制密钥" });
  const reveal = row.getByRole("button", { name: "显示密钥" });
  await expect(copy).toBeEnabled();
  expect(reads).toBe(0);
  await copy.click();
  await expect(page.getByText("密钥已复制", { exact: true })).toBeVisible();
  expect(writes).toEqual([secret]);
  await expect(page.locator("body")).not.toContainText(secret);
  await reveal.click();
  await expect(row).toContainText(secret);
  await expect(page.locator(`[title*="${secret}"]`)).toHaveCount(0);
  await row.getByRole("button", { name: "隐藏密钥" }).click();
  await expect(row).not.toContainText(secret);
  await reveal.click();
  await expect(row).toContainText(secret);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(row).not.toContainText(secret);
  await copy.click();
  await expect(page.getByText("复制失败", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(secret);
  expect(reads).toBe(4);
  expect(writes).toEqual([secret]);
});

test("a late secret response after pagehide cannot write to the clipboard", async ({ page }) => {
  let release!: (result: { key: string }) => void;
  const delayed = new Promise<{ key: string }>((resolve) => { release = resolve; });
  let reads = 0;
  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(window, "syntheticWrites", { value: writes });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => { writes.push(text); } },
    });
  });
  const getWrites = () => page.evaluate(() => Reflect.get(window, "syntheticWrites"));
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    onMethod(method) {
      if (method === "apikey/readSecret") {
        return ++reads === 1 ? delayed : { key: "synthetic-fresh" };
      }
    },
  });
  await page.goto("/apikeys/");
  const row = page.locator("tr", { hasText: "Spark Key" });
  const copy = row.getByRole("button", { name: "复制密钥" });
  await copy.click();
  await expect.poll(() => reads).toBe(1);
  await expect(copy).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await copy.click();
  await expect.poll(getWrites).toEqual(["synthetic-fresh"]);
  const lateResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rpc") &&
    response.request().method() === "POST" &&
    response.request().postDataJSON()?.method === "apikey/readSecret",
  );
  release({ key: "synthetic-late" });
  await (await lateResponse).finished();
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  expect(await getWrites()).toEqual(["synthetic-fresh"]);
  await expect(row).not.toContainText("synthetic-late");
});

test("delayed members do not reset the draft or allow an ineligible owner", async ({ page }) => {
  let release!: (users: unknown[]) => void;
  const users = new Promise<unknown[]>((resolve) => { release = resolve; });
  const creates: unknown[] = [];
  const assignments: unknown[] = [];
  await mockRuntime(page);
  await mockApiKeyRpc(page, {
    apiKeys: [],
    onMethod(method, payload) {
      if (method === "accountManager/session/current") {
        return {
          mode: "accounts", role: "admin", permissions: ["system:admin"], distributionEnabled: true,
          currentUser: { id: "admin-a", username: "Admin A", role: "admin", status: "active" },
        };
      }
      if (method === "accountManager/status") return { distributionEnabled: true, mode: "accounts" };
      if (method === "accountManager/users/list") return users;
      if (method === "accountManager/apiKeyOwners/list") return [];
      if (method === "apikey/create") {
        creates.push(payload.params);
        return { id: "synthetic-id", key: "synthetic-generated" };
      }
      if (method === "accountManager/apiKeyOwners/set") {
        assignments.push(payload.params);
        return payload.params;
      }
    },
  });
  await page.goto("/apikeys/");
  await page.getByRole("button", { name: "创建密钥" }).click();
  const dialog = page.getByRole("dialog", { name: "创建平台密钥" });
  const owner = dialog.locator("#api-key-owner");
  const save = dialog.getByRole("button", { name: "完成" });
  await dialog.locator("#name").fill("Synthetic draft");
  await expect(save).toBeDisabled();
  await expect(owner).toBeDisabled();
  release([
    { id: "admin-a", username: "Admin A", role: "admin", status: "active" },
    { id: "disabled-a", username: "Disabled A", role: "member", status: "disabled" },
    { id: "member-a", username: "Member A", role: "member", status: "active" },
  ]);
  await expect(owner).toBeEnabled();
  await expect(save).toBeDisabled();
  await expect(dialog.locator("#name")).toHaveValue("Synthetic draft");
  await owner.click();
  await expect(page.getByRole("option", { name: "Member A" })).toBeVisible();
  await expect(page.getByRole("option", { name: /Admin A|Disabled A/ })).toHaveCount(0);
  await page.getByRole("option", { name: "Member A" }).click();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(creates).toHaveLength(1);
  expect(creates[0]).toMatchObject({ name: "Synthetic draft", protocolType: "openai_compat" });
  expect(assignments).toEqual([
    { keyId: "synthetic-id", ownerKind: "user", ownerUserId: "member-a", projectId: null },
  ]);
});
