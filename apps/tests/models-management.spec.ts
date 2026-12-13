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
  freeAccountMaxModelOptions: [
    "auto",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-5.5",
  ],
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

const LONG_AGGREGATE_ID =
  "aggregate-provider-with-an-exceptionally-long-identifier-for-layout-testing";
const LONG_AGGREGATE_NAME =
  "Aggregate Provider With An Exceptionally Long Display Name For Layout Testing";

type JsonObject = Record<string, unknown>;

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type MockState = {
  models: JsonObject[];
  modelOrder: string[] | null;
  sessionRole: "system_admin" | "member";
  orderCalls: JsonObject[];
  orderError: string | null;
  orderDelayMs: number;
  upserts: JsonObject[];
  upsertError: string | null;
  stateUpdates: JsonObject[];
  stateUpdateError: string | null;
  batchStateUpdates: JsonObject[];
  batchStateUpdateError: string | null;
  batchStateUpdateDelayMs: number;
  deletes: string[];
  importCalls: Array<{ method: string; params: JsonObject }>;
  applyModelCalls: JsonObject[];
  applyModelError: string | null;
  applyModelDelayMs: number;
  managedCatalogActive: boolean;
  priceSyncCalls: JsonObject[];
  priceSyncError: string | null;
  priceSyncDelayMs: number;
  priceSyncFailedSources: string[];
  listCalls: number;
  listError: string | null;
  listDelayMs: number;
  listErrorAfterDelete: string | null;
  listDelayAfterDeleteMs: number;
  deleteDelayMs: number;
  deleteErrors: Record<string, string>;
};

const IMAGE_BUILTIN_SLUGS = new Set([
  "gpt-image-2",
  "gpt-image-2.5-sunburst",
  "gpt-image-2.5-flare",
]);

const IMAGE_25_SLUGS = [
  "gpt-image-2.5-sunburst",
  "gpt-image-2.5-flare",
] as const;

const LONG_CONTEXT_SLUGS = new Set([
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
]);

const CACHE_WRITE_SLUGS = new Set([
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
]);

const PRICED_MODELS: Record<string, [number, number, number]> = {
  "gpt-6-astra": [10_000_000, 1_000_000, 50_000_000],
  "gpt-6-sol": [2_000_000, 200_000, 10_000_000],
  "gpt-6-luna": [100_000, 10_000, 500_000],
  "gpt-5.6-sol": [5_000_000, 500_000, 30_000_000],
  "gpt-5.6-terra": [2_000_000, 200_000, 12_000_000],
  "gpt-5.6-luna": [200_000, 20_000, 1_200_000],
  "gpt-5.5": [5_000_000, 500_000, 30_000_000],
  "gpt-image-2": [8_000_000, 2_000_000, 30_000_000],
};

const VISIBLE_PRICED_MODELS = [...Object.keys(PRICED_MODELS), ...IMAGE_25_SLUGS];

function builtinModel(
  slug: string,
  sortOrder: number,
  visibility: "list" | "hide" = "list",
): JsonObject {
  const rates = PRICED_MODELS[slug] ?? null;
  const isImageModel = IMAGE_BUILTIN_SLUGS.has(slug);
  const hasCacheWrite = CACHE_WRITE_SLUGS.has(slug);
  const hasLongContext = LONG_CONTEXT_SLUGS.has(slug);
  const displayNames: Record<string, string> = {
    "gpt-6-astra": "GPT-6-Astra",
    "gpt-6-sol": "GPT-6-Sol",
    "gpt-6-luna": "GPT-6-Luna",
    "gpt-5.6-sol": "GPT-5.6-Sol",
    "gpt-5.6-terra": "GPT-5.6-Terra",
    "gpt-5.6-luna": "GPT-5.6-Luna",
    "gpt-5.5": "GPT-5.5",
    "codex-auto-review": "Codex Auto Review",
  };
  const imageDisplayNames: Record<string, string> = {
    "gpt-image-2": "GPT Image 2",
    "gpt-image-2.5-sunburst": "GPT Image 2.5 Sunburst",
    "gpt-image-2.5-flare": "GPT Image 2.5 Flare",
  };
  const descriptions: Record<string, string> = {
    "gpt-6-astra": "Our most capable model for complex, demanding work.",
    "gpt-6-sol": "Latest frontier agentic coding model.",
    "gpt-6-luna": "Fast and affordable agentic coding model.",
    "gpt-5.6-sol": "Older coding model for complex work.",
    "gpt-5.6-terra": "Older balanced model for straightforward work.",
    "gpt-5.6-luna": "Older fast and efficient model.",
    "gpt-5.5": "Frontier model for complex coding, research, and real-world work.",
    "gpt-image-2": "State-of-the-art image generation and editing model.",
    "gpt-image-2.5-sunburst":
      "Advanced image generation with high instruction following and image fidelity.",
    "gpt-image-2.5-flare": "Fast, high-quality everyday image generation.",
  };
  const price = rates
    ? {
        priceStatus: "official",
        priceSource: isImageModel
          ? "https://developers.openai.com/api/docs/pricing#image-generation"
          : slug === "gpt-6-astra"
            ? "https://developers.openai.com/api/docs/models/gpt-6-astra"
            : slug === "gpt-6-sol" || slug === "gpt-6-luna"
              ? "https://developers.openai.com/api/docs/pricing"
              : slug.startsWith("gpt-5.6")
                ? "https://developers.openai.com/api/docs/models/compare"
                : "verified_seed_2026-05-11",
        inputMicrousdPer1m: rates[0],
        cachedInputMicrousdPer1m: rates[1],
        cacheWriteMicrousdPer1m: hasCacheWrite
          ? rates[0] * 1.25
          : null,
        outputMicrousdPer1m: rates[2],
      }
    : {
        priceStatus: "missing",
        priceSource: IMAGE_25_SLUGS.includes(
          slug as (typeof IMAGE_25_SLUGS)[number],
        )
          ? `https://developers.openai.com/api/docs/models/${slug}`
          : null,
        inputMicrousdPer1m: null,
        cachedInputMicrousdPer1m: null,
        cacheWriteMicrousdPer1m: null,
        outputMicrousdPer1m: null,
      };
  return {
    id: `builtin:${slug}`,
    slug,
    displayName:
      imageDisplayNames[slug] ?? displayNames[slug] ?? slug.toUpperCase(),
    description: descriptions[slug] ?? `${slug} builtin`,
    provider: "openai",
    family: isImageModel ? "gpt-image" : slug.startsWith("gpt-6-") ? "gpt-6" : "gpt-5",
    category: isImageModel ? "image" : "reasoning",
    tags: isImageModel ? ["image-generation", "image-editing"] : ["coding"],
    origin: "builtin",
    enabled: true,
    supportedInApi: true,
    visibility,
    sortOrder,
    contextWindow: isImageModel ? null : 272_000,
    maxContextWindow: isImageModel
      ? null
      : slug === "gpt-6-astra" ||
          slug.startsWith("gpt-6-") ||
          slug.startsWith("gpt-5.6")
        ? 872_000
        : slug === "codex-auto-review"
          ? 1_000_000
          : 272_000,
    defaultReasoningEffort: isImageModel
      ? null
      : slug === "gpt-6-astra" || slug === "gpt-5.6-sol"
        ? "low"
        : slug === "gpt-6-luna"
          ? "high"
          : "medium",
    capabilities: isImageModel
      ? {
          reasoningEfforts: [],
          serviceTiers: [],
          additionalSpeedTiers: [],
          inputModalities: ["text", "image"],
          outputModalities: ["image"],
          supportedEndpoints: [
            "/v1/images/generations",
            "/v1/images/edits",
          ],
            snapshot:
              slug === "gpt-image-2"
                ? "gpt-image-2-2026-04-21"
                : `${slug}-2026-09-08`,
            supportsTextGeneration: false,
            supportsImageGeneration: true,
            supportsImageEditing: true,
            supportsTransparentBackground: slug !== "gpt-image-2",
          }
        : {
            reasoningEfforts:
              slug === "gpt-6-astra" ||
              slug === "gpt-6-sol" ||
              slug.startsWith("gpt-5.6")
                ? [
                    "low",
                    "medium",
                    "high",
                    "xhigh",
                    "max",
                    ...(slug === "gpt-6-astra" ||
                    slug === "gpt-6-sol" ||
                    slug !== "gpt-5.6-luna"
                      ? ["ultra"]
                      : []),
                  ]
                : [
                    "low",
                    "medium",
                    "high",
                    "xhigh",
                    ...(slug.startsWith("gpt-6-") ? ["max"] : []),
                  ],
            serviceTiers:
              slug === "gpt-6-sol" || slug === "gpt-5.6-sol"
                ? ["priority", "ultrafast"]
                : slug === "codex-auto-review"
                  ? []
                  : ["priority"],
            additionalSpeedTiers:
              slug === "codex-auto-review"
                ? []
                : ["fast"],
            inputModalities: ["text", "image"],
            supportsParallelToolCalls: true,
          },
    instructionsMode: "passthrough",
    instructionsText: null,
    fastPolicy: "passthrough",
    builtinRevision: 9,
    userEdited: false,
    price,
    priceTiers: rates
      ? [
          {
            minInputTokens: 0,
            inputMicrousdPer1m: rates[0],
            cachedInputMicrousdPer1m: rates[1],
            cacheWriteMicrousdPer1m: hasCacheWrite
              ? rates[0] * 1.25
              : null,
            outputMicrousdPer1m: rates[2],
          },
          ...(hasLongContext
            ? [
                {
                  minInputTokens: slug === "gpt-5.5" ? 272_000 : 272_001,
                  inputMicrousdPer1m: rates[0] * 2,
                  cachedInputMicrousdPer1m: rates[1] * 2,
                  cacheWriteMicrousdPer1m: hasCacheWrite
                    ? rates[0] * 2.5
                    : null,
                  outputMicrousdPer1m: (rates[2] * 3) / 2,
                },
              ]
            : []),
        ]
      : [],
    routes: [
      {
        id: `route:${slug}`,
        sourceKind: "account_pool",
        sourceId: "default",
        upstreamModel: slug,
        enabled: true,
        priority: 0,
        weight: 1,
      },
    ],
    permissionGroupIds: rates ? ["mg_default"] : [],
    createdAt: 1_770_000_000,
    updatedAt: 1_770_000_000,
  };
}

function freshModels(): JsonObject[] {
  return [
    builtinModel("gpt-6-astra", 1),
    builtinModel("gpt-6-sol", 2),
    builtinModel("gpt-6-luna", 3),
    builtinModel("gpt-5.6-sol", 4),
    builtinModel("gpt-5.6-terra", 7),
    builtinModel("gpt-5.6-luna", 8),
    builtinModel("gpt-5.5", 7),
    builtinModel("codex-auto-review", 43, "hide"),
    builtinModel("gpt-image-2", 44),
    builtinModel("gpt-image-2.5-sunburst", 45),
    builtinModel("gpt-image-2.5-flare", 46),
  ];
}

function catalogResult(models: JsonObject[], displayOrder: string[] | null = null) {
  const positions = new Map(displayOrder?.map((slug, index) => [slug, index]));
  return {
    items: [...models].sort(
      (left, right) =>
        (positions.get(String(left.slug)) ?? Number.MAX_SAFE_INTEGER) -
          (positions.get(String(right.slug)) ?? Number.MAX_SAFE_INTEGER) ||
        Number(left.sortOrder) - Number(right.sortOrder) ||
        String(left.slug).localeCompare(String(right.slug), "en"),
    ),
    stats: {
      total: models.length,
      enabled: models.filter((model) => model.enabled === true).length,
      builtin: models.filter((model) => model.origin === "builtin").length,
      custom: models.filter((model) => model.origin === "custom").length,
      priceMissing: models.filter(
        (model) => (model.price as JsonObject)?.priceStatus === "missing",
      ).length,
      missingRoute: models.filter(
        (model) =>
          !Array.isArray(model.routes) ||
          !model.routes.some((route) => (route as JsonObject).enabled === true),
      ).length,
    },
  };
}

