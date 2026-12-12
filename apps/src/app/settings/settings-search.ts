import type { AppSettings } from "@/types";
import { APPEARANCE_PRESETS } from "@/lib/appearance";
import {
  RESIDENCY_REQUIREMENT_LABELS,
  ROUTE_STRATEGY_LABELS,
  SERVICE_LISTEN_MODE_LABELS,
  THEMES,
  WORKER_PRESETS,
  type SettingsTab,
} from "./settings-page-helpers";

const tabNames: Record<SettingsTab, string> = {
  general: "通用",
  appearance: "外观",
  gateway: "网关",
  tasks: "任务",
  env: "环境",
};

export interface SettingsSearchOptions {
  snapshot: Pick<
    AppSettings,
    | "autoStartSupported"
    | "closeToTraySupported"
    | "closeToTrayOnClose"
    | "sseKeepaliveEnabled"
    | "quotaGuard"
    | "serviceListenModeOptions"
    | "gatewayResidencyRequirementOptions"
    | "envOverrideCatalog"
    | "envOverrideReservedKeys"
    | "envOverrideUnsupportedKeys"
  >;
  isDesktopRuntime: boolean;
  canAccessManagementRpc: boolean;
  canSelfUpdate: boolean;
  canAutoStart: boolean;
  canCloseToTray: boolean;
  showAccessControlSettings: boolean;
  updateActionLabel: string;
  updateActionBusy: boolean;
  workerModeBusy: boolean;
  isSaving: boolean;
}

export interface SettingDestination {
  tab: SettingsTab;
  target: string;
  envKey?: string;
}

export interface SettingsSearchEntry extends SettingDestination {
  label: string;
  tabLabel: string;
  disabled: boolean;
  titles: string[];
  keywords: string;
}

function optionLabels(labels: Record<string, string>, keys: string[]) {
  return keys?.length ? keys.map((key) => labels[key] ?? key) : Object.values(labels);
}

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s_.-]+/g, "");
}

