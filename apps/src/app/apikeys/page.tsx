"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DollarSign,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Link2,
  MoreVertical,
  Plus,
  ScrollText,
  Settings2,
  Zap,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ApiKeyModal } from "@/components/modals/api-key-modal";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import {
  MetricCard,
  PageHeader,
  PageWorkspace,
  WorkPanel,
} from "@/components/layout/page-workspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useApiKeys } from "@/hooks/useApiKeys";
import {
  isAdminRole,
  resolveSessionRole,
  useAppSession,
} from "@/hooks/useAppSession";
import { useDesktopPageActive } from "@/hooks/useDesktopPageActive";
import { useDeferredDesktopActivation } from "@/hooks/useDeferredDesktopActivation";
import { usePageTransitionReady } from "@/hooks/usePageTransitionReady";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import { useI18n } from "@/lib/i18n/provider";
import { accountClient } from "@/lib/api/account-client";
import { appClient } from "@/lib/api/app-client";
import {
  buildGeminiGatewayEndpoint,
  buildOpenAiGatewayEndpoint,
  resolveGatewayOrigin,
} from "@/lib/gateway/endpoints";
import { useAppStore } from "@/lib/store/useAppStore";
import { cn } from "@/lib/utils";
import { copyTextToClipboard } from "@/lib/utils/clipboard";
import {
  buildCcSwitchProviderImportUrl,
  buildCcSwitchProviderName,
  normalizeCodexManagerGatewayEndpoint,
} from "@/lib/utils/ccswitch";
import {
  estimateQuotaLimitUsd,
  formatQuotaLimitUsd,
} from "@/lib/utils/api-key-quota";
import { formatLocalMinuteFromSeconds } from "@/lib/utils/time";
import { formatCompactNumber } from "@/lib/utils/usage";
import type { ApiKeyOwner, AppUser } from "@/types";

const ROTATION_STRATEGY_LABELS: Record<string, string> = {
  account_rotation: "账号轮转",
  aggregate_api_rotation: "聚合API轮转",
  hybrid_rotation: "混合轮转（账号优先）",
  hybrid_aggregate_first_rotation: "混合轮转（聚合优先）",
};

function appUserLabel(user: AppUser | null | undefined): string {
  if (!user) return "未分配";
  return user.displayName ? `${user.displayName} (${user.username})` : user.username;
}

function resolveApiKeyOwnerLabel(
  owner: ApiKeyOwner | undefined,
  usersById: Map<string, AppUser>,
  distributionEnabled: boolean,
  t: (value: string) => string,
): string {
  if (!owner) return distributionEnabled ? t("未分配") : t("未启用");
  if (owner.ownerKind === "user") {
    return appUserLabel(owner.ownerUserId ? usersById.get(owner.ownerUserId) : null);
  }
  return owner.projectId ? `${t("项目")} ${owner.projectId}` : t("未分配");
}

/**
 * 函数 `formatUsd`
 *
 * 作者: gaohongshun
 *
 * 时间: 2026-04-02
 *
 * # 参数
 * - value: 参数 value
 *
 * # 返回
 * 返回函数执行结果
 */
function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.max(0, value));
}

/**
 * 函数 `formatCompactTokenAmount`
 *
 * 作者: gaohongshun
 *
 * 时间: 2026-04-02
 *
 * # 参数
 * - value: 参数 value
 *
 * # 返回
 * 返回函数执行结果
 */
function formatCompactTokenAmount(value: number | null | undefined): string {
  const normalized =
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, value)
      : 0;
  if (normalized < 1000) {
    return normalized.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return formatCompactNumber(normalized, "0.00", 2, true);
}