function orderModels(): JsonObject[] {
  return [
    builtinModel("sort-a", 10),
    builtinModel("sort-hidden", 20, "hide"),
    builtinModel("sort-b", 30),
    { ...builtinModel("other-model", 40), enabled: false },
    builtinModel("sort-c", 50),
  ];
}

async function visibleModelSlugs(page: Page): Promise<string[]> {
  return page.locator("[data-model-slug]").evaluateAll((rows) =>
    rows.map((row) => row.getAttribute("data-model-slug") || ""),
  );
}

async function dragModel(page: Page, source: string, target: string) {
  await page.getByRole("button", { name: `移动模型 ${source}`, exact: true })
    .dragTo(page.locator(`[data-model-slug="${target}"]`));
}

function routeOrderModel(): JsonObject {
  return {
    ...builtinModel("gpt-6-sol", 2),
    routes: [
      { id: "route-first", sourceKind: "account_pool", sourceId: "default", upstreamModel: "first-upstream", enabled: true, priority: 30, weight: 2 },
      { id: "route-second", sourceKind: "aggregate_api", sourceId: "agg-1", upstreamModel: "second-upstream", enabled: false, priority: 20, weight: 7 },
      { id: "route-third", sourceKind: "aggregate_api", sourceId: LONG_AGGREGATE_ID, upstreamModel: "third-upstream", enabled: true, priority: 20, weight: 5 },
    ],
  };
}

function importedModel(): JsonObject {
  return {
    ...builtinModel("imported-local", 60),
    id: "custom:imported-local",
    displayName: "Imported Local",
    origin: "custom",
    builtinRevision: null,
    userEdited: true,
    price: {
      priceStatus: "custom",
      priceSource: "local-import",
      inputMicrousdPer1m: 1_000_000,
      cachedInputMicrousdPer1m: 100_000,
      cacheWriteMicrousdPer1m: null,
      outputMicrousdPer1m: 5_000_000,
    },
    permissionGroupIds: [],
  };
}

async function installMockRuntime(page: Page): Promise<MockState> {
  const state: MockState = {
    models: freshModels(),
    modelOrder: null,
    sessionRole: "system_admin",
    orderCalls: [],
    orderError: null,
    orderDelayMs: 0,
    upserts: [],
    upsertError: null,
    stateUpdates: [],
    stateUpdateError: null,
    batchStateUpdates: [],
    batchStateUpdateError: null,
    batchStateUpdateDelayMs: 0,
    deletes: [],
    importCalls: [],
    applyModelCalls: [],
    applyModelError: null,
    applyModelDelayMs: 0,
    managedCatalogActive: false,
    priceSyncCalls: [],
    priceSyncError: null,
    priceSyncDelayMs: 0,
    priceSyncFailedSources: [],
    listCalls: 0,
    listError: null,
    listDelayMs: 0,
    listErrorAfterDelete: null,
    listDelayAfterDeleteMs: 0,
    deleteDelayMs: 0,
    deleteErrors: {},
  };

  await page.route("**/api/runtime*", async (route) => {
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

  await page.route("**/api/rpc*", async (route) => {
    const payload = route.request().postDataJSON();
    const method = typeof payload?.method === "string" ? payload.method : "";
    const id = payload?.id ?? 1;
    const params =
      payload?.params && typeof payload.params === "object"
        ? (payload.params as JsonObject)
        : {};
    const ok = (result: unknown) =>
      route.fulfill({
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ jsonrpc: "2.0", id, result }),
      });

    if (method === "appSettings/get") {
      await ok(SETTINGS_SNAPSHOT);
      return;
    }
    if (method === "accountManager/session/current") {
      await ok({
        mode: "server",
        role: state.sessionRole,
        currentUser: null,
        permissions: state.sessionRole === "system_admin" ? ["*"] : [],
        distributionEnabled: true,
      });
      return;
    }
    if (method === "initialize") {
      await ok({
        version: "0.4.0",
        userAgent: "codex_cli_rs/0.1.19",
        codexHome: "/tmp/.codex",
        platformFamily: "linux",
        platformOs: "linux",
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
    if (method === "codexProfile/get") {
      await ok({
        codexHome: "/tmp/.codex",
        mode: "gateway",
        selectedAccountId: null,
        selectedApiKeyId: null,
        gatewayBaseUrl: "http://localhost:48760/v1",
        profileWritable: true,
        managedCatalogActive: state.managedCatalogActive,
        warnings: [],
      });
      return;
    }
    if (method === "codexProfile/listCandidates") {
      await ok({
        accounts: [],
        apiKeys: [],
      });
      return;
    }
    if (method === "codexProfile/applyModels") {
      state.applyModelCalls.push(structuredClone(params));
      if (state.applyModelDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.applyModelDelayMs));
      }
      if (state.applyModelError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.applyModelError },
          }),
        });
        return;
      }
      state.managedCatalogActive = true;
      await ok({
        codexHome: "/tmp/.codex",
        mode: "gateway",
        selectedAccountId: null,
        selectedApiKeyId: null,
        gatewayBaseUrl: "http://localhost:48760/v1",
        supportsWebsockets: false,
        profileWritable: true,
        managedCatalogActive: true,
        warnings: [],
        runtimeReload: {
          requested: false,
          matchedProcessCount: 0,
          signaledProcessCount: 0,
          warnings: [],
          message: "reload not requested",
        },
      });
      return;
    }
    if (method === "apikey/managedModelPriceSyncV2") {
      state.priceSyncCalls.push(structuredClone(params));
      if (state.priceSyncDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.priceSyncDelayMs));
      }
      if (state.priceSyncError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.priceSyncError },
          }),
        });
        return;
      }
      const source = (name: string, url: string) => {
        const failed = state.priceSyncFailedSources.includes(name);
        return {
          name,
          url,
          status: failed ? "error" : "ok",
          providers: failed ? 0 : 4,
          modelsSeen: failed ? 0 : 30,
          pricedModels: failed ? 0 : 20,
          skippedNonUsd: 0,
          skippedMissingTextPrice: 1,
          skippedSubscription: 0,
          skippedTiers: 0,
          ...(failed ? { error: `${name} unavailable` } : {}),
        };
      };
      const selectedSlugs = Array.isArray(params.modelSlugs)
        ? params.modelSlugs.map((slug) => String(slug))
        : [];
      const hasSelection = selectedSlugs.length > 0;
      await ok({
        sources: [
          source("basellm", "https://basellm.github.io/llm-metadata/api/all.json"),
          source("models.dev", "https://models.dev/api.json"),
        ],
        catalogPrices: 40,
        scannedModels: hasSelection ? selectedSlugs.length : state.models.length,
        updated: hasSelection ? selectedSlugs.length : 2,
        unchanged: hasSelection ? 0 : 3,
        preservedCustom: hasSelection ? 0 : 1,
        unmatched: hasSelection ? 0 : 4,
        ambiguous: hasSelection ? 0 : 5,
        updatedSlugs: hasSelection ? selectedSlugs : ["gpt-6-sol", "gpt-6-luna"],
      });
      return;
    }
    if (method === "aggregateApi/list") {
      await ok({
        items: [
          {
            id: "agg-1",
            supplierName: "Aggregate Test",
            providerType: "openai_compat",
            baseUrl: "https://aggregate.invalid/v1",
            status: "enabled",
          },
          {
            id: LONG_AGGREGATE_ID,
            supplierName: LONG_AGGREGATE_NAME,
            providerType: "openai_compat",
            baseUrl: "https://long-aggregate.invalid/v1",
            status: "enabled",
          },
        ],
      });
      return;
    }
    if (method === "apikey/managedModelListV2") {
      state.listCalls += 1;
      if (state.listDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.listDelayMs));
      }
      if (state.listError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.listError },
          }),
        });
        return;
      }
      await ok(catalogResult(state.models, state.modelOrder));
      return;
    }
    if (method === "apikey/managedModelReorderV2") {
      state.orderCalls.push(structuredClone(params));
      if (state.orderDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.orderDelayMs));
      }
      const slugs = Array.isArray(params.slugs)
        ? params.slugs.map(String)
        : [];
      const expectedSlugs = Array.isArray(params.expectedSlugs)
        ? params.expectedSlugs.map(String)
        : [];
      const currentSlugs = catalogResult(state.models, state.modelOrder).items.map(
        (model) => String(model.slug),
      );
      const error =
        state.orderError ||
        (state.sessionRole !== "system_admin" ? "permission_denied" : null) ||
        (JSON.stringify(expectedSlugs) !== JSON.stringify(currentSlugs)
          ? "model_order_conflict"
          : null) ||
        (slugs.length !== currentSlugs.length ||
        new Set(slugs).size !== currentSlugs.length ||
        slugs.some((slug) => !currentSlugs.includes(slug))
          ? "invalid_model_order"
          : null);
      if (error) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: error },
          }),
        });
        return;
      }
      state.modelOrder = slugs;
      await ok(catalogResult(state.models, state.modelOrder).items);
      return;
    }
    if (method === "apikey/managedModelGetV2") {
      const model = state.models.find((item) => item.slug === params.slug);
      await ok(model ?? null);
      return;
    }
    if (method === "apikey/managedModelUpsertV2") {
      state.upserts.push(structuredClone(params));
      if (state.upsertError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.upsertError },
          }),
        });
        return;
      }
      const inputModel = structuredClone((params.model ?? {}) as JsonObject);
      const slug = String(inputModel.slug ?? "");
      const previousSlug = String(params.previousSlug ?? "");
      const existing = state.models.find(
        (item) => item.slug === previousSlug || item.slug === slug,
      );
      const saved = {
        ...inputModel,
        id: existing?.id ?? `custom:${slug}`,
        createdAt: existing?.createdAt ?? 1_770_000_100,
        updatedAt: 1_770_000_100,
      };
      state.models = state.models.filter(
        (item) => item.slug !== previousSlug && item.slug !== slug,
      );
      state.models.push(saved);
      await ok(saved);
      return;
    }
    if (method === "apikey/managedModelUpdateStateV2") {
      state.stateUpdates.push(structuredClone(params));
      if (state.stateUpdateError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.stateUpdateError },
          }),
        });
        return;
      }
      const slug = String(params.slug ?? "");
      const model = state.models.find((item) => item.slug === slug);
      if (!model) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: "model_not_found" },
          }),
        });
        return;
      }
      model.enabled = params.enabled === true;
      model.visibility = params.visibility === "hide" ? "hide" : "list";
      model.userEdited = true;
      model.updatedAt = 1_770_000_150;
      await ok(structuredClone(model));
      return;
    }
    if (method === "apikey/managedModelBatchUpdateStateV2") {
      state.batchStateUpdates.push(structuredClone(params));
      if (state.batchStateUpdateDelayMs > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, state.batchStateUpdateDelayMs),
        );
      }
      if (state.batchStateUpdateError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: state.batchStateUpdateError },
          }),
        });
        return;
      }
      const slugs = Array.isArray(params.slugs)
        ? params.slugs.map((slug) => String(slug))
        : [];
      const models = slugs.map((slug) =>
        state.models.find((item) => item.slug === slug),
      );
      if (models.some((model) => !model)) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: "model_not_found" },
          }),
        });
        return;
      }
      for (const model of models) {
        if (!model) continue;
        model.enabled = params.enabled === true;
        model.visibility = params.visibility === "hide" ? "hide" : "list";
        model.userEdited = true;
        model.updatedAt = 1_770_000_175;
      }
      await ok(structuredClone(models));
      return;
    }
    if (method === "apikey/managedModelDeleteV2") {
      const slug = String(params.slug ?? "");
      state.deletes.push(slug);
      if (state.deleteDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.deleteDelayMs));
      }
      const deleteError = state.deleteErrors[slug];
      if (deleteError) {
        await route.fulfill({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: deleteError },
          }),
        });
        return;
      }
      const model = state.models.find((item) => item.slug === slug);
      if (model?.origin === "builtin") {
        model.enabled = false;
        model.visibility = "hide";
        model.userEdited = true;
        model.updatedAt = 1_770_000_200;
      } else {
        state.models = state.models.filter((item) => item.slug !== slug);
      }
      if (state.listErrorAfterDelete) {
        state.listError = state.listErrorAfterDelete;
      }
      if (state.listDelayAfterDeleteMs > 0) {
        state.listDelayMs = state.listDelayAfterDeleteMs;
      }
      await ok(null);
      return;
    }
    if (
      method === "apikey/managedModelImportPreviewV2" ||
      method === "apikey/managedModelImportCommitV2"
    ) {
      state.importCalls.push({ method, params: structuredClone(params) });
      const isCommit = method.endsWith("CommitV2");
      if (isCommit && !state.models.some((item) => item.slug === "imported-local")) {
        state.models.push(importedModel());
      }
      await ok({
        added: ["imported-local"],
        updated: [],
        conflicts: [],
        skipped: [],
        errors: [],
        ignoredFields: ["base_instructions", "unknown_field"],
        committed: isCommit ? 1 : 0,
      });
      return;
    }

    await route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: `Unhandled RPC method in test: ${method}` },
      }),
    });
  });

  return state;
}

