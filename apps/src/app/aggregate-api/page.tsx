"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Database,
  Eye,
  EyeOff,
  Gauge,
  Link as LinkIcon,
  PencilLine,
  Plus,
  ScrollText,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader, MetricCard, PageWorkspace } from "@/components/layout/page-workspace";
import { AggregateApiModal } from "@/components/modals/aggregate-api-modal";
import { AggregateApiModelAssociationModal } from "@/components/modals/aggregate-api-model-association-modal";
import { SourceModelSyncControl, SourceModelSyncDialog } from "@/components/source-model-sync";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAggregateApiConnectionTests } from "@/hooks/useAggregateApiConnectionTests";
import { useDeferredDesktopActivation } from "@/hooks/useDeferredDesktopActivation";
import { useDesktopPageActive } from "@/hooks/useDesktopPageActive";
import { usePageTransitionReady } from "@/hooks/usePageTransitionReady";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import { useSourceModelSync } from "@/hooks/useSourceModelSync";
import { isAdminRole, resolveSessionRole, useAppSession } from "@/hooks/useAppSession";
import { accountClient } from "@/lib/api/account-client";
import { CODEX_PROFILE_CANDIDATES_QUERY_KEY } from "@/lib/api/codex-profile-client";
import {
  buildAggregateApiListQueryKey,
  buildApiKeyListQueryKey,
  buildManagedModelListQueryKey,
  buildManagedModelSelectorQueryKey,
  normalizeQueryServiceAddress,
} from "@/lib/api/account-query-keys";
import {
  aggregateApiProviderMatchesFilter,
  aggregateApiStatusMatchesFilter,
} from "@/lib/aggregate-api-provider";
import { useI18n } from "@/lib/i18n/provider";
import { useAppStore } from "@/lib/store/useAppStore";
import { copyTextToClipboard } from "@/lib/utils/clipboard";
import { formatTsFromSeconds } from "@/lib/utils/usage";
import type {
  AggregateApi,
  AggregateApiBalanceSnapshot,
  AggregateApiSecretResult,
  AggregateApiFetchedModel,
} from "@/types/api-key";
import { ConnectionTest } from "./connection-test";

const PROVIDER_LABELS: Record<string, string> = {
  codex: "Codex",
  claude: "Claude",
  gemini: "Gemini",
  compatible: "Codex + Claude",
};

function parseBalanceSnapshot(api: AggregateApi): AggregateApiBalanceSnapshot | null {
  const raw = String(api.lastBalanceJson || "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AggregateApiBalanceSnapshot>;
    return {
      isValid: parsed.isValid ?? true,
      invalidMessage: parsed.invalidMessage ?? null,
      remaining: typeof parsed.remaining === "number" ? parsed.remaining : null,
      unit: typeof parsed.unit === "string" ? parsed.unit : null,
      planName: typeof parsed.planName === "string" ? parsed.planName : null,
      total: typeof parsed.total === "number" ? parsed.total : null,
      used: typeof parsed.used === "number" ? parsed.used : null,
      extra:
        parsed.extra && typeof parsed.extra === "object"
          ? (parsed.extra as Record<string, unknown>)
          : null,
    };
  } catch {
    return null;
  }
}

function formatBalance(snapshot: AggregateApiBalanceSnapshot | null): string {
  if (!snapshot || typeof snapshot.remaining !== "number") return "-";
  const value = Number.isInteger(snapshot.remaining)
    ? String(snapshot.remaining)
    : snapshot.remaining.toFixed(2);
  const unit = String(snapshot.unit || "").trim();
  return unit.toUpperCase() === "USD" ? `$${value}` : unit ? `${value} ${unit}` : value;
}

function secretPreview(secret: AggregateApiSecretResult): string {
  if (secret.authType === "userpass") {
    return `${secret.username || ""}:${secret.password || ""}`;
  }
  return secret.key;
}

