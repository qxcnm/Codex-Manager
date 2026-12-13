"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Cable,
  CircleDollarSign,
  Database,
  EyeOff,
  FileJson,
  GitBranch,
  PencilLine,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";

import { PageHeader, MetricCard, PageWorkspace } from "@/components/layout/page-workspace";
import { BatchModelStateDropdown } from "@/components/models/batch-model-state-dropdown";
import { OrderControls } from "@/components/models/order-controls";
import {
  ModelStateDropdown,
  type ModelStateTarget,
} from "@/components/models/model-state-dropdown";
import { BatchModelRoutesModal } from "@/components/modals/batch-model-routes-modal";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { ModelCatalogModal } from "@/components/modals/model-catalog-modal";
import { ModelImportModal } from "@/components/modals/model-import-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDesktopPageActive } from "@/hooks/useDesktopPageActive";
import { isAdminRole, resolveSessionRole, useAppSession } from "@/hooks/useAppSession";
import {
  CODEX_PROFILE_MODE_LABELS,
  useCodexProfileModeStatus,
} from "@/hooks/useCodexProfileModeStatus";
import { useManagedModels } from "@/hooks/useManagedModels";
import { useListReorder } from "@/hooks/useListReorder";
import { usePageTransitionReady } from "@/hooks/usePageTransitionReady";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import { accountClient } from "@/lib/api/account-client";
import {
  CODEX_PROFILE_CANDIDATES_QUERY_KEY,
  codexProfileClient,
} from "@/lib/api/codex-profile-client";
import { microusdToUsdPerMillion } from "@/lib/api/managed-models-v2";
import { useI18n } from "@/lib/i18n/provider";
import { moveVisibleItemOrder } from "@/lib/model-order";
import type { CodexProfileApiKeyCandidate } from "@/types";
import type {
  ManagedModelBatchRouteAssignmentV2,
  ManagedModelV2,
  ModelInstructionsModeV2,
  ModelPriceStatusV2,
  ModelRouteSourceKindV2,
} from "@/types/model-v2";

type ModelFilter =
  | "all"
  | "enabled"
  | "builtin"
  | "custom"
  | "price_missing"
  | "route_missing"
  | "hidden";

const MODEL_FILTER_LABELS: Record<ModelFilter, string> = {
  all: "全部模型",
  enabled: "已启用",
  builtin: "内置模型",
  custom: "自定义模型",
  price_missing: "价格缺失",
  route_missing: "路由缺失",
  hidden: "已隐藏",
};

const ROTATION_STRATEGY_LABELS: Record<string, string> = {
  account_rotation: "OpenAI 账号池",
  aggregate_api_rotation: "聚合 API",
  hybrid_rotation: "混合路由",
  hybrid_aggregate_first_rotation: "混合路由",
};

function routeStrategyLabel(
  candidate: CodexProfileApiKeyCandidate | undefined,
  t: (message: string) => string,
): string {
  if (!candidate) return t("无法确认");
  return t(
    ROTATION_STRATEGY_LABELS[candidate.rotationStrategy] ||
      candidate.rotationStrategy ||
      "无法确认",
  );
}

function CatalogStatusFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border-l border-border/60 pl-3">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 break-words text-sm font-semibold text-foreground">
        {value}
      </p>
    </div>
  );
}

function modelFilterLabel(
  filter: ModelFilter,
  t: (message: string) => string,
): string {
  return t(MODEL_FILTER_LABELS[filter] || MODEL_FILTER_LABELS.all);
}

function enabledRouteCount(model: ManagedModelV2): number {
  return model.routes.filter((route) => route.enabled).length;
}

function modelMatchesFilter(model: ManagedModelV2, filter: ModelFilter): boolean {
  if (model.visibility === "hide") return filter === "hidden";
  if (filter === "hidden") return false;
  if (filter === "enabled") return model.enabled;
  if (filter === "builtin") return model.origin === "builtin";
  if (filter === "custom") return model.origin === "custom";
  if (filter === "price_missing") return model.price.priceStatus === "missing";
  if (filter === "route_missing") return enabledRouteCount(model) === 0;
  return true;
}