function rectanglesOverlap(first: Rect, second: Rect): boolean {
  return (
    first.x < second.x + second.width &&
    first.x + first.width > second.x &&
    first.y < second.y + second.height &&
    first.y + first.height > second.y
  );
}

test("模型与路由页面说明当前 Codex 是否使用本地目录", async ({ page }) => {
  await installMockRuntime(page);
  await page.goto("/models/");

  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();
  await expect(page.getByText("Codex 配置的模型来源", { exact: true })).toBeVisible();
  const catalogFact = page.getByText("模型来源", { exact: true }).locator("..");
  await expect(
    catalogFact.getByText("无法确认", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Codex 配置尚未指向本地模型目录；点击应用模型写入目录后，请关闭并重新打开 Codex。", {
      exact: true,
    }),
  ).toBeVisible();
});

test("模型页头操作在桌面和窄窗口中保持可见且不重叠", async ({ page }, testInfo) => {
  await installMockRuntime(page);
  const actionNames = [
    "同步价格",
    "应用模型",
    "导入到本地网关目录",
    "新增网关自定义模型",
  ];

  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "narrow", width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/models/");
    const heading = page.getByRole("main").getByRole("heading", { name: "模型与路由" });
    await expect(heading).toBeVisible();
    const header = heading.locator("xpath=ancestor::section[1]");
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();

    const actionBoxes: Array<{ name: string; box: Rect }> = [];
    for (const name of actionNames) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(headerBox!.x - 1);
      expect(box!.y).toBeGreaterThanOrEqual(headerBox!.y - 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height + 1);
      actionBoxes.push({ name, box: box! });
    }

    for (let left = 0; left < actionBoxes.length; left += 1) {
      for (let right = left + 1; right < actionBoxes.length; right += 1) {
        const a = actionBoxes[left];
        const b = actionBoxes[right];
        const overlaps =
          a.box.x < b.box.x + b.box.width &&
          a.box.x + a.box.width > b.box.x &&
          a.box.y < b.box.y + b.box.height &&
          a.box.y + a.box.height > b.box.y;
        expect(overlaps, `${a.name} overlaps ${b.name} at ${viewport.name}`).toBe(false);
      }
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`models-header-${viewport.name}.png`),
      animations: "disabled",
    });
  }
});