export default function AggregateApiPage() {
  const { t } = useI18n();
  const statusFilterItems = [
    { value: "all", label: t("全部状态") },
    { value: "active", label: t("已启用") },
    { value: "disabled", label: t("已禁用") },
  ];
  const providerFilterItems = [
    { value: "all", label: t("全部类型") },
    { value: "codex", label: "Codex" },
    { value: "claude", label: "Claude" },
    { value: "gemini", label: "Gemini" },
    { value: "compatible", label: t("通用兼容（Codex + Claude）") },
  ];
  const queryClient = useQueryClient();
  const serviceStatus = useAppStore((state) => state.serviceStatus);
  const serviceAddr = normalizeQueryServiceAddress(serviceStatus.addr);
  const aggregateApiListQueryKey = buildAggregateApiListQueryKey(serviceAddr);
  const apiKeyListQueryKey = buildApiKeyListQueryKey(serviceAddr);
  const managedModelListQueryKey = buildManagedModelListQueryKey(serviceAddr, true);
  const managedModelPublicListQueryKey = buildManagedModelListQueryKey(
    serviceAddr,
    false,
  );
  const managedModelSelectorQueryKey =
    buildManagedModelSelectorQueryKey(serviceAddr);
  const startupSnapshotQueryKey = ["startup-snapshot", serviceAddr] as const;
  const { canAccessManagementRpc, isDesktopRuntime } = useRuntimeCapabilities();
  const { data: session, isLoading: isSessionLoading } = useAppSession();
  const role = resolveSessionRole(session, isSessionLoading, isDesktopRuntime);
  const canManageModelSync = isDesktopRuntime || (!isSessionLoading && isAdminRole(role));
  const isServiceReady = canAccessManagementRpc && serviceStatus.connected;
  const isPageActive = useDesktopPageActive("/aggregate-api/");
  const isQueryEnabled = useDeferredDesktopActivation(
    isServiceReady && isPageActive,
  );
  const modelSync = useSourceModelSync({
    sourceKind: "aggregate_api",
    serviceAddr,
    enabled: isQueryEnabled && canManageModelSync,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [revealedSecrets, setRevealedSecrets] = useState<
    Record<string, AggregateApiSecretResult>
  >({});
  const [loadingSecretId, setLoadingSecretId] = useState<string | null>(null);
  const connectionTests = useAggregateApiConnectionTests(serviceAddr, isServiceReady);
  const [refreshingBalanceId, setRefreshingBalanceId] = useState<string | null>(
    null,
  );
  const [togglingApiId, setTogglingApiId] = useState<string | null>(null);
  const [associationApiId, setAssociationApiId] = useState<string | null>(null);
  const [associationItems, setAssociationItems] = useState<AggregateApiFetchedModel[]>([]);
  const [fetchingModelsApiId, setFetchingModelsApiId] = useState<string | null>(null);
  const [associatingModels, setAssociatingModels] = useState(false);
  const canFetchModels = isServiceReady && canManageModelSync && fetchingModelsApiId === null;

  const { data: aggregateApis = [], isLoading } = useQuery({
    queryKey: aggregateApiListQueryKey,
    queryFn: () => accountClient.listAggregateApis(serviceAddr),
    enabled: isQueryEnabled,
    staleTime: 60_000,
    retry: 1,
  });
  usePageTransitionReady("/aggregate-api/", !isServiceReady || !isLoading);

  useEffect(() => {
    if (isPageActive) return;
    const frameId = window.requestAnimationFrame(() => {
      setModalOpen(false);
      setAssociationApiId(null);
      setAssociationItems([]);
      setEditingId(null);
      setDeleteId(null);
      setRevealedSecrets({});
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [isPageActive]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setModalOpen(false);
      setAssociationApiId(null);
      setAssociationItems([]);
      setEditingId(null);
      setDeleteId(null);
      setRevealedSecrets({});
    });
    return () => {
      active = false;
    };
  }, [serviceAddr]);

  const editingApi = useMemo(
    () => aggregateApis.find((api) => api.id === editingId) || null,
    [aggregateApis, editingId],
  );
  const filteredApis = useMemo(
    () =>
      aggregateApis.filter(
        (api) =>
          aggregateApiProviderMatchesFilter(api.providerType, providerFilter) &&
          aggregateApiStatusMatchesFilter(api.status, statusFilter),
      ),
    [aggregateApis, providerFilter, statusFilter],
  );
  const defaultCreateSort = useMemo(
    () =>
      aggregateApis.reduce(
        (largest, api) => Math.max(largest, Number(api.sort) || 0),
        0,
      ) + 5,
    [aggregateApis],
  );
  const activeCount = aggregateApis.filter((api) => api.status === "active").length;
  const routedCount = aggregateApis.filter((api) => api.modelSlugs.length > 0).length;
  const failedCount = aggregateApis.filter((api) => {
    const { status } = connectionTests.feedbackFor(api);
    return status === "failed" || status === "request-error";
  }).length;

  const deleteMutation = useMutation({
    mutationFn: (apiId: string) =>
      accountClient.deleteAggregateApi(apiId, serviceAddr),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: aggregateApiListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelPublicListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelSelectorQueryKey }),
        queryClient.invalidateQueries({ queryKey: apiKeyListQueryKey }),
        queryClient.invalidateQueries({ queryKey: startupSnapshotQueryKey }),
        queryClient.invalidateQueries({
          queryKey: CODEX_PROFILE_CANDIDATES_QUERY_KEY,
        }),
      ]);
      toast.success(t("聚合 API 已删除"));
    },
    onError: (error: unknown) => {
      toast.error(`${t("删除失败")}: ${error instanceof Error ? error.message : String(error)}`);
    },
  });

  const balanceMutation = useMutation({
    mutationFn: (apiId: string) =>
      accountClient.refreshAggregateApiBalance(apiId, serviceAddr),
    onMutate: (apiId) => setRefreshingBalanceId(apiId),
    onSuccess: (result) => {
      if (result.ok) toast.success(t("余额已刷新"));
      else toast.error(result.message || t("余额查询失败"));
    },
    onSettled: async (_result, _error, apiId) => {
      setRefreshingBalanceId((current) => (current === apiId ? null : current));
      await queryClient.invalidateQueries({ queryKey: aggregateApiListQueryKey });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ api, enabled }: { api: AggregateApi; enabled: boolean }) =>
      accountClient.updateAggregateApi(api.id, {
        supplierName: api.supplierName || api.url,
        status: enabled ? "active" : "disabled",
      }, serviceAddr),
    onMutate: ({ api }) => setTogglingApiId(api.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: aggregateApiListQueryKey }),
        queryClient.invalidateQueries({ queryKey: apiKeyListQueryKey }),
        queryClient.invalidateQueries({ queryKey: startupSnapshotQueryKey }),
        queryClient.invalidateQueries({
          queryKey: CODEX_PROFILE_CANDIDATES_QUERY_KEY,
        }),
      ]);
      toast.success(t("状态已更新"));
    },
    onError: (error: unknown) => {
      toast.error(`${t("更新状态失败")}: ${error instanceof Error ? error.message : String(error)}`);
    },
    onSettled: () => setTogglingApiId(null),
  });

  const toggleSecret = async (apiId: string) => {
    if (revealedSecrets[apiId]) {
      setRevealedSecrets((current) => {
        const next = { ...current };
        delete next[apiId];
        return next;
      });
      return;
    }
    setLoadingSecretId(apiId);
    try {
      const secret = await accountClient.readAggregateApiSecret(apiId, serviceAddr);
      setRevealedSecrets((current) => ({ ...current, [apiId]: secret }));
    } catch (error) {
      toast.error(`${t("读取密钥失败")}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setLoadingSecretId(null);
    }
  };

  const associationApi = associationApiId
    ? aggregateApis.find((api) => api.id === associationApiId) || null
    : null;

  const openAssociation = async (apiId: string) => {
    if (!canFetchModels) return;
    setFetchingModelsApiId(apiId);
    try {
      const result = await accountClient.fetchAggregateApiModels(apiId, serviceAddr);
      if (normalizeQueryServiceAddress(useAppStore.getState().serviceStatus.addr) !== serviceAddr) return;
      setAssociationApiId(apiId);
      setAssociationItems(result.items);
    } catch {
      toast.error(t("拉取模型失败，请检查来源的授权和连接。"));
    } finally {
      setFetchingModelsApiId(null);
    }
  };

  const associateModels = async (upstreamModels: string[]) => {
    if (!associationApiId) return;
    setAssociatingModels(true);
    try {
      const selectedSet = new Set(upstreamModels);
      const displayNames = Object.fromEntries(
        associationItems
          .filter((item) => selectedSet.has(item.upstreamModel) && item.displayName)
          .map((item) => [item.upstreamModel, item.displayName as string]),
      );
      const modelMetadata = Object.fromEntries(
        associationItems
          .filter((item) => selectedSet.has(item.upstreamModel) && item.metadata)
          .map((item) => [item.upstreamModel, item.metadata as Record<string, unknown>]),
      );
      const result = await accountClient.associateAggregateApiModels(
        associationApiId,
        upstreamModels,
        displayNames,
        serviceAddr,
        modelMetadata,
      );
      if (associationApi && result.addedRoutes.length) connectionTests.routesAdded(associationApi);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: aggregateApiListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelPublicListQueryKey }),
        queryClient.invalidateQueries({ queryKey: managedModelSelectorQueryKey }),
        queryClient.invalidateQueries({ queryKey: startupSnapshotQueryKey }),
        queryClient.invalidateQueries({ queryKey: apiKeyListQueryKey }),
      ]);
      toast.success(t("关联完成：新增模型 {created}，追加 route {added}，未变更 {unchanged}", {
        created: result.createdModels.length,
        added: result.addedRoutes.length,
        unchanged: result.unchangedRoutes.length,
      }));
      setAssociationApiId(null);
      setAssociationItems([]);
    } catch {
      toast.error(t("关联模型失败"));
    } finally {
      setAssociatingModels(false);
    }
  };

  return (
    <>
      <PageWorkspace>
        <PageHeader
          eyebrow={t("显式路由")}
          title={t("聚合 API")}
          description={t("可手动拉取并选择关联模型，也可为每个连接开启后台同步。")}
          actions={
            <Button
              size="sm"
              disabled={!isServiceReady}
              onClick={() => {
                setEditingId(null);
                setModalOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              {t("新建聚合 API")}
            </Button>
          }
        />

        <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <MetricCard title={t("总数")} value={aggregateApis.length} icon={Database} tone="blue" />
          <MetricCard title={t("已启用")} value={activeCount} icon={ShieldCheck} tone="emerald" />
          <MetricCard title={t("已有模型路由")} value={routedCount} icon={Gauge} tone="violet" />
          <MetricCard title={t("测试失败")} value={failedCount} icon={Unplug} tone="rose" />
        </section>

        <Card className="glass-card overflow-hidden py-0">
          <CardHeader className="border-b border-border/50 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle>{t("上游连接")}</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("可选择已启用路由的上游模型，默认按优先级选择。点击「测试路由」会发送真实请求。")}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Select
                  items={statusFilterItems}
                  value={statusFilter}
                  onValueChange={(value) => setStatusFilter(value || "all")}
                >
                  <SelectTrigger className="h-9 w-[130px]" aria-label={t("状态")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">{t("全部状态")}</SelectItem>
                      <SelectItem value="active">{t("已启用")}</SelectItem>
                      <SelectItem value="disabled">{t("已禁用")}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select
                  items={providerFilterItems}
                  value={providerFilter}
                  onValueChange={(value) => setProviderFilter(value || "all")}
                >
                  <SelectTrigger className="h-9 w-[150px]" aria-label={t("类型")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">{t("全部类型")}</SelectItem>
                      <SelectItem value="codex">Codex</SelectItem>
                      <SelectItem value="claude">Claude</SelectItem>
                      <SelectItem value="gemini">Gemini</SelectItem>
                      <SelectItem value="compatible">
                        {t("通用兼容（Codex + Claude）")}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("供应商")}</TableHead>
                    <TableHead className="w-[84px]">{t("顺序值")}</TableHead>
                    <TableHead>{t("类型")}</TableHead>
                    <TableHead>{t("密钥")}</TableHead>
                    <TableHead>{t("模型路由")}</TableHead>
                    <TableHead>{t("余额")}</TableHead>
                    <TableHead>{t("连通性")}</TableHead>
                    <TableHead>{t("启用")}</TableHead>
                    <TableHead className="table-sticky-action-head w-[188px] min-w-[188px] text-right">{t("操作")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    Array.from({ length: 4 }).map((_, index) => (
                      <TableRow key={index}>
                        {Array.from({ length: 9 }).map((__, cell) => (
                          <TableCell key={cell}><Skeleton className="h-7 w-full" /></TableCell>
                        ))}
                      </TableRow>
                    ))
                  ) : filteredApis.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="h-48 text-center text-muted-foreground">
                        {aggregateApis.length === 0
                          ? t("暂无聚合 API，点击右上角新建")
                          : t("没有匹配当前筛选的聚合 API")}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredApis.map((api) => {
                      const revealed = revealedSecrets[api.id];
                      const balance = parseBalanceSnapshot(api);
                      const feedback = connectionTests.feedbackFor(api);
                      return (
                        <TableRow key={api.id}>
                          <TableCell className="min-w-[240px]">
                            <div className="font-medium">{api.supplierName || api.id}</div>
                            <div className="max-w-[360px] truncate font-mono text-[11px] text-muted-foreground">{api.url}</div>
                            <div className="mt-1 text-[10px] text-muted-foreground">
                              {t("创建时间")}: {formatTsFromSeconds(api.createdAt, "-")}
                            </div>
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {api.sort}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary">
                              {api.providerType === "compatible"
                                ? t("通用兼容（Codex + Claude）")
                                : PROVIDER_LABELS[api.providerType] || api.providerType}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <code className="max-w-[160px] truncate rounded border bg-muted/40 px-2 py-1 text-[10px]">
                                {revealed ? secretPreview(revealed) : loadingSecretId === api.id ? t("读取中...") : api.id}
                              </code>
                              <Button type="button" variant="ghost" size="icon" aria-label={revealed ? t("隐藏密钥") : t("显示密钥")} onClick={() => void toggleSecret(api.id)}>
                                {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              </Button>
                              {revealed ? (
                                <Button type="button" variant="ghost" size="icon" aria-label={t("复制密钥")} onClick={() => void copyTextToClipboard(secretPreview(revealed)).then(() => toast.success(t("密钥已复制")))}>
                                  <Copy className="h-4 w-4" />
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="max-w-[240px]">
                            {api.modelSlugs.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {api.modelSlugs.slice(0, 3).map((slug) => <Badge key={slug} variant="outline">{slug}</Badge>)}
                                {api.modelSlugs.length > 3 ? <Badge variant="secondary">+{api.modelSlugs.length - 3}</Badge> : null}
                              </div>
                            ) : (
                              <Badge variant="destructive">{t("路由缺失")}</Badge>
                            )}
                            {feedback.status === "missing" && canManageModelSync && (
                              <Button
                                type="button"
                                variant="link"
                                size="xs"
                                disabled={!canFetchModels}
                                onClick={() => void openAssociation(api.id)}
                              >
                                {t("去关联模型")}
                              </Button>
                            )}
                            {canManageModelSync ? (
                              <div className="mt-2">
                                <SourceModelSyncControl
                                  task={modelSync.tasks.get(api.id)}
                                  loading={modelSync.isLoading}
                                  error={Boolean(modelSync.error)}
                                  disabled={!isServiceReady}
                                  onClick={() => modelSync.openSource({ id: api.id, name: api.supplierName || api.id })}
                                />
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-xs">{formatBalance(balance)}</span>
                              {api.balanceQueryEnabled ? (
                                <Button type="button" variant="ghost" size="icon" aria-label={t("刷新余额")} disabled={refreshingBalanceId === api.id} onClick={() => balanceMutation.mutate(api.id)}>
                                  <RefreshCw className={`h-4 w-4 ${refreshingBalanceId === api.id ? "animate-spin" : ""}`} />
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell>
                            <ConnectionTest
                              feedback={feedback}
                              ready={isServiceReady}
                              hasRoutes={api.modelSlugs.length > 0}
                              models={api.probeModels}
                              model={connectionTests.modelFor(api)}
                              onModelChange={(model) => connectionTests.selectModel(api, model)}
                              onTest={() => connectionTests.test(api)}
                            />
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={api.status === "active"}
                              disabled={togglingApiId === api.id}
                              onCheckedChange={(enabled) => toggleMutation.mutate({ api, enabled })}
                            />
                          </TableCell>
                          <TableCell className="table-sticky-action-cell">
                            <div className="flex justify-end gap-1">
                              <Tooltip>
                                <TooltipTrigger
                                  render={<Button type="button" variant="ghost" size="icon" aria-label={t("拉取并关联模型")} disabled={!canFetchModels} onClick={() => void openAssociation(api.id)} />}
                                >
                                  <LinkIcon className={`h-4 w-4 ${fetchingModelsApiId === api.id ? "animate-pulse" : ""}`} />
                                </TooltipTrigger>
                                <TooltipContent>{t("拉取并关联模型")}</TooltipContent>
                              </Tooltip>
                              <Button
                                type="button" variant="ghost" size="icon"
                                title={t("查看该来源的请求日志")}
                                aria-label={t("查看该来源的请求日志")}
                                onClick={() => useAppStore.getState().navigateShellPath("/logs", {
                                  logTarget: { kind: "source_id", id: api.id },
                                })}
                              >
                                <ScrollText className="h-4 w-4" />
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label={t("编辑聚合 API")} onClick={() => { setEditingId(api.id); setModalOpen(true); }}>
                                <PencilLine className="h-4 w-4" />
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label={t("删除聚合 API")} onClick={() => setDeleteId(api.id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </PageWorkspace>

      <AggregateApiModal
        key={serviceAddr || "default"}
        open={modalOpen}
        onOpenChange={setModalOpen}
        aggregateApi={editingApi}
        defaultSort={defaultCreateSort}
        serviceAddr={serviceAddr}
      />

      <AggregateApiModelAssociationModal
        open={Boolean(associationApiId)}
        onOpenChange={(open) => {
          if (!open && !associatingModels) {
            setAssociationApiId(null);
            setAssociationItems([]);
          }
        }}
        aggregateApi={associationApi}
        items={associationItems}
        isSaving={associatingModels}
        onAssociate={associateModels}
      />
      <SourceModelSyncDialog controller={modelSync} />

      <ConfirmDialog
        open={Boolean(deleteId)}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null);
        }}
        title={t("删除聚合 API")}
        description={t("删除连接时会同时删除引用它的模型路由。")}
        confirmText={t("删除")}
        confirmVariant="destructive"
        onConfirm={() => {
          if (!deleteId) return;
          deleteMutation.mutate(deleteId);
          setDeleteId(null);
        }}
      />
    </>
  );
}