const BUILTIN_MODEL_DESCRIPTION_KEYS: Record<string, string> = {
  "gpt-6-sol": "最新的前沿智能体编程模型。",
  "gpt-6-luna": "快速且经济的智能体编程模型。",
  "gpt-5.6-sol": "最新的前沿智能体编程模型。",
  "gpt-5.6-terra": "适合日常工作的均衡型智能体编程模型。",
  "gpt-5.6-luna": "快速且经济的智能体编程模型。",
  "gpt-5.5": "适合复杂编程、研究和真实工作场景的前沿模型。",
  "gpt-image-2": "先进的图像生成和编辑模型。",
  "gpt-image-2.5-sunburst": "用于高保真、强指令遵循图像生成和编辑的最先进模型。",
  "gpt-image-2.5-flare": "适合日常使用的快速、高质量图像生成和编辑模型。",
  "codex-auto-review": "用于 Codex 自动审批审查的模型。",
};

function modelDescription(
  model: ManagedModelV2,
  t: (message: string) => string,
): string | null {
  const builtinDescription = BUILTIN_MODEL_DESCRIPTION_KEYS[model.slug];
  return model.origin === "builtin" && builtinDescription
    ? t(builtinDescription)
    : model.description;
}

function priceStatusLabel(
  status: ModelPriceStatusV2,
  t: (message: string) => string,
): string {
  if (status === "official") return t("官方价格");
  if (status === "estimated") return t("估算价格");
  if (status === "custom") return t("自定义价格");
  return t("价格缺失");
}

function instructionsModeLabel(
  mode: ModelInstructionsModeV2,
  t: (message: string) => string,
): string {
  if (mode === "fallback") return t("兜底");
  if (mode === "override") return t("覆盖");
  return t("透传");
}

function routeSourceLabel(
  sourceKind: ModelRouteSourceKindV2,
  sourceId: string,
  t: (message: string) => string,
): string {
  if (sourceKind === "account_pool") return `${t("账号池")}:${t("默认")}`;
  return `${t("聚合 API")}:${sourceId}`;
}

function PriceBadge({ model }: { model: ManagedModelV2 }) {
  const { t } = useI18n();
  if (model.price.priceStatus === "missing") {
    return <Badge variant="destructive">{t("价格缺失")}</Badge>;
  }
  const input = microusdToUsdPerMillion(model.price.inputMicrousdPer1m);
  const cached = microusdToUsdPerMillion(model.price.cachedInputMicrousdPer1m);
  const cacheWrite = microusdToUsdPerMillion(
    model.price.cacheWriteMicrousdPer1m ?? model.price.inputMicrousdPer1m,
  );
  const output = microusdToUsdPerMillion(model.price.outputMicrousdPer1m);
  return (
    <div className="space-y-1">
      <Badge variant="secondary">{priceStatusLabel(model.price.priceStatus, t)}</Badge>
      <div className="font-mono text-[10px] text-muted-foreground">
        {input} / {cached} / {cacheWrite} / {output}
      </div>
    </div>
  );
}