test("应用模型只写入勾选项，支持图片模型且不会重载 Codex 后台", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  const state = await installMockRuntime(page);
  const imageModel = state.models.find((model) => model.slug === "gpt-image-2");
  expect(imageModel).toBeDefined();
  imageModel!.enabled = false;
  imageModel!.supportedInApi = false;

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();
  await expect(page.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();

  const callsBeforeReload = state.listCalls;
  state.applyModelDelayMs = 200;
  const applyModelsButton = page.getByRole("button", { name: "应用模型" });
  await expect(applyModelsButton).toBeEnabled();

  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByLabel("选择模型 gpt-image-2", { exact: true }).click();
  const applySelectedModelsButton = page.getByRole("button", {
    name: "应用模型 (2)",
  });
  await expect(applySelectedModelsButton).toBeEnabled();
  await applySelectedModelsButton.click();
  await expect(page.getByRole("button", { name: "正在应用..." })).toBeDisabled();
  await expect(
    page.getByLabel("选择模型 gpt-image-2", { exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("已将 2 个所选模型写入 Codex 配置；关闭并重新打开 Codex 后会显示最新模型", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("CodexManager 本地目录", { exact: true }),
  ).toBeVisible();
  const refreshToast = page.locator("[data-sonner-toast]", {
    hasText: "已将 2 个所选模型写入 Codex 配置；关闭并重新打开 Codex 后会显示最新模型",
  });
  await expect(refreshToast).toHaveCSS("pointer-events", "none");
  await expect(refreshToast.locator("[data-close-button]")).toHaveCSS(
    "pointer-events",
    "auto",
  );
  expect(state.applyModelCalls).toEqual([
    {
      addr: "localhost:48760",
      codexHome: "/tmp/.codex",
      modelSlugs: ["gpt-5.6-sol", "gpt-image-2"],
      reloadAfterSwitch: false,
    },
  ]);
  expect(state.listCalls).toBeGreaterThan(callsBeforeReload);

  state.applyModelDelayMs = 0;
  state.applyModelError = "apply models failed";
  await page.getByRole("button", { name: "应用模型 (2)" }).click();
  await expect(
    page.getByText(/应用模型失败.*apply models failed/),
  ).toBeVisible();
  await expect(page.getByLabel("选择模型 gpt-5.6-sol")).toBeChecked();
  await expect(
    page.getByLabel("选择模型 gpt-image-2", { exact: true }),
  ).toBeChecked();
  expect(pageErrors).toEqual([]);

  state.applyModelError = null;
  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByLabel("选择模型 gpt-image-2", { exact: true }).click();
  await expect(page.getByRole("button", { name: "应用模型" })).toBeEnabled();
  await page.getByRole("button", { name: "应用模型" }).click();
  await expect.poll(() => state.applyModelCalls.length).toBe(3);
  expect(state.applyModelCalls[2]).toEqual({
    addr: "localhost:48760",
    codexHome: "/tmp/.codex",
    modelSlugs: catalogResult(state.models, state.modelOrder).items.map((model) => model.slug),
    reloadAfterSwitch: false,
  });
});

test("模型应用成功后目录重读失败不会误报应用失败", async ({ page }) => {
  const state = await installMockRuntime(page);
  await page.goto("/models/");
  await expect(page.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();

  state.listError = "reload after applied models failed";
  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByRole("button", { name: "应用模型 (1)" }).click();
  const successText =
    "已将 1 个所选模型写入 Codex 配置；关闭并重新打开 Codex 后会显示最新模型";
  await expect(
    page.locator('[data-sonner-toast][data-type="success"]', {
      hasText: successText,
    }),
  ).toBeVisible();
  const warningText = "模型已应用，但重新读取状态失败: reload after applied models failed";
  await expect(
    page.locator('[data-sonner-toast][data-type="warning"]', {
      hasText: warningText,
    }),
  ).toBeVisible();
  await expect(page.getByText(/应用模型失败/)).toHaveCount(0);
});

test("同步价格会刷新目录、汇总结果并区分部分来源失败", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  const state = await installMockRuntime(page);

  await page.goto("/models/");
  await expect(page.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();

  const callsBeforeSync = state.listCalls;
  state.priceSyncDelayMs = 200;
  await page.getByRole("button", { name: "同步价格" }).click();
  await expect(
    page.getByRole("button", { name: "正在同步价格..." }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "应用模型" })).toBeDisabled();
  await expect(
    page.getByText(
      "价格同步完成：更新 2，未变化 3，保留自定义 1，未匹配 4，歧义 5",
      { exact: true },
    ),
  ).toBeVisible();
  expect(state.priceSyncCalls).toEqual([
    { modelSlugs: [] },
  ]);
  expect(state.listCalls).toBeGreaterThan(callsBeforeSync);

  state.priceSyncDelayMs = 0;
  state.priceSyncFailedSources = ["basellm"];
  await page.getByRole("button", { name: "同步价格" }).click();
  const warningText =
    "价格同步部分完成（失败来源：basellm）：更新 2，未变化 3，保留自定义 1，未匹配 4，歧义 5";
  await expect(
    page.locator('[data-sonner-toast][data-type="warning"]', {
      hasText: warningText,
    }),
  ).toBeVisible();

  state.priceSyncError = "all price sources failed";
  await page.getByRole("button", { name: "同步价格" }).click();
  await expect(
    page.getByText(/同步价格失败.*all price sources failed/),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("同步价格会将已勾选模型传给后端", async ({ page }) => {
  const state = await installMockRuntime(page);

  await page.goto("/models/");
  await expect(page.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();

  await page.getByLabel("选择模型 gpt-6-sol").click();
  await expect(
    page.getByRole("button", { name: "同步价格 (1)" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "同步价格 (1)" }).click();

  await expect(
    page.getByText(
      "价格同步完成：更新 1，未变化 0，保留自定义 0，未匹配 0，歧义 0",
      { exact: true },
    ),
  ).toBeVisible();
  expect(state.priceSyncCalls).toEqual([
    { modelSlugs: ["gpt-6-sol"] },
  ]);
});

test("价格已提交后目录重读失败不会误报同步失败", async ({ page }) => {
  const state = await installMockRuntime(page);
  await page.goto("/models/");
  await expect(page.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();

  state.listError = "reload after committed price sync failed";
  await page.getByRole("button", { name: "同步价格" }).click();
  await expect(
    page.getByText(
      "价格同步完成：更新 2，未变化 3，保留自定义 1，未匹配 4，歧义 5",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      /价格已同步，但重新读取模型失败.*reload after committed price sync failed/,
    ),
  ).toBeVisible();
  await expect(page.getByText(/同步价格失败/)).toHaveCount(0);
});

test("模型状态下拉支持四态切换并直接恢复隐藏模型", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  const state = await installMockRuntime(page);
  const slug = "gpt-6-sol";

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  const row = page.locator("tr", {
    has: page.getByText(slug, { exact: true }),
  });
  const stateButton = () =>
    row.getByRole("button", {
      name: `模型状态操作 ${slug}`,
      exact: true,
    });
  const chooseState = async (label: string) => {
    await stateButton().click();
    await page
      .getByRole("menuitemradio", { name: label, exact: true })
      .click();
  };
  const expectLastStateUpdate = async (
    count: number,
    enabled: boolean,
    visibility: "list" | "hide",
  ) => {
    await expect.poll(() => state.stateUpdates.length).toBe(count);
    expect(state.stateUpdates[count - 1]).toEqual({
      slug,
      enabled,
      visibility,
    });
  };

  await expect(stateButton()).toContainText("已启用");
  await chooseState("显示但禁用");
  await expectLastStateUpdate(1, false, "list");
  await expect(stateButton()).toContainText("已禁用");

  await chooseState("显示并启用");
  await expectLastStateUpdate(2, true, "list");
  await expect(stateButton()).toContainText("已启用");

  await chooseState("隐藏但启用");
  await expectLastStateUpdate(3, true, "hide");
  await expect(row).toHaveCount(0);

  const filter = page.getByRole("main").getByRole("combobox");
  await filter.click();
  await page.getByRole("option", { name: "已隐藏" }).click();
  await expect(row).toBeVisible();
  await expect(stateButton()).toContainText("隐藏且启用");

  await chooseState("隐藏并禁用");
  await expectLastStateUpdate(4, false, "hide");
  await expect(stateButton()).toContainText("隐藏且禁用");

  await chooseState("恢复显示但保持禁用");
  await expectLastStateUpdate(5, false, "list");
  await expect(row).toHaveCount(0);

  await filter.click();
  await page.getByRole("option", { name: "全部模型" }).click();
  await expect(row).toBeVisible();
  await expect(stateButton()).toContainText("已禁用");

  await chooseState("隐藏并禁用");
  await expectLastStateUpdate(6, false, "hide");
  await expect(row).toHaveCount(0);

  await filter.click();
  await page.getByRole("option", { name: "已隐藏" }).click();
  await expect(row).toBeVisible();
  await chooseState("恢复并启用");
  await expectLastStateUpdate(7, true, "list");
  await expect(row).toHaveCount(0);

  await filter.click();
  await page.getByRole("option", { name: "全部模型" }).click();
  await expect(row).toBeVisible();
  await expect(stateButton()).toContainText("已启用");
  expect(state.upserts).toHaveLength(0);
  expect(pageErrors).toEqual([]);
});

test("模型状态更新失败时保留原状态", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  const state = await installMockRuntime(page);
  state.stateUpdateError = "state update failed";
  const slug = "gpt-6-sol";

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  const row = page.locator("tr", {
    has: page.getByText(slug, { exact: true }),
  });
  const stateButton = row.getByRole("button", {
    name: `模型状态操作 ${slug}`,
    exact: true,
  });
  await expect(stateButton).toContainText("已启用");
  await stateButton.click();
  await page
    .getByRole("menuitemradio", { name: "显示但禁用", exact: true })
    .click();

  await expect.poll(() => state.stateUpdates.length).toBe(1);
  await expect(
    page.getByText(/更新模型状态失败.*state update failed/),
  ).toBeVisible();
  await expect(row).toBeVisible();
  await expect(stateButton).toContainText("已启用");
  expect(state.models.find((model) => model.slug === slug)).toMatchObject({
    enabled: true,
    visibility: "list",
  });
  expect(pageErrors).toEqual([]);
});

test("批量状态下拉一次更新多个模型并保持原子失败", async ({
  page,
}) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  const state = await installMockRuntime(page);
  const slugs = ["gpt-6-sol", "gpt-6-luna"];
  const row = (slug: string) =>
    page.locator("tr", {
      has: page.getByText(slug, { exact: true }),
    });
  const checkbox = (slug: string) =>
    page.getByRole("checkbox", {
      name: `选择模型 ${slug}`,
      exact: true,
    });
  const batchStateButton = (count: number) =>
    page.getByRole("button", {
      name: `批量修改模型状态 (${count})`,
      exact: true,
    });
  const chooseBatchState = async (label: string, count: number) => {
    await batchStateButton(count).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();
  await expect(batchStateButton(0)).toBeDisabled();

  for (const slug of slugs) await checkbox(slug).click();
  await chooseBatchState("隐藏并禁用", 2);
  await expect.poll(() => state.batchStateUpdates.length).toBe(1);
  expect(state.batchStateUpdates[0]).toEqual({
    slugs,
    enabled: false,
    visibility: "hide",
  });
  for (const slug of slugs) await expect(row(slug)).toHaveCount(0);
  await expect(
    page.getByText("已更新 2 个模型的状态", { exact: true }),
  ).toBeVisible();
  await expect(batchStateButton(0)).toBeDisabled();

  const filter = page.getByRole("combobox", { name: "筛选模型" });
  await filter.click();
  await page.getByRole("option", { name: "已隐藏" }).click();
  for (const slug of slugs) {
    await expect(row(slug)).toBeVisible();
    await checkbox(slug).click();
  }
  await chooseBatchState("显示并启用", 2);
  await expect.poll(() => state.batchStateUpdates.length).toBe(2);
  expect(state.batchStateUpdates[1]).toEqual({
    slugs,
    enabled: true,
    visibility: "list",
  });
  for (const slug of slugs) await expect(row(slug)).toHaveCount(0);

  await filter.click();
  await page.getByRole("option", { name: "全部模型" }).click();
  for (const slug of slugs) {
    await expect(row(slug)).toBeVisible();
    await expect(
      row(slug).getByRole("button", {
        name: `模型状态操作 ${slug}`,
        exact: true,
      }),
    ).toContainText("已启用");
    await checkbox(slug).click();
  }

  state.batchStateUpdateError = "atomic batch update failed";
  state.batchStateUpdateDelayMs = 1_000;
  await chooseBatchState("隐藏但启用", 2);
  await expect.poll(() => state.batchStateUpdates.length).toBe(3);
  await expect(batchStateButton(2)).toBeDisabled();
  await expect(page.getByRole("button", { name: "应用模型" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "批量分配路由 (2)" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "批量删除模型 (2)" }),
  ).toBeDisabled();
  for (const slug of slugs) await expect(checkbox(slug)).toBeDisabled();
  await expect(
    page.getByText(
      /批量更新模型状态失败.*atomic batch update failed/,
    ),
  ).toBeVisible();
  for (const slug of slugs) {
    await expect(row(slug)).toBeVisible();
    await expect(checkbox(slug)).toBeChecked();
    expect(state.models.find((model) => model.slug === slug)).toMatchObject({
      enabled: true,
      visibility: "list",
    });
  }
  await expect(batchStateButton(2)).toBeEnabled();
  for (const slug of slugs) await expect(checkbox(slug)).toBeEnabled();
  expect(state.upserts).toHaveLength(0);
  expect(state.stateUpdates).toHaveLength(0);
  expect(pageErrors).toEqual([]);
});

test("批量删除会隐藏内置模型并删除自定义模型", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models.push(importedModel());

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  const emptyBatchDelete = page.getByRole("button", {
    name: "批量删除模型 (0)",
  });
  await expect(emptyBatchDelete).toBeVisible();
  await expect(emptyBatchDelete).toBeDisabled();

  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByLabel("选择模型 imported-local").click();
  await page.getByRole("button", { name: "批量删除模型 (2)" }).click();

  const confirmDialog = page.getByRole("dialog", {
    name: "从本地网关目录批量删除模型",
  });
  await expect(confirmDialog).toContainText(
    "确定要从本地网关目录永久删除这 2 个模型吗？",
  );
  await confirmDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(confirmDialog).toHaveCount(0);

  expect(state.deletes).toEqual(["gpt-5.6-sol", "imported-local"]);
  await expect(page.locator("tr", { hasText: "gpt-5.6-sol" })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: "imported-local" })).toHaveCount(0);
  await expect(
    page.getByText("已删除 2 个模型", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(emptyBatchDelete).toBeVisible();
  await expect(emptyBatchDelete).toBeDisabled();

  await page.getByRole("main").getByRole("combobox").click();
  await page.getByRole("option", { name: "已隐藏" }).click();
  const hiddenBuiltinRow = page.locator("tr", { hasText: "gpt-5.6-sol" });
  await expect(hiddenBuiltinRow).toBeVisible();
  await expect(hiddenBuiltinRow).toContainText("隐藏且禁用");
  await expect(hiddenBuiltinRow).toContainText("隐藏");
});

test("删除提交成功后刷新失败仍关闭确认框并保留成功结果", async ({
  page,
}) => {
  const state = await installMockRuntime(page);
  state.deleteDelayMs = 500;
  state.listErrorAfterDelete = "post-delete catalog reload failed";
  state.listDelayAfterDeleteMs = 1_500;

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "从本地网关目录删除模型 gpt-6-sol", exact: true })
    .click();

  const confirmDialog = page.getByRole("dialog", {
    name: "从本地网关目录删除模型",
  });
  await confirmDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect.poll(() => state.deletes).toEqual(["gpt-6-sol"]);

  await page.keyboard.press("Escape");
  await page.mouse.click(2, 2);
  await expect(confirmDialog).toBeVisible();
  await expect(
    confirmDialog.getByRole("button", { name: "处理中...", exact: true }),
  ).toBeDisabled();

  await expect(confirmDialog).toHaveCount(0, { timeout: 1_000 });
  await expect(
    page.getByRole("button", { name: "新增网关自定义模型" }),
  ).toBeDisabled();
  await expect(
    page.locator("tr", {
      has: page.getByText("gpt-6-sol", { exact: true }),
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText("已删除模型 gpt-6-sol", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/读取模型失败.*post-delete catalog reload failed/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "新增网关自定义模型" }),
  ).toBeEnabled();
  expect(state.models.find((model) => model.slug === "gpt-6-sol")).toMatchObject({
    enabled: false,
    visibility: "hide",
    userEdited: true,
  });
});

test("批量删除部分失败时只保留失败模型并允许重试", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models.push(importedModel());
  state.deleteErrors["imported-local"] = "custom delete failed";

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();
  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByLabel("选择模型 imported-local").click();
  await page.getByRole("button", { name: "批量删除模型 (2)" }).click();
  await page
    .getByRole("dialog", { name: "从本地网关目录批量删除模型" })
    .getByRole("button", { name: "删除", exact: true })
    .click();

  const retryDialog = page.getByRole("dialog", {
    name: "从本地网关目录删除模型",
  });
  await expect(retryDialog).toBeVisible();
  await expect(
    page.getByText("批量删除完成：成功1个，失败1个", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator("tr", { hasText: "gpt-5.6-sol" })).toHaveCount(0);
  await expect(page.locator("tr", { hasText: "imported-local" })).toBeVisible();
  await expect(page.getByLabel("选择模型 imported-local")).toBeChecked();

  delete state.deleteErrors["imported-local"];
  await retryDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(retryDialog).toHaveCount(0);
  await expect(page.locator("tr", { hasText: "imported-local" })).toHaveCount(0);
  expect(state.deletes).toEqual([
    "gpt-5.6-sol",
    "imported-local",
    "imported-local",
  ]);
});

test("编辑器不依赖后续动画帧即可载入目标模型", async ({ page }) => {
  await installMockRuntime(page);
  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  await page.evaluate(() => {
    const testWindow = window as typeof window & {
      __nativeRequestAnimationFrame?: typeof window.requestAnimationFrame;
    };
    testWindow.__nativeRequestAnimationFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 1;
  });
  await page
    .getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true })
    .click();
  await expect(page.getByLabel("模型标识（Slug）")).toHaveValue("gpt-6-sol");
  await expect(page.getByLabel("显示名称")).toHaveValue("GPT-6-Sol");
  await expect(page.getByLabel("描述")).toHaveValue(
    "Latest frontier agentic coding model.",
  );
  await expect(page.getByLabel("提供方")).toHaveValue("openai");
  await expect(page.getByLabel("模型系列")).toHaveValue("gpt-6");
  await expect(page.getByLabel("模型分类")).toHaveValue("reasoning");
  await expect(page.getByLabel("标签")).toHaveValue("coding");
  await expect(page.getByLabel("标签")).toHaveAttribute(
    "placeholder",
    "例如：编程, 推理",
  );
  await expect(page.getByLabel("模型等级（高级）")).toHaveValue("2");
  await expect(page.getByLabel("上下文窗口（tokens）", { exact: true })).toHaveValue(
    "272000",
  );
  await expect(page.getByLabel("最大上下文窗口（tokens）", { exact: true })).toHaveValue(
    "872000",
  );
  await expect(page.getByRole("combobox", { name: "默认推理强度" })).toContainText("medium");
  await expect(page.getByRole("combobox", { name: "可见性" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Fast 策略" })).toContainText(
    "透传（保留 service_tier）",
  );
});

test("上下文窗口明确使用 tokens 并原样保存数值", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  model.contextWindow = 272;
  model.maxContextWindow = 272;

  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const context = dialog.getByLabel("上下文窗口（tokens）", { exact: true });
  const maximum = dialog.getByLabel("最大上下文窗口（tokens）", { exact: true });
  await expect(context).toHaveValue("272");
  await expect(maximum).toHaveValue("272");
  await expect(context).toHaveAttribute("placeholder", "272000");
  await expect(maximum).toHaveAttribute("placeholder", "272000");
  const unitHint = "单位为 tokens，例如 272k 请填写 272000；不会自动换算。";
  await expect(dialog.getByText(unitHint, { exact: true })).toBeVisible();
  await expect(context).toHaveAccessibleDescription(unitHint);
  await expect(maximum).toHaveAccessibleDescription(unitHint);
  expect(state.upserts).toHaveLength(0);
  await context.fill("272000");
  await maximum.fill("872000");
  await page.screenshot({ path: test.info().outputPath("model-context-token-units.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(1);
  expect(state.upserts[0].model).toMatchObject({ contextWindow: 272000, maxContextWindow: 872000 });

  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  await context.fill("272");
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(2);
  expect(state.upserts[1].model).toMatchObject({ contextWindow: 272, maxContextWindow: 872000 });
});

test("GPT-6.3 Astra 可在 ultra 后添加持续档位、设为默认并取消", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const levels = ["low", "medium", "high", "xhigh", "max", "ultra"];
  model.slug = "gpt-6.3-astra";
  model.displayName = "GPT-6.3 Astra";
  model.capabilities = { reasoning_efforts: levels };
  model.defaultReasoningEffort = "low";

  await page.goto("/models/");
  const edit = page.getByRole("button", { name: "编辑模型 gpt-6.3-astra", exact: true });
  await edit.click();
  const dialog = page.getByRole("dialog");
  const persistent = dialog.getByRole("checkbox", { name: "持续（persistent）" });
  const defaultEffort = dialog.getByRole("combobox", { name: "默认推理强度" });
  await expect(persistent).not.toBeChecked();
  await persistent.check();
  await defaultEffort.click();
  await page.getByRole("option", { name: "持续（persistent）" }).click();
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[0].model).toMatchObject({
    capabilities: { reasoning_efforts: [...levels, "persistent"] },
    defaultReasoningEffort: "persistent",
  });

  await edit.click();
  await expect(persistent).toBeChecked();
  await expect(defaultEffort).toContainText("持续（persistent）");
  await persistent.uncheck();
  await expect(defaultEffort).toContainText("不指定");
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[1].model).toMatchObject({
    capabilities: { reasoning_efforts: levels },
    defaultReasoningEffort: null,
  });
});

test("模型推理档位与默认档位同步保存且保留其他能力", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  model.capabilities = {
    ...(model.capabilities as JsonObject),
    reasoning_efforts: ["low", "medium", "experimental"],
    reasoningEfforts: ["ultra"],
    customCapability: "preserved",
  };
  model.defaultReasoningEffort = "ultra";

  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const defaultEffort = dialog.getByRole("combobox", { name: "默认推理强度" });
  await expect(dialog.getByRole("checkbox", { name: "experimental" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "ultra" })).not.toBeChecked();
  await expect(defaultEffort).toContainText("ultra (未在支持档位中)");
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog.getByText("默认推理强度必须属于支持的档位")).toBeVisible();
  expect(state.upserts).toHaveLength(0);

  await dialog.getByLabel("关键能力 JSON").fill(JSON.stringify({
    reasoning_efforts: ["low", "high", "experimental"],
    reasoningEfforts: ["ultra"],
    customCapability: "preserved",
  }));
  await expect(dialog.getByRole("checkbox", { name: "high", exact: true })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "medium" })).not.toBeChecked();
  await expect(defaultEffort).toContainText("不指定");

  await defaultEffort.click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await dialog.locator('label[for="model-reasoning-0"]').click();
  await expect(dialog.getByRole("checkbox", { name: "low", exact: true })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "experimental" }).uncheck();
  await expect(defaultEffort).toContainText("high");
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog).toHaveCount(0);

  expect(state.upserts).toHaveLength(1);
  const firstSave = state.upserts[0].model as JsonObject;
  expect(firstSave.defaultReasoningEffort).toBe("high");
  expect(firstSave.capabilities).toMatchObject({
    reasoning_efforts: ["high"],
    customCapability: "preserved",
  });
  expect((firstSave.capabilities as JsonObject).reasoningEfforts).toBeUndefined();

  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const reopened = page.getByRole("dialog");
  await reopened.getByRole("checkbox", { name: "high", exact: true }).uncheck();
  await expect(reopened.getByRole("combobox", { name: "默认推理强度" })).toContainText("不指定");
  await reopened.getByRole("button", { name: "保存模型" }).click();
  await expect(reopened).toHaveCount(0);

  expect(state.upserts).toHaveLength(2);
  const secondSave = state.upserts[1].model as JsonObject;
  expect(secondSave.defaultReasoningEffort).toBeNull();
  expect((secondSave.capabilities as JsonObject).reasoning_efforts).toEqual([]);
  expect((secondSave.capabilities as JsonObject).customCapability).toBe("preserved");
});

