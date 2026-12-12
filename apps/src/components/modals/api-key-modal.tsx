"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import { accountClient } from "@/lib/api/account-client";
import {
  buildAccountListQueryKey,
  buildManagedModelSelectorQueryKey,
} from "@/lib/api/account-query-keys";
import {
  managedModelsV2Client,
  managedModelV2ToModelInfo,
} from "@/lib/api/managed-models-v2";
import { appClient } from "@/lib/api/app-client";
import { CODEX_PROFILE_CANDIDATES_QUERY_KEY } from "@/lib/api/codex-profile-client";
import { useAppStore } from "@/lib/store/useAppStore";
import { useI18n } from "@/lib/i18n/provider";
import { getAppErrorMessage } from "@/lib/api/transport";
import { userCanOwnApiKey, validateCustomApiKey } from "@/lib/utils/api-key-config";
import { ApiKeyModelSelect } from "./api-key-model-select";
import {
  type QuotaLimitUnit,
  estimateQuotaLimitUsd,
  formatQuotaLimitUsd,
  formatQuotaLimitValue,
  resolveQuotaLimitUnit,
  validateQuotaLimit,
  QUOTA_LIMIT_REFERENCE_PRICE_USD_PER_1K_TOKENS,
} from "@/lib/utils/api-key-quota";
import { toast } from "sonner";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Key, Info } from "lucide-react";
import type { ApiKey, ApiKeyOwner, AppUser } from "@/types";

const PROTOCOL_LABELS: Record<string, string> = {
  openai_compat: "通配兼容 (Codex / Claude Code / Gemini CLI)",
  anthropic_native: "通配兼容 (Codex / Claude Code / Gemini CLI)",
  gemini_native: "通配兼容 (Codex / Claude Code / Gemini CLI)",
};

const REASONING_LABELS: Record<string, string> = {
  auto: "跟随请求",
  low: "低 (low)",
  medium: "中 (medium)",
  high: "高 (high)",
  xhigh: "极高 (xhigh)",
  max: "最大 (max)",
};

const SERVICE_TIER_LABELS: Record<string, string> = {
  auto: "跟随请求",
  default: "标准 (Standard)",
  fast: "快速 (Fast)",
  ultrafast: "超快 (Ultrafast)",
  flex: "弹性 (Flex)",
};

function normalizeEditableServiceTier(value?: string | null): string {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "standard") return "default";
  if (normalized === "priority") return "fast";
  return ["default", "fast", "ultrafast", "flex"].includes(normalized)
    ? normalized
    : "";
}

const ROTATION_STRATEGY_LABELS: Record<string, string> = {
  account_rotation: "账号轮转",
  aggregate_api_rotation: "聚合API轮转",
  hybrid_rotation: "混合轮转（账号优先）",
  hybrid_aggregate_first_rotation: "混合轮转（聚合优先）",
};

const ACCOUNT_PLAN_FILTER_LABELS: Record<string, string> = {
  all: "全部账号",
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
  unknown: "未知计划",
};

const ALL_ACCOUNT_GROUPS_VALUE = "__all_account_groups__";

function accountGroupOptionValue(groupName: string): string {
  return `group:${groupName}`;
}

function accountGroupNameFromOption(value: string): string {
  return value.startsWith("group:") ? value.slice("group:".length) : "";
}

interface ApiKeyModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apiKey?: ApiKey | null;
  appUsers?: AppUser[];
  apiKeyOwner?: ApiKeyOwner | null;
  distributionEnabled?: boolean;
  isAdminMode?: boolean;
  showMemberOwnership?: boolean;
  onOwnerSaved?: () => Promise<void> | void;
}

function appUserLabel(user: AppUser | null | undefined): string {
  if (!user) return "选择可分发成员";
  return user.displayName ? `${user.displayName} (${user.username})` : user.username;
}

// A new draft for each open, service, key and role. Query refreshes must not
// overwrite edits, and closing must discard the custom secret immediately.
export function ApiKeyModal(props: ApiKeyModalProps) {
  const addr = useAppStore((state) => state.serviceStatus.addr);
  if (!props.open) return null;
  return (
    <ApiKeyForm
      key={JSON.stringify([addr, props.apiKey?.id, props.isAdminMode])}
      {...props}
    />
  );
}