export default function ModelsPage() {
  const { t } = useI18n();
  const { isDesktopRuntime } = useRuntimeCapabilities();
  const { data: session, isLoading: isSessionLoading } = useAppSession();
  const role = resolveSessionRole(session, isSessionLoading, isDesktopRuntime);
  const isAdminMode = isAdminRole(role);
  const isPageActive = useDesktopPageActive("/models/");
  const codexModeStatus = useCodexProfileModeStatus({
    enabled: isAdminMode && isPageActive,
  });
  const {
    models,
    stats,
    isLoading,
    isServiceReady,
    applyModels,
    syncPrices,
    saveModel,
    updateModelState,
    updateModelStates,
    deleteModel,
    deleteModels,
    assignModelRoutes,
    previewImport,
    commitImport,
    reorderModels,
    isReordering,
    isRefreshing,
    isApplyingModels,
    isSyncingPrices,
    isSaving,
    isUpdatingModelState,
    isBatchUpdatingModelState,
    updatingModelStateSlug,
    isDeleting,
    isAssigningRoutes,
    isImporting,
  } = useManagedModels();
  usePageTransitionReady("/models/", !isServiceReady || !isLoading);
  const isModelMutationPending =
    isReordering ||
    isApplyingModels ||
    isSyncingPrices ||
    isSaving ||
    isDeleting ||
    isAssigningRoutes ||
    isImporting ||
    isUpdatingModelState;
  const isModelOperationPending =
    isLoading || isRefreshing || isModelMutationPending;

  const { data: aggregateApis = [] } = useQuery({
    queryKey: ["aggregate-apis"],
    queryFn: () => accountClient.listAggregateApis(),
    enabled:
      isServiceReady && isPageActive && isAdminMode && !isSessionLoading,
    staleTime: 60_000,
    retry: 1,
  });

  const codexCandidatesQuery = useQuery({
    queryKey: CODEX_PROFILE_CANDIDATES_QUERY_KEY,
    queryFn: () => codexProfileClient.listCandidates(),
    enabled: isAdminMode && isServiceReady && isPageActive,
    staleTime: 5_000,
    retry: 1,
  });
  const activeApiKey = codexModeStatus.status?.selectedApiKeyId
    ? codexCandidatesQuery.data?.apiKeys.find(
        (candidate) =>
          candidate.id === codexModeStatus.status?.selectedApiKeyId,
      )
    : undefined;
  const codexMode = codexModeStatus.status?.mode ?? null;
  const currentConnection = codexMode
    ? t(CODEX_PROFILE_MODE_LABELS[codexMode])
    : t("无法确认");
  const currentRoute =
    codexMode === "direct_account"
      ? t("所选 OpenAI 账号")
      : codexMode === "gateway"
        ? routeStrategyLabel(activeApiKey, t)
        : t("无法确认");
  const currentCatalog =
    codexModeStatus.status?.managedCatalogActive === true
      ? t("CodexManager 本地目录")
      : codexMode === "direct_account" || activeApiKey?.catalogSource === "official"
        ? t("OpenAI 官方目录")
        : t("无法确认");
  const isLocalCatalogActive = codexModeStatus.status
    ? codexModeStatus.status.managedCatalogActive
    : null;
  const canApplyModels =
    isAdminMode &&
    isServiceReady &&
    models.length > 0 &&
    codexModeStatus.status?.profileWritable === true;
  const localCatalogEffect =
    isLocalCatalogActive === true
      ? t("已配置")
      : isLocalCatalogActive === false
        ? t("未配置")
        : t("无法确认");
  const catalogImpactDescription =
    isLocalCatalogActive === true
      ? t("Codex 配置已指向本地模型目录；目录变更后请关闭并重新打开 Codex，以刷新模型列表。")
      : isLocalCatalogActive === false
        ? t("Codex 配置尚未指向本地模型目录；点击应用模型写入目录后，请关闭并重新打开 Codex。")
        : t("尚未确认当前 Codex 的目录来源；请先在 Codex 接入方式页面检查配置。");

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ModelFilter>("all");
  const [editorOpen, setEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [batchRoutesOpen, setBatchRoutesOpen] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [deleteSlugs, setDeleteSlugs] = useState<string[]>([]);

  useEffect(() => {
    if (isPageActive) return;
    const frameId = window.requestAnimationFrame(() => {
      setEditorOpen(false);
      setImportOpen(false);
      setBatchRoutesOpen(false);
      setEditingSlug(null);
      setSelectedSlugs([]);
      setDeleteSlugs([]);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [isPageActive]);

  useEffect(() => {
    const availableSlugs = new Set(models.map((model) => model.slug));
    const frameId = window.requestAnimationFrame(() => {
      setSelectedSlugs((current) =>
        current.filter((slug) => availableSlugs.has(slug)),
      );
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [models]);

  const filteredModels = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return models.filter((model) => {
      if (!modelMatchesFilter(model, filter)) return false;
      if (!needle) return true;
      return [
        model.slug,
        model.displayName,
        model.description || "",
        model.provider || "",
        model.family || "",
        ...model.tags,
      ].some((value) => value.toLocaleLowerCase().includes(needle));
    });
  }, [filter, models, search]);

  const modelKeys = models.map((model) => model.slug);
  const visibleModelKeys = filteredModels.map((model) => model.slug);
  const canReorder = isAdminMode && !isSessionLoading && isServiceReady && !isModelOperationPending;
  const modelOrder = useListReorder(visibleModelKeys, !canReorder, (source, target) => {
    const slugs = moveVisibleItemOrder(modelKeys, visibleModelKeys, source, target);
    if (slugs.every((slug, index) => slug === modelKeys[index])) return;
    void reorderModels({ slugs, expectedSlugs: modelKeys });
  });

  const editingModel = useMemo(
    () => models.find((model) => model.slug === editingSlug) || null,
    [editingSlug, models],
  );
  const nextSortOrder = useMemo(
    () => models.reduce((largest, model) => Math.max(largest, model.sortOrder), 0) + 10,
    [models],
  );
  const selectedVisibleCount = filteredModels.filter((model) =>
    selectedSlugs.includes(model.slug),
  ).length;
  const allVisibleSelected =
    filteredModels.length > 0 && selectedVisibleCount === filteredModels.length;

  const openNewModel = () => {
    setEditingSlug(null);
    setEditorOpen(true);
  };

  const applyCurrentModels = () => {
    const status = codexModeStatus.status;
    if (!status || !canApplyModels) return;
    const modelSlugs =
      selectedSlugs.length > 0
        ? [...selectedSlugs]
        : models.map((model) => model.slug);
    if (modelSlugs.length === 0) return;
    void applyModels({
      codexHome: status.codexHome,
      modelSlugs,
    });
  };

  const openEditor = (slug: string) => {
    setEditingSlug(slug);
    setEditorOpen(true);
  };

  const updateSelectedModelStates = async (target: ModelStateTarget) => {
    const targets = [...selectedSlugs];
    try {
      const result = await updateModelStates({ slugs: targets, ...target });
      const processed = new Set(result.map((model) => model.slug));
      setSelectedSlugs((current) =>
        current.filter((slug) => !processed.has(slug)),
      );
    } catch {
      // The mutation already reports the normalized error and keeps selections.
    }
  };

  const confirmDeleteDescription = useMemo(() => {
    if (deleteSlugs.length === 0) return "";
    if (deleteSlugs.length === 1) {
      return t(
        "确定要从本地网关目录永久删除模型 {slug} 吗？此操作不影响直接连接 OpenAI 或使用官方目录的账号池。",
        { slug: deleteSlugs[0] },
      );
    }
    return t(
      "确定要从本地网关目录永久删除这 {count} 个模型吗？此操作不影响直接连接 OpenAI 或使用官方目录的账号池。",
      { count: deleteSlugs.length },
    );
  }, [deleteSlugs, t]);

  return (
    <>
      <PageWorkspace>
        <PageHeader
          title={isAdminMode ? t("模型与路由") : t("可用模型")}
          description={t("配置 CodexManager 本地网关目录中的模型、价格、路由和指令策略。")}
          actions={
            <>
              {isAdminMode ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!isServiceReady || isModelOperationPending}
                  onClick={() => void syncPrices(selectedSlugs)}
                >
                  {isSyncingPrices ? (
                    <RefreshCw className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <CircleDollarSign className="mr-1.5 h-4 w-4" />
                  )}
                  {isSyncingPrices
                    ? t("正在同步价格...")
                    : selectedSlugs.length > 0
                      ? `${t("同步价格")} (${selectedSlugs.length})`
                      : t("同步价格")}
                </Button>
              ) : null}
              {isAdminMode ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !canApplyModels ||
                    isModelMutationPending
                  }
                  onClick={applyCurrentModels}
                >
                  <RefreshCw
                    className={`mr-1.5 h-4 w-4 ${isApplyingModels ? "animate-spin" : ""}`}
                  />
                  {isApplyingModels
                    ? t("正在应用...")
                    : selectedSlugs.length > 0
                      ? `${t("应用模型")} (${selectedSlugs.length})`
                      : t("应用模型")}
                </Button>
              ) : null}
              {isAdminMode ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isModelOperationPending}
                  onClick={() => setImportOpen(true)}
                >
                  <FileJson className="mr-1.5 h-4 w-4" />
                  {t("导入到本地网关目录")}
                </Button>
              ) : null}
              {isAdminMode ? (
                <Button
                  size="sm"
                  disabled={!isServiceReady || isModelOperationPending}
                  onClick={openNewModel}
                >
                  <Plus className="mr-1.5 h-4 w-4" />
                  {t("新增网关自定义模型")}
                </Button>
              ) : null}
            </>
          }
        />

        {isAdminMode ? (
          <Card className="glass-card">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Cable className="h-4 w-4 text-primary" />
                  {t("Codex 配置的模型来源")}
                </CardTitle>
                <CardDescription className="mt-1">
                  {catalogImpactDescription}
                </CardDescription>
              </div>
              <Badge
                variant={isLocalCatalogActive ? "default" : "secondary"}
              >
                {t("本地目录")}：{localCatalogEffect}
              </Badge>
            </CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <CatalogStatusFact label={t("接入方式")} value={currentConnection} />
              <CatalogStatusFact label={t("请求路由")} value={currentRoute} />
              <CatalogStatusFact label={t("模型来源")} value={currentCatalog} />
              <CatalogStatusFact
                label={t("本地目录是否影响当前 Codex")}
                value={localCatalogEffect}
              />
            </CardContent>
          </Card>
        ) : null}

        <section className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
          <MetricCard title={t("总数")} value={stats.total} icon={Database} tone="blue" />
          <MetricCard title={t("已启用")} value={stats.enabled} icon={Boxes} tone="emerald" />
          <MetricCard title={t("内置模型")} value={stats.builtin} icon={Database} tone="violet" />
          <MetricCard title={t("自定义模型")} value={stats.custom} icon={Plus} tone="slate" />
          <MetricCard title={t("价格缺失")} value={stats.priceMissing} icon={CircleDollarSign} tone="amber" />
          <MetricCard title={t("路由缺失")} value={stats.missingRoute} icon={GitBranch} tone="rose" />
        </section>

        <Card className="glass-card overflow-hidden py-0">
          <CardHeader className="border-b border-border/50 px-4 py-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle>{t("本地网关模型目录")}</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("显示来源、启用状态、价格状态、指令模式和路由状态。")}
                  {isAdminMode ? (
                    <>
                      <span className="mt-0.5 block text-primary/80">
                        {t("未勾选模型时会应用全部模型；勾选后仅应用所选模型。批量操作仍需先勾选模型。")}
                      </span>
                      <span className="mt-0.5 block text-primary/80">
                        {t("未勾选时同步全部模型并保留自定义价格；勾选的模型会用外部价格覆盖自定义价格。")}
                      </span>
                      <span className="mt-0.5 block text-muted-foreground">
                        {t("拖动顺序列或点击箭头调整模型顺序，自动保存；筛选时只调整当前显示的模型。")}
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <div className="relative min-w-[220px] flex-1 lg:max-w-[320px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("搜索模型")}
                    className="h-9 pl-9"
                  />
                </div>
                <Select
                  value={filter}
                  onValueChange={(value) => setFilter((value || "all") as ModelFilter)}
                >
                  <SelectTrigger
                    aria-label={t("筛选模型")}
                    className="h-9 w-[160px]"
                  >
                    <SelectValue>
                      {(value) =>
                        modelFilterLabel((value || "all") as ModelFilter, t)
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent><SelectGroup>
                    {(Object.keys(MODEL_FILTER_LABELS) as ModelFilter[]).map((option) => (
                      <SelectItem key={option} value={option}>
                        {modelFilterLabel(option, t)}
                      </SelectItem>
                    ))}
                  </SelectGroup></SelectContent>
                </Select>
                {isAdminMode ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        isModelOperationPending || selectedSlugs.length === 0
                      }
                      onClick={() => setBatchRoutesOpen(true)}
                    >
                      <GitBranch className="mr-1.5 h-4 w-4" />
                      {t("批量分配路由")} ({selectedSlugs.length})
                    </Button>
                    <BatchModelStateDropdown
                      selectedCount={selectedSlugs.length}
                      disabled={
                        isModelOperationPending || selectedSlugs.length === 0
                      }
                      isUpdating={isBatchUpdatingModelState}
                      onStateChange={updateSelectedModelStates}
                    />
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={
                        isModelOperationPending || selectedSlugs.length === 0
                      }
                      onClick={() => setDeleteSlugs(selectedSlugs)}
                    >
                      <Trash2 className="mr-1.5 h-4 w-4" />
                      {t("批量删除模型")} ({selectedSlugs.length})
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {!isServiceReady ? (
              <Empty className="min-h-64">
                <EmptyHeader><EmptyTitle>{t("服务未连接，模型目录暂不可用。")}</EmptyTitle></EmptyHeader>
              </Empty>
            ) : isLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-12 w-full" />
                ))}
              </div>
            ) : filteredModels.length === 0 ? (
              <Empty className="min-h-64">
                <EmptyHeader><EmptyTitle>{t("没有符合条件的模型。")}</EmptyTitle></EmptyHeader>
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {isAdminMode ? (
                        <TableHead className="w-10">
                          <Checkbox
                            aria-label={t("选择全部模型")}
                            disabled={isModelOperationPending}
                            checked={allVisibleSelected}
                            indeterminate={selectedVisibleCount > 0 && !allVisibleSelected}
                            onCheckedChange={(checked) => {
                              const visibleSlugs = filteredModels.map((model) => model.slug);
                              setSelectedSlugs((current) =>
                                checked === true
                                  ? Array.from(new Set([...current, ...visibleSlugs]))
                                  : current.filter((slug) => !visibleSlugs.includes(slug)),
                              );
                            }}
                          />
                        </TableHead>
                      ) : null}
                      <TableHead className="w-28">{t("顺序")}</TableHead>
                      <TableHead>{t("模型")}</TableHead>
                      <TableHead>{t("来源")}</TableHead>
                      <TableHead className="min-w-[132px]">{t("状态")}</TableHead>
                      <TableHead>{t("价格")}</TableHead>
                      <TableHead>{t("指令")}</TableHead>
                      <TableHead>{t("路由")}</TableHead>
                      {isAdminMode ? <TableHead className="table-sticky-action-head w-24 text-right">{t("操作")}</TableHead> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredModels.map((model, index) => {
                      const routeCount = enabledRouteCount(model);
                      const description = modelDescription(model, t);
                      return (
                        <TableRow
                          key={model.id || model.slug}
                          data-model-slug={model.slug}
                          {...modelOrder.rowProps(model.slug)}
                          className="data-[drop-target=true]:bg-accent data-[drop-target=true]:outline data-[drop-target=true]:outline-primary"
                        >
                          {isAdminMode ? (
                            <TableCell>
                              <Checkbox
                                aria-label={t("选择模型 {slug}", { slug: model.slug })}
                                disabled={isModelOperationPending}
                                checked={selectedSlugs.includes(model.slug)}
                                onCheckedChange={(checked) =>
                                  setSelectedSlugs((current) =>
                                    checked === true
                                      ? Array.from(new Set([...current, model.slug]))
                                      : current.filter((slug) => slug !== model.slug),
                                  )
                                }
                              />
                            </TableCell>
                          ) : null}
                          <TableCell>
                            {isAdminMode && !isSessionLoading ? (
                              <OrderControls
                                position={index + 1}
                                label={t("移动模型 {slug}", { slug: model.slug })}
                                disabled={!canReorder}
                                first={index === 0}
                                last={index === filteredModels.length - 1}
                                handleProps={modelOrder.handleProps(model.slug)}
                                onMove={(offset) => modelOrder.moveBy(model.slug, offset)}
                              />
                            ) : <span className="font-mono text-xs">{index + 1}</span>}
                          </TableCell>
                          <TableCell className="min-w-[240px]">
                            <div className="font-medium">{model.displayName}</div>
                            <div className="font-mono text-xs text-muted-foreground">{model.slug}</div>
                            {description ? <div className="mt-1 max-w-[360px] truncate text-xs text-muted-foreground">{description}</div> : null}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              <Badge variant={model.origin === "builtin" ? "secondary" : "outline"}>{model.origin === "builtin" ? t("内置") : t("自定义")}</Badge>
                              {model.resolvedCapabilities?.inputModalities.length === 1 && model.resolvedCapabilities.inputModalities[0] === "text" ? (
                                <Badge variant="outline">{t("仅文本")}</Badge>
                              ) : null}
                              {model.visibility === "hide" ? <Badge variant="outline"><EyeOff className="mr-1 h-3 w-3" />{t("隐藏")}</Badge> : null}
                            </div>
                          </TableCell>
                          <TableCell>
                            {isAdminMode ? (
                              <ModelStateDropdown
                                model={model}
                                disabled={!isServiceReady || isModelOperationPending}
                                isUpdating={
                                  isUpdatingModelState &&
                                  updatingModelStateSlug === model.slug
                                }
                                onStateChange={(target) =>
                                  void updateModelState({
                                    model,
                                    ...target,
                                  })
                                }
                              />
                            ) : (
                              <Badge variant={model.enabled ? "default" : "outline"}>{model.enabled ? t("已启用") : t("已禁用")}</Badge>
                            )}
                          </TableCell>
                          <TableCell><PriceBadge model={model} /></TableCell>
                          <TableCell><Badge variant="outline">{instructionsModeLabel(model.instructionsMode, t)}</Badge></TableCell>
                          <TableCell>
                            {routeCount > 0 ? (
                              <div className="space-y-1">
                                <Badge variant="secondary">{t("{count} 条路由", { count: routeCount })}</Badge>
                                <div className="max-w-[220px] truncate text-xs text-muted-foreground">
                                  {model.routes.filter((route) => route.enabled).map((route) => routeSourceLabel(route.sourceKind, route.sourceId, t)).join("，")}
                                </div>
                              </div>
                            ) : (
                              <Badge variant="destructive">{t("路由缺失")}</Badge>
                            )}
                          </TableCell>
                          {isAdminMode ? (
                            <TableCell className="table-sticky-action-cell">
                              <div className="flex justify-end gap-1">
                                <Button type="button" variant="ghost" size="icon" disabled={isModelOperationPending} aria-label={t("编辑模型 {slug}", { slug: model.slug })} onClick={() => openEditor(model.slug)}>
                                  <PencilLine className="h-4 w-4" />
                                </Button>
                                <Button type="button" variant="ghost" size="icon" disabled={isModelOperationPending} aria-label={t("从本地网关目录删除模型 {slug}", { slug: model.slug })} onClick={() => setDeleteSlugs([model.slug])}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </PageWorkspace>

      {isAdminMode && editorOpen ? (
        <ModelCatalogModal
          open
          onOpenChange={setEditorOpen}
          model={editingModel}
          nextSortOrder={nextSortOrder}
          aggregateApis={aggregateApis}
          isSaving={isSaving}
          onSave={saveModel}
        />
      ) : null}

      {isAdminMode && batchRoutesOpen ? (
        <BatchModelRoutesModal
          open
          onOpenChange={setBatchRoutesOpen}
          selectedSlugs={selectedSlugs}
          aggregateApis={aggregateApis}
          isSaving={isAssigningRoutes}
          onApply={async (input: ManagedModelBatchRouteAssignmentV2) => {
            const result = await assignModelRoutes(input);
            if (result && result.failed.length === 0) setSelectedSlugs([]);
            return result;
          }}
        />
      ) : null}

      {isAdminMode ? (
        <ModelImportModal
          open={importOpen}
          onOpenChange={setImportOpen}
          isWorking={isImporting}
          onPreview={previewImport}
          onCommit={commitImport}
        />
      ) : null}

      {isAdminMode ? (
        <ConfirmDialog
          open={deleteSlugs.length > 0}
          onOpenChange={(open) => {
            if (!open) setDeleteSlugs([]);
          }}
          title={deleteSlugs.length > 1 ? t("从本地网关目录批量删除模型") : t("从本地网关目录删除模型")}
          description={confirmDeleteDescription}
          confirmText={isDeleting ? t("处理中...") : t("删除")}
          confirmVariant="destructive"
          onConfirm={async () => {
            const targets = [...deleteSlugs];
            if (targets.length === 1) {
              const succeeded = await deleteModel(targets[0]);
              if (succeeded) {
                setSelectedSlugs((current) => current.filter((slug) => slug !== targets[0]));
              }
              return succeeded;
            }
            const result = await deleteModels(targets);
            const processed = new Set(result.deleted);
            setSelectedSlugs((current) =>
              current.filter((slug) => !processed.has(slug)),
            );
            if (result.failed.length > 0) {
              setDeleteSlugs(result.failed.map((item) => item.slug));
              return false;
            }
            return processed.size > 0;
          }}
        />
      ) : null}
    </>
  );
}