test("识别的模型能力显示有效值且普通保存不冻结继承配置", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const rawCapabilities = { supports_text_generation: true, output_modalities: ["text"] };
  model.capabilities = rawCapabilities;
  model.contextWindow = null;
  model.maxContextWindow = null;
  model.defaultReasoningEffort = null;
  model.resolvedCapabilities = {
    source: "official_cache", matchedSlug: "gpt-6-sol",
    contextWindow: 272000, maxContextWindow: 872000,
    defaultReasoningEffort: "low", reasoningEfforts: ["low", "medium", "high"],
    inputModalities: ["text", "image"],
    reasoningSource: "official_cache", contextSource: "official_cache", inputSource: "official_cache",
  };

  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("上下文窗口（tokens）", { exact: true })).toHaveValue("272000");
  await expect(dialog.getByLabel("最大上下文窗口（tokens）", { exact: true })).toHaveValue("872000");
  for (const effort of ["low", "medium", "high"]) {
    await expect(dialog.getByRole("checkbox", { name: effort, exact: true })).toBeChecked();
  }
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("自动（low）");
  await expect(dialog.getByTestId("model-resolved-capabilities")).toContainText("官方缓存 (gpt-6-sol)");
  await expect(dialog.getByTestId("model-resolved-capabilities")).toContainText("text, image");
  await dialog.getByLabel("显示名称", { exact: true }).fill("只改显示名称");
  await page.screenshot({ path: test.info().outputPath("resolved-model-capabilities.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(1);
  expect(state.upserts[0].model).toMatchObject({
    contextWindow: null, maxContextWindow: null, defaultReasoningEffort: null,
    capabilities: rawCapabilities, displayName: "只改显示名称",
  });
  expect((state.upserts[0].model as JsonObject).resolvedCapabilities).toBeUndefined();
});

test("缓存只提供文本时可开启图像输入，不改变输出或冻结其余继承值", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const original = { supports_text_generation: true, output_modalities: ["text"] };
  model.capabilities = original;
  model.defaultReasoningEffort = null;
  model.resolvedCapabilities = {
    source: "official_cache", matchedSlug: "gpt-6-sol",
    contextWindow: 272000, maxContextWindow: 872000,
    defaultReasoningEffort: null, reasoningEfforts: ["low", "high"], inputModalities: ["text"],
    reasoningSource: "official_cache", contextSource: "official_cache", inputSource: "official_cache",
  };
  await page.goto("/models/");
  const edit = page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true });
  await expect(page.getByRole("row").filter({ has: edit }).getByText("仅文本", { exact: true })).toBeVisible();
  await edit.click();
  const dialog = page.getByRole("dialog");
  const panel = dialog.getByTestId("model-resolved-capabilities");
  const enable = panel.getByRole("button", { name: "启用", exact: true });
  await expect(panel.getByRole("button", { name: "自动识别" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText("输入来源：官方缓存");
  await expect(panel).toContainText("当前配置会让 Codex 拒绝图片。");
  await enable.click();
  await expect(enable).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText("输入类型：text, image");
  await expect(panel).not.toContainText("拒绝图片");
  await panel.screenshot({ path: test.info().outputPath("v2-image-input.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(1);
  const saved = state.upserts[0].model as JsonObject;
  expect(saved.capabilities).toEqual({ ...original, input_modalities: ["text", "image"] });
  expect(saved.resolvedCapabilities).toBeUndefined();
  await edit.click();
  await expect(enable).toHaveAttribute("aria-pressed", "true");
});

test("图像开关与 JSON 双向同步，保留音频，恢复自动时移除所有输入别名", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const base = { reasoning_efforts: ["high"], output_modalities: ["text"], custom: 1 };
  model.defaultReasoningEffort = "high";
  model.capabilities = { ...base, input_modalities: ["text"], inputModalities: ["image"] };
  model.resolvedCapabilities = {
    source: "stored", matchedSlug: null, contextWindow: null, maxContextWindow: null,
    defaultReasoningEffort: "high", reasoningEfforts: ["high"], inputModalities: ["text"],
    reasoningSource: "stored", contextSource: "codex_default", inputSource: "stored",
  };
  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const panel = dialog.getByTestId("model-resolved-capabilities");
  const raw = dialog.getByLabel("关键能力 JSON", { exact: true });
  const enable = panel.getByRole("button", { name: "启用", exact: true });
  const disable = panel.getByRole("button", { name: "禁用", exact: true });
  await expect(disable).toHaveAttribute("aria-pressed", "true");
  await enable.click();
  expect(JSON.parse(await raw.inputValue())).toEqual({ ...base, input_modalities: ["text", "image"] });
  await raw.fill("{");
  await expect(enable).toBeDisabled();
  await expect(raw).toHaveValue("{");
  await raw.fill(JSON.stringify({ ...base, inputModalities: ["text", "audio", "image"] }));
  await expect(enable).toHaveAttribute("aria-pressed", "true");
  await disable.click();
  expect(JSON.parse(await raw.inputValue())).toEqual({ ...base, input_modalities: ["text", "audio"] });
  await raw.fill(JSON.stringify({ ...base, capabilities: { inputModalities: [" text ", "audio"], detail: true } }));
  await expect(panel).toContainText("输入类型：text, audio");
  await enable.click();
  await expect(panel).toContainText("输入类型：text, audio, image");
  await panel.getByRole("button", { name: "自动识别" }).click();
  await expect(panel).toContainText("保存后重新识别");
  await dialog.getByRole("button", { name: "保存模型" }).click();
  await expect(dialog).toHaveCount(0);
  const saved = state.upserts[0].model as JsonObject;
  expect(saved.defaultReasoningEffort).toBe("high");
  expect(saved.capabilities).toEqual({ ...base, capabilities: { detail: true } });
});

test("只修改默认推理仍继承全部官方档位并能重复保存", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const rawCapabilities = { supports_text_generation: true, output_modalities: ["text"] };
  const officialEfforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
  model.capabilities = rawCapabilities;
  model.contextWindow = null;
  model.maxContextWindow = null;
  model.defaultReasoningEffort = null;
  model.resolvedCapabilities = {
    source: "official_cache", matchedSlug: "gpt-6-sol",
    contextWindow: 272000, maxContextWindow: 872000,
    defaultReasoningEffort: "low", reasoningEfforts: officialEfforts,
    inputModalities: ["text", "image"],
    reasoningSource: "official_cache", contextSource: "official_cache", inputSource: "official_cache",
  };

  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const effort of officialEfforts) {
    await expect(dialog.getByRole("checkbox", { name: effort, exact: true })).toBeChecked();
  }
  await dialog.getByRole("combobox", { name: "默认推理强度" }).click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[0].model).toMatchObject({
    contextWindow: null, maxContextWindow: null,
    defaultReasoningEffort: "high", capabilities: rawCapabilities,
  });
  expect((state.upserts[0].model as JsonObject).capabilities).not.toHaveProperty("reasoning_efforts");
  expect((state.upserts[0].model as JsonObject).capabilities).not.toHaveProperty("reasoningEfforts");

  // The backend resolves the unchanged official levels independently of the new default.
  const saved = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!saved) throw new Error("missing saved model fixture");
  saved.resolvedCapabilities = {
    ...(model.resolvedCapabilities as JsonObject),
    defaultReasoningEffort: "high", reasoningEfforts: officialEfforts,
  };
  await page.reload();
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  for (const effort of officialEfforts) {
    await expect(dialog.getByRole("checkbox", { name: effort, exact: true })).toBeChecked();
  }
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("high");
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(2);
  expect(state.upserts[1].model).toMatchObject({
    defaultReasoningEffort: "high", capabilities: rawCapabilities,
    contextWindow: null, maxContextWindow: null,
  });
});