function ApiKeyForm({
  open,
  onOpenChange,
  apiKey,
  appUsers = [],
  apiKeyOwner,
  distributionEnabled = false,
  isAdminMode = true,
  showMemberOwnership = isAdminMode,
  onOwnerSaved,
}: ApiKeyModalProps) {
  const { t } = useI18n();
  const serviceStatus = useAppStore((state) => state.serviceStatus);
  const { canAccessManagementRpc } = useRuntimeCapabilities();
  const [name, setName] = useState(apiKey?.name || "");
  const protocolType = apiKey?.protocol || "openai_compat";
  const [modelSlug, setModelSlug] = useState(apiKey?.modelSlug || "");
  const [reasoningEffort, setReasoningEffort] = useState(apiKey?.reasoningEffort || "");
  const [serviceTier, setServiceTier] = useState(normalizeEditableServiceTier(apiKey?.serviceTier));
  const [rotationStrategy, setRotationStrategy] = useState(apiKey?.rotationStrategy || "account_rotation");
  const [accountPlanFilter, setAccountPlanFilter] = useState(apiKey?.accountPlanFilter || "all");
  const [accountGroupFilter, setAccountGroupFilter] = useState(apiKey?.accountGroupFilter || "");
  const [quotaLimitUnit, setQuotaLimitUnit] = useState<QuotaLimitUnit>(
    () => resolveQuotaLimitUnit(apiKey?.quotaLimitTokens),
  );
  const [quotaLimitValue, setQuotaLimitValue] = useState(
    () => formatQuotaLimitValue(apiKey?.quotaLimitTokens, quotaLimitUnit),
  );
  const [customKey, setCustomKey] = useState("");
  const [duplicateKey, setDuplicateKey] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const queryClient = useQueryClient();
  const isServiceReady = canAccessManagementRpc && serviceStatus.connected;
  const memberOwnershipEnabled = isAdminMode && showMemberOwnership;
  const usesAccountPlanFilter =
    rotationStrategy === "account_rotation" ||
    rotationStrategy === "hybrid_rotation" ||
    rotationStrategy === "hybrid_aggregate_first_rotation";
  const billableUsers = useMemo(
    () => appUsers.filter((user) => userCanOwnApiKey(user)),
    [appUsers],
  );
  const billableUsersById = useMemo(
    () => new Map(billableUsers.map((user) => [user.id, user])),
    [billableUsers],
  );
  const unavailableMessage = canAccessManagementRpc
    ? t("服务未连接，平台密钥与模型配置暂不可编辑；连接恢复后可继续操作。")
    : t("当前运行环境暂不支持平台密钥管理。");

  const { data: models } = useQuery({
    queryKey: buildManagedModelSelectorQueryKey(serviceStatus.addr),
    queryFn: async () => {
      const result = await managedModelsV2Client.list(false, serviceStatus.addr);
      return { models: result.items.map(managedModelV2ToModelInfo) };
    },
    enabled: open && isServiceReady,
  });

  const { data: accountList } = useQuery({
    queryKey: buildAccountListQueryKey(serviceStatus.addr),
    queryFn: () => accountClient.list(serviceStatus.addr),
    enabled: open && isAdminMode && isServiceReady,
    retry: 1,
  });

  const accountGroupOptions = useMemo(() => {
    const groups = new Set<string>();
    for (const account of accountList?.items || []) {
      const groupName = String(account.groupName || "").trim();
      if (groupName) groups.add(groupName);
    }
    const selectedGroup = accountGroupFilter.trim();
    if (selectedGroup) groups.add(selectedGroup);
    return Array.from(groups).sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }),
    );
  }, [accountGroupFilter, accountList?.items]);

  const [selectedOwnerId, setSelectedOwnerId] = useState<string | undefined>(() =>
    !apiKey && memberOwnershipEnabled && distributionEnabled ? billableUsers[0]?.id : undefined,
  );
  const existingOwnerId = apiKeyOwner?.ownerKind === "user" ? apiKeyOwner.ownerUserId || "" : "";
  const ownerUserId = selectedOwnerId ?? existingOwnerId;
  const hasProjectOwner = apiKeyOwner?.ownerKind === "project" && !!apiKeyOwner.projectId;
  const changeOwner = memberOwnershipEnabled && !!ownerUserId && ownerUserId !== existingOwnerId;
  const invalidOwner = memberOwnershipEnabled && (
    ownerUserId
      ? (changeOwner || distributionEnabled) && !billableUsersById.has(ownerUserId)
      : distributionEnabled && !hasProjectOwner
  );
  const custom = validateCustomApiKey(customKey);
  const customError = duplicateKey
    ? t("自定义 API Key 已存在，请更换或留空自动生成。")
    : custom.error === "length"
      ? t("自定义 API Key 不能超过 512 个 UTF-8 字节。")
      : custom.error === "whitespace"
        ? t("自定义 API Key 中不能包含空白或控制字符。")
        : null;
  const { tokens: quotaLimitTokenPreview, error: quotaError } = validateQuotaLimit(
    quotaLimitValue, quotaLimitUnit,
  );
  const quotaLimitUsdPreview = estimateQuotaLimitUsd(quotaLimitTokenPreview);
  const invalidModel = Boolean(modelSlug && models?.models.some(
    (model) => model.slug === modelSlug && model.supportsTextGeneration === false,
  ));
  const hasErrors = Boolean(customError || quotaError || invalidOwner || invalidModel);
  const handleQuotaLimitUnitChange = (unit: QuotaLimitUnit) => {
    setQuotaLimitUnit(unit);
    if (quotaLimitTokenPreview !== null) {
      setQuotaLimitValue(formatQuotaLimitValue(quotaLimitTokenPreview, unit));
    }
  };

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const handleSave = async () => {
    if (!isServiceReady || isLoading || hasErrors) return;
    setIsLoading(true);
    const params = {
      name: name || null,
      modelSlug: !modelSlug || modelSlug === "auto" ? null : modelSlug,
      reasoningEffort: !reasoningEffort || reasoningEffort === "auto" ? null : reasoningEffort,
      serviceTier: !serviceTier || serviceTier === "auto" ? null : serviceTier,
      protocolType,
      quotaLimitTokens: quotaLimitTokenPreview,
      // Omission preserves admin-only routing fields on member edits.
      ...(isAdminMode ? {
        rotationStrategy,
        aggregateApiId: rotationStrategy === "aggregate_api_rotation" ? apiKey?.aggregateApiId || null : null,
        accountPlanFilter: usesAccountPlanFilter && accountPlanFilter !== "all" ? accountPlanFilter : null,
        accountGroupFilter: usesAccountPlanFilter ? accountGroupFilter.trim() || null : null,
      } : {}),
    };
    let savedKeyId: string;
    try {
      if (apiKey?.id) {
        await accountClient.updateApiKey(apiKey.id, params, serviceStatus.addr);
        savedKeyId = apiKey.id;
      } else {
        // Never put the generated secret in component state or the DOM.
        savedKeyId = (await accountClient.createApiKey(
          { ...params, customKey: custom.value }, serviceStatus.addr,
        )).id;
        setCustomKey("");
      }
    } catch (err) {
      if (!mounted.current) return;
      setIsLoading(false);
      if (custom.value && getAppErrorMessage(err).includes("custom api key already exists")) {
        setDuplicateKey(true);
      } else {
        toast.error(t("保存密钥失败，请检查配置和服务连接。"));
      }
      return;
    }

    // Ownership is a separate RPC. A failure here must not offer a second create.
    let ownerFailed = false;
    if (changeOwner && savedKeyId) {
      try {
        await appClient.setApiKeyOwner(
          { keyId: savedKeyId, ownerKind: "user", ownerUserId, projectId: null },
          serviceStatus.addr,
        );
      } catch {
        ownerFailed = true;
      }
    }
    if (!savedKeyId) {
      toast.error(t("未收到密钥 ID，请先刷新列表确认创建结果，避免重复创建。"));
    } else if (ownerFailed) {
      toast.error(t("密钥已保存，归属设置失败。请编辑该密钥重新分配。"));
    } else {
      toast.success(apiKey?.id ? t("密钥配置已更新") : t("平台密钥已创建"));
    }
    try {
      await Promise.all([
        changeOwner && savedKeyId && !ownerFailed ? onOwnerSaved?.() : undefined,
        queryClient.invalidateQueries({ queryKey: ["apikeys"] }),
        queryClient.invalidateQueries({ queryKey: ["managed-models-v2"] }),
        queryClient.invalidateQueries({
          queryKey: ["account-manager", "api-key-owners"],
        }),
        queryClient.invalidateQueries({ queryKey: ["startup-snapshot"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard", "member-summary"] }),
        queryClient.invalidateQueries({ queryKey: CODEX_PROFILE_CANDIDATES_QUERY_KEY }),
      ]);
    } catch {
      toast.error(t("密钥已保存，列表刷新失败，请手动刷新。"));
    } finally {
      if (mounted.current) onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!isLoading) onOpenChange(next); }}>
      <DialogContent className="glass-card flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px] md:max-w-[760px]">
        <DialogHeader className="shrink-0 px-4 pb-4 pt-4 sm:px-6 sm:pt-6">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-full bg-primary/10">
              <Key className="h-5 w-5 text-primary" />
            </div>
            <DialogTitle>
              {apiKey?.id ? t("编辑平台密钥") : t("创建平台密钥")}
            </DialogTitle>
          </div>
          <DialogDescription>
            {t("配置网关访问凭据，可按需设置模型、推理等级和额度。")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-4 py-4 sm:px-6">
          {!isServiceReady ? (
            <Alert>
              <Info />
              <AlertDescription>{unavailableMessage}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid grid-cols-2 gap-4 items-start">
            <div className="grid gap-2 content-start">
              <Label htmlFor="name">{t("密钥名称 (可选)")}</Label>
              <Input
                id="name"
                placeholder={t("例如：主机房 / 测试")}
                value={name}
                disabled={!isServiceReady || isLoading}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {isAdminMode ? (
            <>
            <div className="grid gap-2 content-start">
              <Label>{t("轮转策略")}</Label>
              <Select
                value={rotationStrategy}
                onValueChange={(val) => {
                  if (!val) return;
                  setRotationStrategy(val);
                }}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {(value) =>
                      t(ROTATION_STRATEGY_LABELS[String(value || "")] || "账号轮转")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectGroup>
                  <SelectItem value="account_rotation">{t("账号轮转")}</SelectItem>
                  <SelectItem value="aggregate_api_rotation">
                    {t("聚合API轮转")}
                  </SelectItem>
                  <SelectItem value="hybrid_rotation">
                    {t("混合轮转（账号优先）")}
                  </SelectItem>
                  <SelectItem value="hybrid_aggregate_first_rotation">
                    {t("混合轮转（聚合优先）")}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            </div>
            <p className="col-span-2 -mt-1 text-[11px] text-muted-foreground">
              {t(
                "账号轮转只走账号池；聚合API轮转只走聚合API；混合轮转（账号优先）先走账号池，账号耗尽后使用聚合API兜底；混合轮转（聚合优先）先走聚合API，聚合不可用时回落账号池。",
              )}
            </p>
            </>
            ) : null}
          </div>

          {!apiKey?.id ? (
            <div className="grid gap-2">
              <Label htmlFor="customKey">{t("自定义 API Key (可选)")}</Label>
              <Input
                id="customKey"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={t("留空则自动生成")}
                value={customKey}
                disabled={!isServiceReady || isLoading}
                aria-invalid={!!customError}
                aria-describedby={customError ? "customKey-error" : undefined}
                onChange={(e) => {
                  setCustomKey(e.target.value);
                  setDuplicateKey(false);
                }}
              />
              {customError && (
                <p id="customKey-error" role="alert" className="text-xs text-destructive">
                  {customError}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {t(
                  "用于复用固定平台密钥；填写后将按该值创建平台密钥，留空则继续随机生成。",
                )}
              </p>
            </div>
          ) : null}

          {isAdminMode && usesAccountPlanFilter ? (
            <div className="grid gap-2">
              <Label>{t("账号计划筛选")}</Label>
              <Select
                value={accountPlanFilter}
                onValueChange={(val) => val && setAccountPlanFilter(val)}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {(value) =>
                      t(
                        ACCOUNT_PLAN_FILTER_LABELS[String(value || "")] ||
                          "全部账号",
                      )
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectGroup>
                  {Object.entries(ACCOUNT_PLAN_FILTER_LABELS).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {t(label)}
                      </SelectItem>
                    ),
                  )}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {t(
                  "仅对账号轮转和混合轮转生效，可限制这把平台密钥只从指定账号计划类型中选路由账号。",
                )}
              </p>
            </div>
          ) : null}

          {isAdminMode && usesAccountPlanFilter ? (
            <div className="grid gap-2">
              <Label>{t("账号分组筛选")}</Label>
              <Select
                value={
                  accountGroupFilter
                    ? accountGroupOptionValue(accountGroupFilter)
                    : ALL_ACCOUNT_GROUPS_VALUE
                }
                onValueChange={(value) => {
                  if (!value) return;
                  setAccountGroupFilter(
                    value === ALL_ACCOUNT_GROUPS_VALUE
                      ? ""
                      : accountGroupNameFromOption(value),
                  );
                }}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {() => accountGroupFilter || t("全部分组")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    <SelectItem value={ALL_ACCOUNT_GROUPS_VALUE}>
                      {t("全部分组")}
                    </SelectItem>
                    {accountGroupOptions.map((groupName) => (
                      <SelectItem
                        key={groupName}
                        value={accountGroupOptionValue(groupName)}
                      >
                        {groupName}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {accountGroupOptions.length > 0
                  ? t(
                      "仅在选中的自定义账号分组内轮转；与账号计划筛选同时设置时，账号必须同时满足两项条件。",
                    )
                  : t(
                      "尚未配置账号分组。请先在 OpenAI 账号池中编辑账号并填写分组。",
                    )}
              </p>
            </div>
          ) : null}

          {memberOwnershipEnabled ? (
            <div className="grid gap-2">
              <Label htmlFor="api-key-owner">{t("归属成员")}</Label>
              <Select
                value={ownerUserId || "__none__"}
                onValueChange={(val) => {
                  if (val) setSelectedOwnerId(val === "__none__" ? "" : val);
                }}
                disabled={!isServiceReady || isLoading || !billableUsers.length}
              >
                <SelectTrigger
                  id="api-key-owner"
                  className="w-full"
                  aria-invalid={invalidOwner}
                  aria-describedby={invalidOwner ? "api-key-owner-error" : undefined}
                >
                  <SelectValue>
                    {ownerUserId
                      ? billableUsersById.has(ownerUserId)
                        ? appUserLabel(billableUsersById.get(ownerUserId))
                        : t("当前归属成员不可用")
                      : hasProjectOwner
                        ? t("项目") + ": " + apiKeyOwner.projectId
                        : t("未分配")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    {hasProjectOwner ? (
                      <SelectItem value="__none__">{t("项目")}: {apiKeyOwner.projectId}</SelectItem>
                    ) : !existingOwnerId && !distributionEnabled ? (
                      <SelectItem value="__none__">{t("未分配")}</SelectItem>
                    ) : null}
                    {billableUsers.map((user) => (
                      <SelectItem key={user.id} value={user.id}>
                        {appUserLabel(user)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {invalidOwner && (
                <p id="api-key-owner-error" role="alert" className="text-xs text-destructive">
                  {billableUsers.length ? t("请选择平台 Key 归属成员") : t("暂无可分配的活跃成员。")}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {distributionEnabled
                  ? t("额度分发开启时，平台 Key 必须归属到一个成员钱包。")
                  : t("未开启额度分发时可先不分配，开启后再补齐归属。")}
              </p>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="quotaLimitTokens">{t("总额度限制 (Token，可选)")}</Label>
            <div className="grid grid-cols-[minmax(0,1fr)_92px] gap-2">
              <Input
                id="quotaLimitTokens"
                inputMode="decimal"
                aria-invalid={!!quotaError}
                aria-describedby={quotaError ? "quotaLimitTokens-error" : undefined}
                placeholder={t("不填表示不限制")}
                value={quotaLimitValue}
                disabled={!isServiceReady || isLoading}
                onChange={(e) => setQuotaLimitValue(e.target.value)}
              />
              <Select
                value={quotaLimitUnit}
                onValueChange={(value) =>
                  handleQuotaLimitUnitChange(value as QuotaLimitUnit)
                }
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    <SelectItem value="k">{t("K")}</SelectItem>
                    <SelectItem value="m">{t("M")}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            {quotaError ? (
              <p id="quotaLimitTokens-error" role="alert" className="text-xs text-destructive">
                {quotaError === "format"
                  ? t("请输入正数，使用小数点分隔；留空表示不限额。")
                  : t("折算后额度须在 1 至 9,007,199,254,740,991 Token 之间。")}
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {quotaLimitTokenPreview === null
                  ? t(
                      "达到上限后，这把平台密钥的新请求会被拒绝；已在途请求会按完成后的真实用量继续统计。",
                    )
                  : `${t("折算")} ${quotaLimitTokenPreview.toLocaleString(
                      "zh-CN",
                    )} Token ≈ ${formatQuotaLimitUsd(quotaLimitUsdPreview)} (${t(
                      "按",
                    )} $${QUOTA_LIMIT_REFERENCE_PRICE_USD_PER_1K_TOKENS.toFixed(
                      2,
                    )} / 1K Token ${t("参考估算")})`}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2 content-start">
              <Label>{t("协议类型")}</Label>
              <Select
                value={protocolType}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {(value) =>
                      t(
                        PROTOCOL_LABELS[String(value || "")] ||
                          "通配兼容 (Codex / Claude Code / Gemini CLI)",
                      )
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    <SelectItem value={protocolType}>
                      {t("通配兼容 (Codex / Claude Code / Gemini CLI)")}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="min-h-[32px] text-[11px] text-muted-foreground">
                {t("默认按路径通配：")}<code>/v1/messages*</code> {t("走 Claude 语义，")}<code>/v1beta/models/*:generateContent</code> {t("这类路径走 Gemini 语义，其它标准路径走 Codex / OpenAI 语义。")}
              </p>
            </div>
            <div className="grid gap-2 content-start">
              <Label htmlFor="api-key-model">{t("绑定模型 (可选)")}</Label>
              <ApiKeyModelSelect
                models={models?.models || []}
                value={modelSlug}
                onValueChange={setModelSlug}
                disabled={!isServiceReady || isLoading}
                invalid={invalidModel}
              />
              {invalidModel && (
                <p id="api-key-model-error" role="alert" className="text-xs text-destructive">
                  {t("图片专用模型不能作为文本主模型，请选择文本模型或跟随请求。")}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {t("选择“跟随请求”时，会使用请求体里的实际模型；请求日志展示的是最终生效模型。")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2 content-start">
              <Label>{t("推理等级 (可选)")}</Label>
              <Select
                value={reasoningEffort}
                onValueChange={(val) => val && setReasoningEffort(val)}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("跟随请求等级")}>
                    {(value) => {
                      const nextValue = String(value || "").trim();
                      if (!nextValue) return t("跟随请求等级");
                      return t(REASONING_LABELS[nextValue] || nextValue);
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectGroup>
                  <SelectItem value="auto">{t("跟随请求")}</SelectItem>
                  <SelectItem value="low">{t("低 (low)")}</SelectItem>
                  <SelectItem value="medium">{t("中 (medium)")}</SelectItem>
                  <SelectItem value="high">{t("高 (high)")}</SelectItem>
                  <SelectItem value="xhigh">{t("极高 (xhigh)")}</SelectItem>
                  <SelectItem value="max">{t("最大 (max)")}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="min-h-[32px] text-[11px] text-muted-foreground">
                {t("会覆盖请求里的 reasoning effort。Ultra 由 Codex 客户端负责编排，网关覆盖最多设置为 max。")}
              </p>
            </div>
            <div className="grid gap-2 content-start">
              <Label>{t("服务等级 (可选)")}</Label>
              <Select
                value={serviceTier}
                onValueChange={(val) => val && setServiceTier(val)}
                disabled={!isServiceReady || isLoading}
              >
                <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("跟随请求")}>
                    {(value) => {
                      const nextValue = String(value || "").trim();
                      if (!nextValue) return t("跟随请求");
                      return t(SERVICE_TIER_LABELS[nextValue] || nextValue);
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectGroup>
                  <SelectItem value="auto">{t("跟随请求")}</SelectItem>
                  <SelectItem value="default">{t("标准 (Standard)")}</SelectItem>
                  <SelectItem value="fast">{t("快速 (Fast)")}</SelectItem>
                  <SelectItem value="ultrafast">{t("超快 (Ultrafast)")}</SelectItem>
                  <SelectItem value="flex">{t("弹性 (Flex)")}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {t("Standard 会强制标准速度；Fast 会映射为上游 priority；Ultrafast 与 Flex 会按原值透传，是否可用取决于模型和上游；未设置时跟随请求。")}
              </p>
            </div>
          </div>
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none px-4 sm:px-6">
          <DialogClose
            className={buttonVariants({ variant: "ghost" })}
            type="button"
            disabled={isLoading}
          >
            {t("取消")}
          </DialogClose>
          <Button onClick={handleSave} disabled={!isServiceReady || isLoading || hasErrors}>
            {isLoading ? t("保存中...") : t("完成")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