// Inactive panels are unmounted. Index public labels and keys, never input
// values, overrides, defaults or drafts. Targets are local, static row IDs.
export function buildSettingsSearchIndex(
  t: (key: string) => string,
  options: SettingsSearchOptions,
): SettingsSearchEntry[] {
  const { snapshot, isDesktopRuntime, canAccessManagementRpc } = options;
  const entries: SettingsSearchEntry[] = [];
  function add(
    tab: SettingsTab,
    target: string,
    title: string,
    aliases: string[] = [],
    disabled = false,
    envKey?: string,
  ) {
    const label = t(title);
    const tabLabel = t(tabNames[tab]);
    const titles = [label, title, envKey ?? ""].map(normalize).filter(Boolean);
    const keywords = [
      ...titles, tab, tabNames[tab], tabLabel, target,
      ...aliases.flatMap((alias) => [alias, t(alias)]),
    ].map(normalize).join(" ");
    entries.push({ tab, target, envKey, label, tabLabel, disabled, titles, keywords });
  }

  add("general", "basics", "基础设置");
  add("general", "locale", "界面语言", ["language"]);
  if (options.canSelfUpdate) {
    add("general", "update", options.updateActionLabel, ["检查更新"], options.updateActionBusy);
    add("general", "updateAutoCheck", "自动检查更新");
  }
  if (options.canAutoStart && snapshot.autoStartSupported) {
    add("general", "autoStartEnabled", "开机自动启动");
  }
  if (snapshot.closeToTraySupported) {
    add("general", "showMainWindowOnStartup", "启动时显示主界面");
    if (options.canCloseToTray) {
      add("general", "closeToTrayOnClose", "关闭时最小化到托盘");
      add("general", "keepWindowUiMounted", "窗口界面资源常驻", ["关闭时最小化到托盘"], !snapshot.closeToTrayOnClose);
    }
  }
  add("general", "lowTransparency", "视觉性能模式", ["关闭毛玻璃等特效以提升低配电脑性能"]);
  if (isDesktopRuntime) {
    add("general", "diagnostics", "桌面诊断");
    add("general", "debug", "Debug 模式");
    add("general", "fileLogs", "本地文件日志", ["打开日志目录"]);
  }
  add("general", "serviceListenMode", "服务监听", [
    "监听地址", "当前访问地址", "实际监听地址",
    ...optionLabels(SERVICE_LISTEN_MODE_LABELS, snapshot.serviceListenModeOptions),
  ]);
  if (options.showAccessControlSettings && canAccessManagementRpc) {
    add("general", "accessControl", "访问控制", ["统一管理 Web 登录方式、访问密码和团队额度分发。", "password"]);
  }
  add("general", "about", "关于 CodexManager", ["查看软件名称、功能简介和当前版本信息", "version"]);

  if (isDesktopRuntime) add("appearance", "zoomFactor", "界面缩放");
  add("appearance", "appearancePreset", "样式版本");
  for (const { name, id } of APPEARANCE_PRESETS) {
    add("appearance", `preset-${id}`, name, [id, "样式版本"]);
  }
  add("appearance", "theme", "界面主题");
  for (const { name, id } of THEMES) {
    add("appearance", `theme-${id}`, name, [id, "界面主题"]);
  }

  add("gateway", "policy", "网关策略");
  add("gateway", "routeStrategy", "账号选路策略", Object.values(ROUTE_STRATEGY_LABELS));
  add("gateway", "threadAwareAccountDistributionEnabled", "线程感知账号分配");
  add("gateway", "requestLogPayloadRedactionEnabled", "请求内容脱敏");
  add("gateway", "requestLogPayloadPreviewEnabled", "请求内容仅保留 16 KB 预览");
  add("gateway", "freeAccountMaxModel", "Free 账号模型上限");
  add("gateway", "quotaGuard", "额度保护");
  const quotaDisabled = !snapshot.quotaGuard.enabled;
  add("gateway", "primaryMinRemainingPercent", "5 小时窗口保留 (%)", ["额度保护"], quotaDisabled);
  add("gateway", "secondaryMinRemainingPercent", "周窗口保留 (%)", ["额度保护"], quotaDisabled);
  add("gateway", "allowAllLowQuotaFallback", "全部低额度时兜底", ["额度保护"], quotaDisabled);
  add("gateway", "modelForwardRules", "模型转发规则");
  add("gateway", "gatewayUserAgent", "全局 User-Agent");
  add("gateway", "gatewayOriginator", "上游 Originator");
  add("gateway", "gatewayResidencyRequirement", "区域驻留要求",
    optionLabels(RESIDENCY_REQUIREMENT_LABELS, snapshot.gatewayResidencyRequirementOptions),
  );
  add("gateway", "upstreamProxyUrl", "上游代理 (Proxy)");
  add("gateway", "upstreamProxyBypassHosts", "代理 Bypass 域名");
  add("gateway", "sseKeepaliveEnabled", "保持连接心跳");
  add("gateway", "sseKeepaliveIntervalMs", "SSE 保活间隔 (ms)", ["保持连接心跳"], !snapshot.sseKeepaliveEnabled);
  add("gateway", "upstreamTotalTimeoutMs", "上游总超时 (ms，0 为关闭)");
  add("gateway", "upstreamStreamTimeoutMs", "上游流式空闲超时 (ms)");
  if (canAccessManagementRpc) {
    add("gateway", "storage", "数据库空间", ["数据库文件", "可回收空间", "WAL 文件", "sqlite"]);
  }

  add("tasks", "backgroundTasks", "后台任务线程");
  add("tasks", "usagePollingEnabled", "用量轮询线程", ["usagePollIntervalSecs"]);
  add("tasks", "gatewayKeepaliveEnabled", "网关保活线程", ["gatewayKeepaliveIntervalSecs"]);
  add("tasks", "tokenRefreshPollingEnabled", "令牌刷新轮询", ["tokenRefreshPollIntervalSecs"]);
  add("tasks", "warmupCronEnabled", "定时账号预热", ["Cron 表达式", "warmupCronExpression"]);
  add("tasks", "workerMode", "运行模式", WORKER_PRESETS.flatMap(({ key, simpleLabel }) => [key, simpleLabel]), options.workerModeBusy);
  add("tasks", "advanced", "高级参数", [
    "后台巡检并发", "普通请求自动并发", "普通请求最低保底", "流式请求自动并发",
    "流式请求最低保底", "单账号并发上限", "accountMaxInflight", "concurrency",
  ]);

  add("env", "environment", "环境变量配置");
  if (canAccessManagementRpc) {
    const excluded = new Set([
      ...(snapshot.envOverrideReservedKeys ?? []),
      ...(snapshot.envOverrideUnsupportedKeys ?? []),
    ]);
    for (const { key, label } of snapshot.envOverrideCatalog ?? []) {
      if (!key || excluded.has(key)) continue;
      add("env", "envDetail", label || key, ["环境变量配置"], options.isSaving, key);
      excluded.add(key);
    }
  }
  return entries;
}

export function searchSettings(entries: SettingsSearchEntry[], query: string) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  if (!terms.length) return [];
  const phrase = terms.join("");
  function rank({ titles }: SettingsSearchEntry) {
    if (titles.includes(phrase)) return 0;
    if (titles.some((title) => title.startsWith(phrase))) return 1;
    if (titles.some((title) => title.includes(phrase))) return 2;
    return 3;
  }
  return entries
    .filter(({ keywords }) => terms.every((term) => keywords.includes(term)))
    .sort((a, b) => rank(a) - rank(b));
}