test("继承推理档位可明确覆盖并保留手动默认值及空列表", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  model.capabilities = { supports_text_generation: true, customCapability: "preserved" };
  model.contextWindow = null;
  model.maxContextWindow = null;
  model.defaultReasoningEffort = null;
  model.resolvedCapabilities = {
    source: "official_builtin", matchedSlug: "gpt-6-sol",
    contextWindow: 272000, maxContextWindow: 872000,
    defaultReasoningEffort: "low", reasoningEfforts: ["low", "medium", "high"],
    inputModalities: ["text", "image"],
    reasoningSource: "official_builtin", contextSource: "official_builtin", inputSource: "official_builtin",
  };
  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "low", exact: true }).uncheck();
  await expect(dialog.getByRole("checkbox", { name: "medium", exact: true })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "high", exact: true })).toBeChecked();
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("不指定");
  await dialog.getByRole("combobox", { name: "默认推理强度" }).click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[0].model).toMatchObject({
    contextWindow: null, maxContextWindow: null, defaultReasoningEffort: "high",
    capabilities: { reasoning_efforts: ["medium", "high"], customCapability: "preserved" },
  });

  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("high");
  await dialog.getByRole("checkbox", { name: "medium", exact: true }).uncheck();
  await dialog.getByRole("checkbox", { name: "high", exact: true }).uncheck();
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[1].model).toMatchObject({
    defaultReasoningEffort: null,
    capabilities: { reasoning_efforts: [], customCapability: "preserved" },
  });
});

test("未知模型不编造推理能力并可一键填入手动模板", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  model.slug = "gpt-6.2-sol";
  model.displayName = "GPT-6.2-Sol";
  model.origin = "custom";
  model.contextWindow = null;
  model.maxContextWindow = null;
  model.defaultReasoningEffort = null;
  model.capabilities = { supports_text_generation: true, output_modalities: ["text"] };
  model.resolvedCapabilities = {
    source: "codex_default", matchedSlug: null,
    contextWindow: 272000, maxContextWindow: 272000,
    defaultReasoningEffort: null, reasoningEfforts: [], inputModalities: ["text", "image"],
    reasoningSource: "codex_default", contextSource: "codex_default", inputSource: "codex_default",
  };

  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6.2-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("上下文窗口（tokens）", { exact: true })).toHaveValue("272000");
  await expect(dialog.getByTestId("model-resolved-capabilities")).toContainText("Codex 默认值");
  await expect(dialog.getByText("未识别到推理档位，可手动配置。", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("自动（未指定）");
  await dialog.getByRole("button", { name: "填入常用推理档位", exact: true }).click();
  for (const effort of ["low", "medium", "high"]) {
    await expect(dialog.getByRole("checkbox", { name: effort, exact: true })).toBeChecked();
  }
  await expect(dialog.getByRole("checkbox", { name: "xhigh", exact: true })).not.toBeChecked();
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("medium");
  await expect(dialog.getByText("手动模板：low、medium、high，默认 medium；不代表官方或上游支持。", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("unknown-model-manual-template.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[0].model).toMatchObject({
    contextWindow: null, maxContextWindow: null, defaultReasoningEffort: "medium",
    capabilities: { reasoning_efforts: ["low", "medium", "high"], supports_text_generation: true },
  });
  await page.getByRole("button", { name: "编辑模型 gpt-6.2-sol", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "medium", exact: true })).toBeChecked();
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("medium");
});

test("显式关闭推理和仅文本能力不会被识别结果覆盖", async ({ page }) => {
  const state = await installMockRuntime(page);
  const model = state.models.find((item) => item.slug === "gpt-6-sol");
  if (!model) throw new Error("missing model fixture");
  const rawCapabilities = { reasoning_efforts: [], input_modalities: ["text"], customCapability: "preserved" };
  model.capabilities = rawCapabilities;
  model.contextWindow = 12345;
  model.maxContextWindow = 54321;
  model.defaultReasoningEffort = null;
  model.resolvedCapabilities = {
    source: "stored", matchedSlug: "gpt-6-sol",
    contextWindow: 12345, maxContextWindow: 54321,
    defaultReasoningEffort: null, reasoningEfforts: [], inputModalities: ["text"],
    reasoningSource: "stored", contextSource: "stored", inputSource: "stored",
  };
  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "默认推理强度" })).toContainText("不指定");
  await expect(dialog.getByLabel("上下文窗口（tokens）", { exact: true })).toHaveValue("12345");
  await expect(dialog.getByTestId("model-resolved-capabilities")).toContainText("输入类型：text");
  await dialog.getByLabel("显示名称", { exact: true }).fill("保留限制");
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts[0].model).toMatchObject({
    contextWindow: 12345, maxContextWindow: 54321,
    defaultReasoningEffort: null, capabilities: rawCapabilities,
  });
});

test("长路由来源不会覆盖相邻的模型和批量路由字段", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await installMockRuntime(page);
  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "新增网关自定义模型" }).click();
  const modelDialog = page.getByRole("dialog");
  await modelDialog.getByRole("tab", { name: "路由" }).click();
  await modelDialog.getByRole("button", { name: "添加聚合路由" }).click();
  await modelDialog.locator("#route-source-1").click();
  await page.getByRole("option", { name: `聚合 API：${LONG_AGGREGATE_NAME}` }).click();

  const routeSource = modelDialog.locator("#route-source-1");
  const upstreamModel = modelDialog.locator("#route-model-1");
  const routeCard = routeSource.locator('xpath=ancestor::div[@data-slot="card"][1]');
  await expect(routeSource).toContainText(`聚合 API：${LONG_AGGREGATE_NAME}`);
  const [routeSourceBox, upstreamModelBox, routeCardBox] = await Promise.all([
    routeSource.boundingBox(),
    upstreamModel.boundingBox(),
    routeCard.boundingBox(),
  ]);
  expect(routeSourceBox).not.toBeNull();
  expect(upstreamModelBox).not.toBeNull();
  expect(routeCardBox).not.toBeNull();
  expect(routeSourceBox!.x + routeSourceBox!.width).toBeLessThanOrEqual(
    upstreamModelBox!.x + 1,
  );
  expect(routeSourceBox!.x + routeSourceBox!.width).toBeLessThanOrEqual(
    routeCardBox!.x + routeCardBox!.width + 1,
  );

  await modelDialog.getByRole("button", { name: "取消" }).click();
  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByRole("button", { name: "批量分配路由 (1)" }).click();

  const batchDialog = page.getByRole("dialog", { name: "批量分配模型路由" });
  await batchDialog.getByRole("button", { name: "添加聚合路由" }).click();
  await batchDialog.locator("#batch-route-source-1").click();
  await page.getByRole("option", { name: `聚合 API：${LONG_AGGREGATE_NAME}` }).click();

  const batchSource = batchDialog.locator("#batch-route-source-1");
  const batchPriority = batchDialog.locator("#batch-route-priority-1");
  const batchCard = batchSource.locator('xpath=ancestor::div[@data-slot="card"][1]');
  await expect(batchSource).toContainText(`聚合 API：${LONG_AGGREGATE_NAME}`);
  const [compactDialogBox, batchSourceBox, batchPriorityBox, batchCardBox] =
    await Promise.all([
      batchDialog.boundingBox(),
      batchSource.boundingBox(),
      batchPriority.boundingBox(),
      batchCard.boundingBox(),
    ]);
  expect(compactDialogBox).not.toBeNull();
  expect(compactDialogBox!.width).toBeGreaterThanOrEqual(866);
  expect(batchSourceBox).not.toBeNull();
  expect(batchPriorityBox).not.toBeNull();
  expect(batchCardBox).not.toBeNull();
  expect(rectanglesOverlap(batchSourceBox!, batchPriorityBox!)).toBe(false);
  expect(batchSourceBox!.x + batchSourceBox!.width).toBeLessThanOrEqual(
    batchCardBox!.x + batchCardBox!.width + 1,
  );

  await page.setViewportSize({ width: 1600, height: 900 });
  const [wideDialogBox, wideSourceBox, widePriorityBox] = await Promise.all([
    batchDialog.boundingBox(),
    batchSource.boundingBox(),
    batchPriority.boundingBox(),
  ]);
  expect(wideDialogBox).not.toBeNull();
  expect(wideSourceBox).not.toBeNull();
  expect(widePriorityBox).not.toBeNull();
  expect(wideDialogBox!.width).toBeGreaterThanOrEqual(1228);
  expect(Math.abs(wideSourceBox!.y - widePriorityBox!.y)).toBeLessThanOrEqual(10);
  expect(wideSourceBox!.x + wideSourceBox!.width).toBeLessThanOrEqual(
    widePriorityBox!.x + 1,
  );
});

test("批量路由弹窗在小窗口内保留底部操作并允许正文滚动", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 560 });
  await installMockRuntime(page);
  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  for (const slug of VISIBLE_PRICED_MODELS) {
    await page
      .getByRole("checkbox", { name: `选择模型 ${slug}`, exact: true })
      .click();
  }
  await page.getByRole("button", { name: "批量分配路由 (10)" }).click();

  const dialog = page.getByRole("dialog", { name: "批量分配模型路由" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "添加聚合路由" }).click();
  await dialog.getByRole("button", { name: "添加账号池路由" }).click();
  await dialog.getByRole("button", { name: "添加聚合路由" }).click();

  const body = dialog.getByTestId("batch-route-dialog-body");
  const applyButton = dialog.getByRole("button", { name: "应用到 10 个模型" });
  const [dialogBox, applyButtonBox, bodyMetrics] = await Promise.all([
    dialog.boundingBox(),
    applyButton.boundingBox(),
    body.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    })),
  ]);
  const viewport = page.viewportSize();
  expect(dialogBox).not.toBeNull();
  expect(applyButtonBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(dialogBox!.height).toBeLessThanOrEqual(viewport!.height - 32 + 1);
  expect(applyButtonBox!.y + applyButtonBox!.height).toBeLessThanOrEqual(
    viewport!.height - 8,
  );
  expect(bodyMetrics.scrollHeight).toBeGreaterThan(bodyMetrics.clientHeight);

  const scrollTop = await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);
});