export default function ApiKeysPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { isDesktopRuntime, mode } = useRuntimeCapabilities();
  const { data: session, isLoading: isSessionLoading } = useAppSession();
  const role = resolveSessionRole(session, isSessionLoading, isDesktopRuntime);
  const sessionReady = isDesktopRuntime || !isSessionLoading;
  const isAdminMode = sessionReady && isAdminRole(role);
  const showMemberOwnership = isAdminMode && session?.mode === "accounts";
  const serviceAddr = useAppStore((state) => state.serviceStatus.addr);
  const {
    apiKeys,
    isLoading,
    isModelsLoading,
    isServiceReady,
    deleteApiKey,
    toggleApiKeyStatus,
    readApiKeySecret,
    isToggling,
  } = useApiKeys();
  const isPageActive = useDesktopPageActive("/apikeys/");
  const isUsageQueryEnabled = useDeferredDesktopActivation(isServiceReady);
  usePageTransitionReady(
    "/apikeys/",
    !isServiceReady || (!isLoading && !isModelsLoading),
  );
  const secretAction = useRef<symbol | null>(null);
  const [revealedSecrets, setRevealedSecrets] = useState<{ id?: string; value?: string }>({});
  const [loadingSecretId, setLoadingSecretId] = useState<string | null>(null);
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [deleteKeyId, setDeleteKeyId] = useState<string | null>(null);
  const browserOrigin = useSyncExternalStore(
    () => () => undefined,
    () => mode === "web-gateway" ? window.location.origin : "",
    () => "",
  );
  const { data: accountManagerStatus } = useQuery({
    queryKey: ["account-manager", "status", serviceAddr || null],
    queryFn: () => appClient.getAccountManagerStatus(serviceAddr),
    enabled: isUsageQueryEnabled && isPageActive && showMemberOwnership,
    retry: 1,
  });
  const { data: appUsers = [] } = useQuery<AppUser[]>({
    queryKey: ["account-manager", "users", serviceAddr || null],
    queryFn: () => appClient.listAppUsers(serviceAddr),
    enabled: isUsageQueryEnabled && isPageActive && showMemberOwnership,
    retry: 1,
  });
  const { data: apiKeyOwners = [] } = useQuery<ApiKeyOwner[]>({
    queryKey: ["account-manager", "api-key-owners", serviceAddr || null],
    queryFn: () => appClient.listApiKeyOwners(serviceAddr),
    enabled: isUsageQueryEnabled && isPageActive && showMemberOwnership,
    retry: 1,
  });
  const appUsersById = useMemo(
    () => new Map(appUsers.map((user) => [user.id, user])),
    [appUsers],
  );
  const ownerByKeyId = useMemo(
    () => new Map(apiKeyOwners.map((owner) => [owner.keyId, owner])),
    [apiKeyOwners],
  );
  const distributionEnabled =
    showMemberOwnership && Boolean(accountManagerStatus?.distributionEnabled ?? session?.distributionEnabled);
  const gatewayOrigin = useMemo(
    () =>
      resolveGatewayOrigin({
        browserOrigin,
        runtimeMode: mode,
        serviceAddr,
      }),
    [browserOrigin, mode, serviceAddr],
  );
  const openAiEndpoint = useMemo(
    () => buildOpenAiGatewayEndpoint(gatewayOrigin),
    [gatewayOrigin],
  );
  const nativeProtocolEndpoint = useMemo(
    () => buildGeminiGatewayEndpoint(gatewayOrigin),
    [gatewayOrigin],
  );

  // Clear the previous render's sensitive UI before a new scope can paint.
  const sessionScope = JSON.stringify([role, session?.currentUser?.id, isPageActive, isServiceReady]);
  const [previousScope, setPreviousScope] = useState({ sessionScope, serviceAddr });
  if (previousScope.sessionScope !== sessionScope || previousScope.serviceAddr !== serviceAddr) {
    setPreviousScope({ sessionScope, serviceAddr });
    setRevealedSecrets({});
    setLoadingSecretId(null);
    setApiKeyModalOpen(false);
    setEditingKeyId(null);
    setDeleteKeyId(null);
  }

  const clearSecrets = useCallback(() => {
    secretAction.current = null;
    setRevealedSecrets({});
    setLoadingSecretId(null);
  }, [setRevealedSecrets, setLoadingSecretId]);

  useLayoutEffect(() => {
    return () => { secretAction.current = null; };
  }, [serviceAddr]);

  useLayoutEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) clearSecrets();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", clearSecrets);
    return () => {
      secretAction.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", clearSecrets);
    };
  }, [clearSecrets, sessionScope]);

  useEffect(() => {
    if (!revealedSecrets.id) return;
    const timeout = window.setTimeout(clearSecrets, 30_000);
    return () => window.clearTimeout(timeout);
  }, [clearSecrets, revealedSecrets.id]);

  const editingApiKey = useMemo(
    () => apiKeys.find((item) => item.id === editingKeyId) || null,
    [apiKeys, editingKeyId],
  );
  const handleOwnerSaved = () => queryClient.invalidateQueries({
    queryKey: ["account-manager", "users", serviceAddr || null],
  });
  const { data: usageOverview, isPending: isUsageOverviewLoading } = useQuery({
    queryKey: ["apikey-usage-overview", serviceAddr || null],
    queryFn: async () => {
      const stats = await accountClient.listApiKeyUsageStats(serviceAddr);
      const usageByKey = stats.reduce<Record<string, number>>(
        (result, item) => {
          const keyId = String(item.keyId || "").trim();
          if (!keyId) return result;
          result[keyId] = Math.max(0, item.totalTokens || 0);
          return result;
        },
        {},
      );
      const costByKey = stats.reduce<Record<string, number>>((result, item) => {
        const keyId = String(item.keyId || "").trim();
        if (!keyId) return result;
        result[keyId] = Math.max(0, item.estimatedCostUsd || 0);
        return result;
      }, {});
      const todayUsageByKey = stats.reduce<Record<string, number>>(
        (result, item) => {
          const keyId = String(item.keyId || "").trim();
          if (!keyId) return result;
          result[keyId] = Math.max(0, item.todayTokens || 0);
          return result;
        },
        {},
      );
      const todayCostByKey = stats.reduce<Record<string, number>>(
        (result, item) => {
          const keyId = String(item.keyId || "").trim();
          if (!keyId) return result;
          result[keyId] = Math.max(0, item.todayEstimatedCostUsd || 0);
          return result;
        },
        {},
      );

      const totalTokens = Object.values(usageByKey).reduce(
        (sum, value) => sum + value,
        0,
      );
      const totalCostUsd = stats.reduce(
        (sum, item) => sum + Math.max(0, item.estimatedCostUsd || 0),
        0,
      );
      return {
        usageByKey,
        costByKey,
        todayUsageByKey,
        todayCostByKey,
        totalTokens,
        totalCostUsd,
      };
    },
    enabled: isUsageQueryEnabled && isPageActive,
    retry: 1,
  });
  const usageByKey = usageOverview?.usageByKey || {};
  const costByKey = usageOverview?.costByKey || {};
  const todayUsageByKey = usageOverview?.todayUsageByKey || {};
  const todayCostByKey = usageOverview?.todayCostByKey || {};
  const showOverviewLoading =
    isServiceReady && isPageActive && isUsageOverviewLoading;

  /**
   * 函数 `openCreateModal`
   *
   * 作者: gaohongshun
   *
   * 时间: 2026-04-02
   *
   * # 参数
   * 无
   *
   * # 返回
   * 返回函数执行结果
   */
  const openCreateModal = () => {
    setEditingKeyId(null);
    clearSecrets();
    setApiKeyModalOpen(true);
  };

  /**
   * 函数 `openEditModal`
   *
   * 作者: gaohongshun
   *
   * 时间: 2026-04-02
   *
   * # 参数
   * - id: 参数 id
   *
   * # 返回
   * 返回函数执行结果
   */
  const openEditModal = (id: string) => {
    setEditingKeyId(id);
    clearSecrets();
    setApiKeyModalOpen(true);
  };

  // Fetch just in time. Only an explicit reveal may place a secret in React
  // state; copies and imports never reveal it, even when their action fails.
  const runSecretAction = async (
    key: (typeof apiKeys)[number],
    action: "reveal" | "copy" | "import",
  ) => {
    if (!isServiceReady || !sessionReady || !isPageActive || document.hidden || secretAction.current) return;
    const token = Symbol();
    secretAction.current = token;
    setRevealedSecrets({});
    setLoadingSecretId(key.id);
    try {
      let secret: string;
      try {
        secret = await readApiKeySecret(key.id);
      } catch {
        if (secretAction.current === token) toast.error(t("读取密钥失败"));
        return;
      }
      if (secretAction.current !== token || document.hidden) return;
      if (!secret) {
        toast.error(t("读取密钥失败"));
        return;
      }
      if (action === "reveal") {
        setRevealedSecrets({ id: key.id, value: secret });
        return;
      }
      if (action === "copy") {
        await copyTextToClipboard(secret);
        if (secretAction.current === token) toast.success(t("密钥已复制"));
        return;
      }
      const importUrl = buildCcSwitchProviderImportUrl({
        app: "codex",
        name: buildCcSwitchProviderName(key.name, key.id),
        endpoint: normalizeCodexManagerGatewayEndpoint(serviceAddr, {
          preferPublicOrigin: mode === "web-gateway",
          publicOrigin:
            typeof window === "undefined" ? null : window.location.origin,
        }),
        apiKey: secret,
        model: key.model || key.modelSlug || null,
        notes: "Imported from CodexManager",
        enabled: true,
      });
      await appClient.openExternalUrl(importUrl);
      if (secretAction.current === token) toast.success(t("已唤起 ccswitch，请在确认窗口完成导入"));
    } catch {
      // Native errors can echo the entire import URL (including the secret).
      if (secretAction.current === token) {
        toast.error(action === "copy" ? t("复制失败") : t("唤起 ccswitch 失败"));
      }
    } finally {
      if (secretAction.current === token) {
        secretAction.current = null;
        setLoadingSecretId(null);
      }
    }
  };
  const secretActionDisabled = !isServiceReady || !sessionReady || loadingSecretId !== null;

  const copyEndpoint = async (endpoint: string) => {
    try {
      await copyTextToClipboard(endpoint);
      toast.success(t("端点已复制"));
    } catch {
      toast.error(t("复制失败"));
    }
  };

  /**
   * 函数 `handleDelete`
   *
   * 作者: gaohongshun
   *
   * 时间: 2026-04-02
   *
   * # 参数
   * - id: 参数 id
   *
   * # 返回
   * 返回函数执行结果
   */
  const handleDelete = (id: string) => {
    clearSecrets();
    setDeleteKeyId(id);
  };

  return (
    <PageWorkspace>
      {!isServiceReady ? (
        <Card className="glass-card mission-panel shadow-sm">
          <CardContent className="pt-6 text-sm text-muted-foreground">
            {t("服务未连接")}
          </CardContent>
        </Card>
      ) : null}

      <PageHeader
        eyebrow={t("Gateway access")}
        title={t("平台密钥")}
        description={t("创建和管理网关调用所需的访问令牌")}
        meta={
          <>
            <Badge variant="secondary" className="rounded-md px-2.5">
              {t("共 {count} 条", { count: apiKeys.length })}
            </Badge>
            <Badge variant="secondary" className="rounded-md px-2.5">
              {isAdminMode ? t("管理员视图") : t("成员视图")}
            </Badge>
          </>
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    className="glass-card mission-panel h-9 gap-2 rounded-md px-3 shadow-sm"
                    render={<span />}
                    nativeButton={false}
                  />
                }
                nativeButton={false}
                disabled={!gatewayOrigin}
                aria-label={t("复制端点")}
              >
                <Link2 className="h-4 w-4" />
                <span>{t("网关端点")}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-[min(92vw,390px)] rounded-xl border border-border/70 bg-popover/95 p-2 shadow-sm"
              >
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="px-2 py-1 text-[11px] uppercase text-muted-foreground/80">
                    {t("复制调用地址")}
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    className="h-auto cursor-pointer items-start gap-3 rounded-lg p-3"
                    onClick={() => void copyEndpoint(openAiEndpoint)}
                  >
                    <Copy className="mt-0.5 h-4 w-4 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold">
                        {t("复制 OpenAI / Codex 端点")}
                      </span>
                      <code
                        className="mt-1 block truncate font-mono text-[11px] text-muted-foreground"
                        title={openAiEndpoint}
                      >
                        {openAiEndpoint}
                      </code>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="h-auto cursor-pointer items-start gap-3 rounded-lg p-3"
                    onClick={() => void copyEndpoint(nativeProtocolEndpoint)}
                  >
                    <Copy className="mt-0.5 h-4 w-4 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold">
                        {t("复制 Claude Code / Gemini CLI 端点")}
                      </span>
                      <code
                        className="mt-1 block truncate font-mono text-[11px] text-muted-foreground"
                        title={nativeProtocolEndpoint}
                      >
                        {nativeProtocolEndpoint}
                      </code>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              className="h-9 gap-2 shadow-sm shadow-primary/20"
              onClick={openCreateModal}
              disabled={!isServiceReady || !sessionReady}
            >
              <Plus className="h-4 w-4" /> {t("创建密钥")}
            </Button>
          </>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        {isLoading || showOverviewLoading ? (
          <>
            <Skeleton className="h-28 w-full rounded-lg" />
            <Skeleton className="h-28 w-full rounded-lg" />
          </>
        ) : (
          <>
            <MetricCard
              title={t("总使用 Token")}
              value={formatCompactTokenAmount(usageOverview?.totalTokens || 0)}
              icon={Zap}
              tone="amber"
              detail={isAdminMode ? t("按全部平台密钥累计") : t("按我的平台密钥累计")}
            />
            <MetricCard
              title={t("总费用")}
              value={formatUsd(usageOverview?.totalCostUsd || 0)}
              icon={DollarSign}
              tone="emerald"
              detail={isAdminMode ? t("按全部平台密钥累计") : t("按我的平台密钥累计")}
            />
          </>
        )}
      </div>

      <WorkPanel>
        <CardContent className="p-0">
          <Table className="min-w-[1160px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("密钥 / ID")}</TableHead>
                <TableHead>{t("名称")}</TableHead>
                {showMemberOwnership ? <TableHead>{t("归属成员")}</TableHead> : null}
                <TableHead>{t("协议")}</TableHead>
                <TableHead>{t("轮转策略")}</TableHead>
                <TableHead>{t("绑定模型")}</TableHead>
                <TableHead>{t("最近调用")}</TableHead>
                <TableHead>{t("Token / 金额")}</TableHead>
                <TableHead>{t("状态")}</TableHead>
                <TableHead className="table-sticky-action-head w-[168px] min-w-[168px] text-center">
                  {t("操作")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 3 }).map((_, index) => (
                    <TableRow key={index}>
                      <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                      {showMemberOwnership ? (
                        <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                      ) : null}
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-6 w-16 rounded-full" /></TableCell>
                      <TableCell className="table-sticky-action-cell text-center">
                        <Skeleton className="mx-auto h-8 w-8" />
                      </TableCell>
                    </TableRow>
                ))
              ) : apiKeys.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={showMemberOwnership ? 10 : 9} className="h-48 text-center">
                    <div className="flex w-[calc(100dvw-6rem)] flex-col items-center justify-center gap-2 text-muted-foreground sm:w-auto">
                      <Plus className="h-8 w-8 opacity-20" />
                      <p>{t("创建密钥")}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                apiKeys.map((key) => {
                  const revealed = revealedSecrets.id === key.id ? revealedSecrets.value : undefined;
                  const isEnabled = String(key.status).toLowerCase() !== "disabled";
                  const usedTokens = usageByKey[key.id] ?? 0;
                  const usedCostUsd = costByKey[key.id] ?? 0;
                  const todayUsedTokens = todayUsageByKey[key.id] ?? 0;
                  const todayUsedCostUsd = todayCostByKey[key.id] ?? 0;
                  const quotaLimitTokens =
                    typeof key.quotaLimitTokens === "number" &&
                    Number.isFinite(key.quotaLimitTokens) &&
                    key.quotaLimitTokens > 0
                      ? key.quotaLimitTokens
                      : null;
                  const quotaRemaining =
                    quotaLimitTokens === null
                      ? null
                      : Math.max(0, quotaLimitTokens - usedTokens);
                  const isQuotaExhausted =
                    quotaLimitTokens !== null && usedTokens >= quotaLimitTokens;
                  const quotaLimitUsd =
                    quotaLimitTokens === null
                      ? null
                      : estimateQuotaLimitUsd(quotaLimitTokens);
                  const keyOwner = ownerByKeyId.get(key.id);

                  return (
                    <TableRow key={key.id} className="group">
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <code
                            className={cn(
                              "inline-block max-w-[180px] rounded border border-primary/5 bg-muted/50 px-2 py-1 font-mono text-[10px] leading-4 text-primary",
                              revealed ? "whitespace-normal break-all select-all" : "truncate whitespace-nowrap",
                            )}
                            title={key.id}
                          >
                            {revealed
                              ? revealed
                              : loadingSecretId === key.id
                                ? t("读取中...")
                                : key.id}
                          </code>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary active:scale-95"
                            disabled={secretActionDisabled}
                            onClick={() => revealed ? clearSecrets() : void runSecretAction(key, "reveal")}
                            title={revealed ? t("隐藏密钥") : t("显示密钥")}
                            aria-label={revealed ? t("隐藏密钥") : t("显示密钥")}
                          >
                            {revealed ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary active:scale-95"
                            disabled={secretActionDisabled}
                            onClick={() => void runSecretAction(key, "copy")}
                            title={t("复制密钥")}
                            aria-label={t("复制密钥")}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm font-semibold">{key.name || t("未命名")}</TableCell>
                      {showMemberOwnership ? (
                      <TableCell>
                        <Badge
                          variant={
                            keyOwner
                              ? "outline"
                              : distributionEnabled
                                ? "destructive"
                                : "secondary"
                          }
                          className="max-w-[180px] truncate text-[10px] font-normal"
                          title={resolveApiKeyOwnerLabel(
                            keyOwner,
                            appUsersById,
                            distributionEnabled,
                            t,
                          )}
                        >
                          {resolveApiKeyOwnerLabel(
                            keyOwner,
                            appUsersById,
                            distributionEnabled,
                            t,
                          )}
                        </Badge>
                      </TableCell>
                      ) : null}
                      <TableCell>
                        <Badge variant="outline" className="bg-accent/20 text-[10px] font-normal capitalize">
                          {key.protocol.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-[190px] flex-col items-start gap-1">
                          <Badge variant="secondary" className="text-[10px] font-normal">
                            {t(
                              ROTATION_STRATEGY_LABELS[key.rotationStrategy] ||
                                key.rotationStrategy,
                            )}
                          </Badge>
                          {key.accountGroupFilter ? (
                            <span
                              className="max-w-full truncate text-[10px] text-muted-foreground"
                              title={`${t("账号分组")}: ${key.accountGroupFilter}`}
                            >
                              {t("账号分组")}: {key.accountGroupFilter}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-medium text-muted-foreground">
                        {key.model ? (
                          key.model
                        ) : (
                          <span title={t("跟随请求表示使用请求体里的实际 model；请求日志展示的是最终生效模型。")}>
                            {t("跟随请求")}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatLocalMinuteFromSeconds(key.lastUsedAt, t("从未调用"))}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        <div className="space-y-1.5">
                          <div>
                            <div className="text-[10px] font-normal text-muted-foreground">
                              {t("今日")}
                            </div>
                            <div className="text-foreground">
                              {formatCompactTokenAmount(todayUsedTokens)}
                              <span className="text-muted-foreground">
                                {" "}· {formatQuotaLimitUsd(todayUsedCostUsd)}
                              </span>
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-normal text-muted-foreground">
                              {t("累计")}
                            </div>
                            <div
                              className={
                                isQuotaExhausted
                                  ? "font-semibold text-red-500"
                                  : "text-foreground"
                              }
                            >
                              {formatCompactTokenAmount(usedTokens)}
                              {quotaLimitTokens !== null ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  / {formatCompactTokenAmount(quotaLimitTokens)}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[10px] font-normal text-muted-foreground">
                              {quotaLimitTokens === null
                                ? `${t("已花费")} ${formatQuotaLimitUsd(
                                    usedCostUsd,
                                  )} · ${t("不限额")}`
                                : isQuotaExhausted
                                  ? `${t("已达上限")} · ${formatQuotaLimitUsd(
                                      usedCostUsd,
                                    )} / ${formatQuotaLimitUsd(quotaLimitUsd)}`
                                  : `${t("剩余")} ${formatCompactTokenAmount(
                                      quotaRemaining,
                                    )} · ${formatQuotaLimitUsd(
                                      usedCostUsd,
                                    )} / ${formatQuotaLimitUsd(quotaLimitUsd)}`}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={isEnabled}
                            disabled={!isServiceReady || isToggling}
                            onCheckedChange={(enabled) =>
                              toggleApiKeyStatus({ id: key.id, enabled })
                            }
                          />
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {isEnabled ? t("启用") : t("禁用")}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="table-sticky-action-cell">
                        <div className="table-action-cell gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground transition-colors hover:text-primary"
                            disabled={!isServiceReady || !sessionReady}
                            onClick={() => useAppStore.getState().navigateShellPath("/logs", {
                              logTarget: { kind: "key", id: key.id },
                            })}
                            title={t("查看该密钥的请求日志")}
                            aria-label={t("查看该密钥的请求日志")}
                          >
                            <ScrollText className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground transition-colors hover:text-primary"
                            disabled={!isServiceReady || !sessionReady}
                            onClick={() => openEditModal(key.id)}
                            title={t("编辑配置")}
                          >
                            <Settings2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground transition-colors hover:text-primary"
                            disabled={secretActionDisabled}
                            onClick={() => void runSecretAction(key, "import")}
                            title={t("导入 ccswitch")}
                            aria-label={t("导入 ccswitch")}
                          >
                            <ExternalLink className="h-4 w-4" />
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                render={<span />}
                                nativeButton={false}
                                disabled={!isServiceReady}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                  <DropdownMenuGroup>
                              <DropdownMenuItem
                                className="gap-2"
                                disabled={!isServiceReady || !sessionReady}
                                onClick={() => openEditModal(key.id)}
                              >
                                {t("设置模型与推理")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="gap-2"
                                disabled={secretActionDisabled}
                                onClick={() => void runSecretAction(key, "import")}
                              >
                                <ExternalLink className="h-4 w-4" /> {t("导入 ccswitch")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="gap-2 text-red-500"
                                disabled={!isServiceReady}
                                onClick={() => handleDelete(key.id)}
                              >
                                <Trash2 className="h-4 w-4" /> {t("删除密钥")}
                              </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </WorkPanel>

      <ApiKeyModal
        key={serviceAddr || "default"}
        open={apiKeyModalOpen && (!editingKeyId || !!editingApiKey)}
        onOpenChange={setApiKeyModalOpen}
        apiKey={editingApiKey}
        appUsers={appUsers}
        apiKeyOwner={
          showMemberOwnership && editingApiKey
            ? (ownerByKeyId.get(editingApiKey.id) ?? null)
            : null
        }
        distributionEnabled={distributionEnabled}
        isAdminMode={isAdminMode}
        showMemberOwnership={showMemberOwnership}
        onOwnerSaved={handleOwnerSaved}
      />
      <ConfirmDialog
        open={Boolean(deleteKeyId)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteKeyId(null);
          }
        }}
        title={t("删除密钥")}
        description={`${t("删除密钥")} ${apiKeys.find((item) => item.id === deleteKeyId)?.name || ""}`}
        confirmText={t("删除")}
        confirmVariant="destructive"
        onConfirm={() => {
          if (!deleteKeyId) return;
          deleteApiKey(deleteKeyId);
        }}
      />
    </PageWorkspace>
  );
}