test("revision 9 fresh 目录不再包含已退役模型", async ({ page }) => {
  await installMockRuntime(page);
  await page.goto("/models/");

  for (const slug of ["gpt-5.4", "gpt-5.4-mini", "gpt-5.2"]) {
    await expect(page.getByText(slug, { exact: true })).toHaveCount(0);
  }
});

test("模型目录支持中文展示并为多个模型批量分配路由", async ({ page }) => {
  const state = await installMockRuntime(page);

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  await expect(page.getByText("内置模型", { exact: true })).toBeVisible();
  await expect(page.getByText("自定义模型", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("paragraph").filter({ hasText: "价格缺失" }),
  ).toBeVisible();
  await expect(page.getByText("路由缺失", { exact: true })).toBeVisible();
  await expect(
    page
      .locator("tr", {
        has: page.getByText("gpt-6-sol", { exact: true }),
      })
      .getByText("最新的前沿智能体编程模型。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Older coding model for complex work.", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "来源" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "指令" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "路由" })).toBeVisible();
  await expect(
    page.getByText(
      "未勾选模型时会应用全部模型；勾选后仅应用所选模型。批量操作仍需先勾选模型。",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "批量分配路由 (0)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "批量分配路由 (0)" }),
  ).toBeDisabled();

  await page.getByLabel("选择模型 gpt-5.6-sol").click();
  await page.getByLabel("选择模型 gpt-5.6-terra").click();
  const batchRoutesButton = page.getByRole("button", {
    name: "批量分配路由 (2)",
  });
  await expect(batchRoutesButton).toBeEnabled();
  await batchRoutesButton.click();

  const dialog = page.getByRole("dialog", { name: "批量分配模型路由" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("gpt-5.6-sol", { exact: true })).toBeVisible();
  await expect(dialog.getByText("gpt-5.6-terra", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "添加聚合路由" }).click();
  await dialog.locator("#batch-route-source-1").click();
  await page.getByRole("option", { name: "聚合 API：Aggregate Test" }).click();
  await dialog.getByRole("button", { name: "应用到 2 个模型" }).click();

  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(2);
  for (const upsert of state.upserts) {
    const model = upsert.model as JsonObject;
    const slug = String(model.slug);
    expect(model.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceKind: "account_pool",
          sourceId: "default",
          upstreamModel: slug,
          enabled: true,
        }),
        expect.objectContaining({
          sourceKind: "aggregate_api",
          sourceId: "agg-1",
          upstreamModel: slug,
          enabled: true,
        }),
      ]),
    );
  }
});

for (const role of ["system_admin", "member"] as const) {
  test(`模型序号在隐藏首项及筛选后从1连续显示（${role}）`, async ({ page }, testInfo) => {
    const state = await installMockRuntime(page);
    state.sessionRole = role;
    state.models = [builtinModel("sort-hidden-first", 0, "hide"), ...orderModels()];
    const originalModels = structuredClone(state.models);
    await page.goto("/models/");
    const positions = page.locator("[data-model-slug]").locator(
      role === "member" ? "td:nth-child(1)" : "td:nth-child(2)",
    );
    await expect(positions).toHaveText(["1", "2", "3", "4"]);
    await page.screenshot({ path: testInfo.outputPath("model-order.png"), fullPage: true });

    await page.getByPlaceholder("搜索模型", { exact: true }).fill("sort-");
    await expect(positions).toHaveText(["1", "2", "3"]);
    await page.getByPlaceholder("搜索模型", { exact: true }).fill("sort-c");
    await expect(positions).toHaveText(["1"]);
    await page.getByPlaceholder("搜索模型", { exact: true }).clear();
    await page.getByRole("combobox", { name: "筛选模型" }).click();
    await page.getByRole("option", { name: "已隐藏", exact: true }).click();
    await expect(positions).toHaveText(["1", "2"]);
    expect(state.models).toEqual(originalModels);
    expect(state.orderCalls).toHaveLength(0);
    expect(state.upserts).toHaveLength(0);
  });
}

test("模型排序拖动持久化完整目录且不改变模型权限等级", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = orderModels();
  const originalModels = structuredClone(state.models);
  const before = ["sort-a", "sort-hidden", "sort-b", "other-model", "sort-c"];
  const after = ["sort-c", "sort-hidden", "sort-a", "sort-b", "other-model"];
  await page.goto("/models/");
  await expect(page.locator("[data-model-slug]")).toHaveCount(4);
  await expect(page.getByRole("columnheader", { name: "顺序", exact: true })).toBeVisible();

  await dragModel(page, "sort-c", "sort-a");
  await expect.poll(() => state.orderCalls.length).toBe(1);
  await expect.poll(() => visibleModelSlugs(page)).toEqual([
    "sort-c", "sort-a", "sort-b", "other-model",
  ]);
  expect(state.orderCalls[0]).toEqual({ slugs: after, expectedSlugs: before });
  expect(state.models).toEqual(originalModels);
  expect(state.upserts).toHaveLength(0);

  await page.reload();
  await expect.poll(() => visibleModelSlugs(page)).toEqual([
    "sort-c", "sort-a", "sort-b", "other-model",
  ]);
  expect(state.modelOrder).toEqual(after);
  expect(state.orderCalls).toHaveLength(1);
});

for (const filterMode of ["搜索", "状态筛选"] as const) {
  test(`模型排序在${filterMode}下保留隐藏及未匹配模型的位置`, async ({ page }) => {
    const state = await installMockRuntime(page);
    state.models = orderModels();
    await page.goto("/models/");
    await expect(page.locator("[data-model-slug]")).toHaveCount(4);
    if (filterMode === "搜索") {
      await page.getByPlaceholder("搜索模型", { exact: true }).fill("sort-");
    } else {
      await page.getByRole("combobox", { name: "筛选模型" }).click();
      await page.getByRole("option", { name: "已启用", exact: true }).click();
    }
    await expect.poll(() => visibleModelSlugs(page)).toEqual(["sort-a", "sort-b", "sort-c"]);
    await dragModel(page, "sort-c", "sort-a");
    await expect.poll(() => visibleModelSlugs(page)).toEqual(["sort-c", "sort-a", "sort-b"]);
    expect(state.orderCalls).toEqual([{
      slugs: ["sort-c", "sort-hidden", "sort-a", "other-model", "sort-b"],
      expectedSlugs: ["sort-a", "sort-hidden", "sort-b", "other-model", "sort-c"],
    }]);

    if (filterMode === "搜索") {
      await page.getByPlaceholder("搜索模型", { exact: true }).clear();
    } else {
      await page.getByRole("combobox", { name: "筛选模型" }).click();
      await page.getByRole("option", { name: "全部模型", exact: true }).click();
    }
    await expect.poll(() => visibleModelSlugs(page)).toEqual([
      "sort-c", "sort-a", "other-model", "sort-b",
    ]);
    expect(state.models.find((model) => model.slug === "sort-hidden")).toMatchObject({
      visibility: "hide", sortOrder: 20,
    });
  });
}

test("模型排序键盘请求期间禁用写操作，失败后保留顺序和选择并可重试", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = orderModels();
  state.orderError = "order update failed";
  state.orderDelayMs = 1_500;
  await page.goto("/models/");
  await expect(page.locator("[data-model-slug]")).toHaveCount(4);
  const selected = page.getByRole("checkbox", { name: "选择模型 sort-c", exact: true });
  await selected.click();
  const handle = page.getByRole("button", { name: "移动模型 sort-c", exact: true });
  await handle.focus();
  await handle.press("ArrowUp");
  await expect.poll(() => state.orderCalls.length).toBe(1);
  await expect(handle).toBeDisabled();
  await expect(selected).toBeDisabled();
  await expect(page.getByRole("button", { name: "编辑模型 sort-a", exact: true })).toBeDisabled();
  await expect(page.getByText(/order update failed/)).toBeVisible();
  await expect.poll(() => visibleModelSlugs(page)).toEqual([
    "sort-a", "sort-b", "other-model", "sort-c",
  ]);
  await expect(selected).toBeChecked();
  await expect(handle).toBeEnabled();
  expect(state.modelOrder).toBeNull();

  state.orderError = null;
  state.orderDelayMs = 0;
  await handle.press("ArrowUp");
  await expect.poll(() => state.orderCalls.length).toBe(2);
  await expect.poll(() => visibleModelSlugs(page)).toEqual([
    "sort-a", "sort-b", "sort-c", "other-model",
  ]);
  expect(state.orderCalls[1]).toEqual(state.orderCalls[0]);
  expect(state.upserts).toHaveLength(0);
});

test("模型排序提交成功后重读失败仍保留已提交顺序", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = orderModels();
  await page.goto("/models/");
  await expect(page.locator("[data-model-slug]")).toHaveCount(4);
  state.listError = "catalog refresh failed";
  await dragModel(page, "sort-c", "sort-a");
  await expect.poll(() => state.orderCalls.length).toBe(1);
  await expect.poll(() => visibleModelSlugs(page)).toEqual([
    "sort-c", "sort-a", "sort-b", "other-model",
  ]);
  await expect(page.getByText(/catalog refresh failed/)).toBeVisible();
  expect(state.modelOrder).toEqual([
    "sort-c", "sort-hidden", "sort-a", "sort-b", "other-model",
  ]);
  expect(state.upserts).toHaveLength(0);
});

test("模型排序成员只读且没有拖动或编辑入口", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.sessionRole = "member";
  state.models = orderModels();
  await page.goto("/models/");
  await expect(page.locator("[data-model-slug]")).toHaveCount(4);
  await expect(page.getByRole("button", { name: /^移动模型 / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^编辑模型 / })).toHaveCount(0);
  await expect(page.locator("[data-model-slug][draggable=true]")).toHaveCount(0);
  expect(state.orderCalls).toHaveLength(0);
  expect(state.upserts).toHaveLength(0);
});

test("模型路由策略与能力 JSON 同步保存且恢复默认不影响路由权重", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = [routeOrderModel()];
  const originalRoutes = structuredClone(state.models[0].routes);
  await page.goto("/models/");
  const edit = async () => {
    await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "路由", exact: true }).click();
    return dialog;
  };
  let dialog = await edit();
  await expect(dialog.locator("#model-route-policy")).toContainText("沿用 Key 策略");
  await dialog.locator("#model-route-policy").click();
  await page.getByRole("option", { name: "跨源优先级 + 权重", exact: true }).click();
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(((state.upserts[0].model as JsonObject).capabilities as JsonObject).route_policy).toBe("weighted");
  expect((state.upserts[0].model as JsonObject).routes).toEqual(originalRoutes);

  dialog = await edit();
  await expect(dialog.locator("#model-route-policy")).toContainText("跨源优先级 + 权重");
  await dialog.locator("#model-route-policy").click();
  await page.getByRole("option", { name: "沿用 Key 策略（旧行为）", exact: true }).click();
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(((state.upserts[1].model as JsonObject).capabilities as JsonObject).route_policy).toBeUndefined();
  expect((state.upserts[1].model as JsonObject).routes).toEqual(originalRoutes);
});

test("路由排序拖动保存真实优先级并保留来源、权重和启用状态", async ({ page }) => {
  const state = await installMockRuntime(page);
  const originalModel = routeOrderModel();
  state.models = [originalModel];
  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "路由", exact: true }).click();
  const source = dialog.getByRole("button", { name: "移动路由 3", exact: true });
  await source.hover();
  const sourceBox = await source.boundingBox();
  if (!sourceBox) throw new Error("missing route source box");
  await page.mouse.down();
  // Start native dragging before Playwright scrolls the offscreen target into
  // view; dragTo otherwise scrolls the pressed source away before dragstart.
  await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 8, sourceBox.y + sourceBox.height / 2, { steps: 3 });
  const target = dialog.locator('[data-route-key="route-first"]');
  await target.hover({ position: { x: 20, y: 20 } });
  await target.hover({ position: { x: 20, y: 20 } });
  await page.mouse.up();
  await expect(dialog.locator("#route-model-0")).toHaveValue("third-upstream");
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.upserts).toHaveLength(1);
  const saved = state.upserts[0].model as JsonObject;
  const originalRoutes = originalModel.routes as JsonObject[];
  expect(saved.routes).toEqual([
    { ...originalRoutes[2], priority: 30 },
    { ...originalRoutes[0], priority: 20 },
    { ...originalRoutes[1], priority: 10 },
  ]);
  expect(saved.sortOrder).toBe(originalModel.sortOrder);
  expect(state.orderCalls).toHaveLength(0);
});

test("路由排序取消不提交且保存失败保留重排草稿", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = [routeOrderModel()];
  const originalModels = structuredClone(state.models);
  await page.goto("/models/");
  const openRoutes = async () => {
    await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
    await page.getByRole("dialog").getByRole("tab", { name: "路由", exact: true }).click();
  };
  await openRoutes();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "移动路由 3", exact: true }).press("ArrowUp");
  await expect(dialog.locator("#route-model-1")).toHaveValue("third-upstream");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  expect(state.upserts).toHaveLength(0);
  expect(state.models).toEqual(originalModels);

  await openRoutes();
  dialog = page.getByRole("dialog");
  await expect(dialog.locator("#route-model-1")).toHaveValue("second-upstream");
  await expect(dialog.locator("#route-priority-1")).toHaveValue("20");
  await expect(dialog.locator("#route-priority-2")).toHaveValue("20");
  await dialog.getByRole("button", { name: "移动路由 3", exact: true }).press("ArrowUp");
  state.upsertError = "route save failed";
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog.getByText("route save failed", { exact: true })).toBeVisible();
  await expect(dialog.locator("#route-model-1")).toHaveValue("third-upstream");
  expect(state.models).toEqual(originalModels);
  expect(state.orderCalls).toHaveLength(0);
});

test("路由排序提交成功后重读失败仍关闭弹窗并从缓存保留新顺序", async ({ page }) => {
  const state = await installMockRuntime(page);
  state.models = [routeOrderModel()];
  await page.goto("/models/");
  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "路由", exact: true }).click();
  await dialog.getByRole("button", { name: "移动路由 3", exact: true }).press("ArrowUp");
  await expect(dialog.locator("#route-model-1")).toHaveValue("third-upstream");
  state.listError = "catalog refresh after route save failed";
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("模型已保存", { exact: true })).toBeVisible();
  await expect(page.getByText(/读取模型失败.*catalog refresh after route save failed/)).toBeVisible();
  await expect(page.getByText(/^保存模型失败/)).toHaveCount(0);
  expect(state.upserts).toHaveLength(1);
  expect(state.listCalls).toBeGreaterThan(1);

  await page.getByRole("button", { name: "编辑模型 gpt-6-sol", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "路由", exact: true }).click();
  await expect(dialog.locator("#route-model-0")).toHaveValue("first-upstream");
  await expect(dialog.locator("#route-model-1")).toHaveValue("third-upstream");
  await expect(dialog.locator("#route-model-2")).toHaveValue("second-upstream");
  await expect(dialog.locator("#route-priority-0")).toHaveValue("30");
  await expect(dialog.locator("#route-priority-1")).toHaveValue("20");
  await expect(dialog.locator("#route-priority-2")).toHaveValue("10");
  expect(state.upserts).toHaveLength(1);
  expect(state.orderCalls).toHaveLength(0);
});

test("模型目录 V2 完成本地管理、原子保存和导入", async ({ page }) => {
  const state = await installMockRuntime(page);

  await page.goto("/models/");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "模型与路由" }),
  ).toBeVisible();

  const rows = page.getByRole("main").locator("tbody tr");
  await expect(rows).toHaveCount(10);
  const solRow = page.locator("tr", { hasText: "gpt-5.6-sol" });
  await expect(solRow).toContainText("官方价格");
  await expect(solRow).toContainText("5 / 0.5 / 6.25 / 30");
  const gpt6SolRow = page.locator("tr", { hasText: "gpt-6-sol" });
  await expect(gpt6SolRow).toContainText("官方价格");
  await expect(gpt6SolRow).toContainText("2 / 0.2 / 2.5 / 10");
  await expect(page.getByText("gpt-6-luna", { exact: true })).toBeVisible();
  const imageRow = page.locator("tr", {
    has: page.getByText("gpt-image-2", { exact: true }),
  });
  await expect(imageRow).toContainText("先进的图像生成和编辑模型。");
  await expect(imageRow).toContainText("官方价格");
  await expect(imageRow).toContainText("8 / 2 / 8 / 30");
  for (const slug of ["gpt-image-2.5-sunburst", "gpt-image-2.5-flare"]) {
    const row = page.locator("tr", {
      has: page.getByText(slug, { exact: true }),
    });
    await expect(row).toContainText("价格缺失");
  }
  await expect(page.getByText("codex-auto-review", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "远端并入" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "清理远端旧模型" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "导出到本地 Codex 缓存" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "新增网关自定义模型" }).click();
  await page.getByLabel("模型标识（Slug）").fill("my-custom-model");
  await page.getByLabel("显示名称").fill("My Custom Model");
  await page.getByLabel("描述").fill("local managed model");
  await page.getByRole("combobox", { name: "Fast 策略" }).click();
  await page.getByRole("option", { name: "强制设置 priority（Fast）" }).click();

  await page.getByRole("tab", { name: "价格" }).click();
  await page.locator("#price-input").fill("2.5");
  await page.locator("#price-cached").fill("0.25");
  await page.locator("#price-cache-write").fill("3.125");
  await page.locator("#price-output").fill("15");
  await page.locator("#price-long-threshold").fill("272000");
  await page.locator("#price-long-input").fill("5");
  await page.locator("#price-long-cached").fill("0.5");
  await page.locator("#price-long-cache-write").fill("6.25");
  await page.locator("#price-long-output").fill("22.5");

  await page.getByRole("tab", { name: "路由" }).click();
  await page.getByRole("button", { name: "添加聚合路由" }).click();
  await expect(page.getByRole("combobox", { name: "来源类型" })).toHaveCount(2);
  await expect(page.getByRole("switch", { name: "启用路由" })).toHaveCount(2);
  await page.locator("#route-source-1").click();
  await page.getByRole("option", { name: "聚合 API：Aggregate Test" }).click();
  await page.locator("#route-model-1").fill("upstream-custom-v1");

  await page.getByRole("tab", { name: "指令策略" }).click();
  await page.getByRole("combobox", { name: "指令模式" }).click();
  await page.getByRole("option", { name: "兜底" }).click();
  await page.locator("#model-instructions-text").fill("Use the local policy.");
  await page.getByRole("button", { name: "保存模型" }).click();

  const customRow = page.locator("tr", { hasText: "my-custom-model" });
  await expect(customRow).toBeVisible();
  expect(state.upserts).toHaveLength(1);
  const atomicSave = state.upserts[0];
  expect(atomicSave.previousSlug).toBeNull();
  const savedModel = atomicSave.model as JsonObject;
  expect(savedModel.capabilities).not.toHaveProperty("reasoningEfforts");
  expect(savedModel.capabilities).not.toHaveProperty("reasoning_efforts");
  expect(savedModel.fastPolicy).toBe("force");
  expect(savedModel.price).toEqual({
    priceStatus: "custom",
    priceSource: "local-ui",
    inputMicrousdPer1m: 2_500_000,
    cachedInputMicrousdPer1m: 250_000,
    cacheWriteMicrousdPer1m: 3_125_000,
    outputMicrousdPer1m: 15_000_000,
  });
  expect(savedModel.priceTiers).toEqual([
    {
      minInputTokens: 0,
      inputMicrousdPer1m: 2_500_000,
      cachedInputMicrousdPer1m: 250_000,
      cacheWriteMicrousdPer1m: 3_125_000,
      outputMicrousdPer1m: 15_000_000,
    },
    {
      minInputTokens: 272_000,
      inputMicrousdPer1m: 5_000_000,
      cachedInputMicrousdPer1m: 500_000,
      cacheWriteMicrousdPer1m: 6_250_000,
      outputMicrousdPer1m: 22_500_000,
    },
  ]);
  expect(savedModel.instructionsMode).toBe("fallback");
  expect(savedModel.instructionsText).toBe("Use the local policy.");
  expect(savedModel.routes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceKind: "account_pool",
        sourceId: "default",
        upstreamModel: "my-custom-model",
      }),
      expect.objectContaining({
        sourceKind: "aggregate_api",
        sourceId: "agg-1",
        upstreamModel: "upstream-custom-v1",
      }),
    ]),
  );

  await page
    .getByRole("button", {
      name: "从本地网关目录删除模型 gpt-6-sol",
    })
    .click();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  const builtinRow = page.locator("tr", {
    has: page.getByText("gpt-6-sol", { exact: true }),
  });
  await expect(builtinRow).toHaveCount(0);

  await page.getByRole("main").getByRole("combobox").click();
  await page.getByRole("option", { name: "已隐藏" }).click();
  await expect(builtinRow).toBeVisible();
  await expect(builtinRow).toContainText("隐藏且禁用");

  await page.getByRole("main").getByRole("combobox").click();
  await page.getByRole("option", { name: "全部模型" }).click();

  await page
    .getByRole("button", { name: "删除模型 my-custom-model" })
    .click();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await expect(customRow).toHaveCount(0);
  expect(state.deletes).toEqual(["gpt-6-sol", "my-custom-model"]);

  await page.getByRole("button", { name: "导入到本地网关目录" }).click();
  const importDialog = page.getByRole("dialog");
  await importDialog.getByLabel("JSON", { exact: true }).fill(
    JSON.stringify({
      models: [
        {
          slug: "imported-local",
          display_name: "Imported Local",
          base_instructions: "must be ignored",
          unknown_field: true,
        },
      ],
    }),
  );
  await importDialog.getByRole("button", { name: "预览导入" }).click();
  await expect(importDialog.getByText("base_instructions", { exact: true })).toBeVisible();

  await importDialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "替换自定义模型" }).click();
  await importDialog.getByRole("button", { name: "预览导入" }).click();
  await importDialog.getByRole("button", { name: "提交导入" }).click();
  await expect(page.locator("tr", { hasText: "imported-local" })).toBeVisible();

  expect(
    state.importCalls.map((call) => [call.method, call.params.conflictStrategy]),
  ).toEqual([
    ["apikey/managedModelImportPreviewV2", "keep_existing"],
    ["apikey/managedModelImportPreviewV2", "replace_custom"],
    ["apikey/managedModelImportCommitV2", "replace_custom"],
  ]);
});
