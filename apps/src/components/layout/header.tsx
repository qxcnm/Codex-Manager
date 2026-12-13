"use client";

import { useState } from "react";
import { Gauge, LogOut, Palette, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAppStore } from "@/lib/store/useAppStore";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DisclaimerTicker } from "@/components/layout/disclaimer-ticker";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { serviceClient } from "@/lib/api/service-client";
import { appClient } from "@/lib/api/app-client";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import { useI18n } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import {
  formatServiceError,
  isExpectedInitializeResult,
  normalizeServiceAddr,
} from "@/lib/utils/service";
import { getTopLevelRouteLabel } from "@/lib/app-shell/top-level-routes";
import { resolveSessionRole, useAppSession } from "@/hooks/useAppSession";

const DEFAULT_SERVICE_ADDR = "localhost:48760";

/**
 * 函数 `Header`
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
export function Header() {
  const appSettings = useAppStore((state) => state.appSettings);
  const serviceStatus = useAppStore((state) => state.serviceStatus);
  const currentShellPath = useAppStore((state) => state.currentShellPath);
  const setServiceStatus = useAppStore((state) => state.setServiceStatus);
  const setAppSettings = useAppStore((state) => state.setAppSettings);
  const { t } = useI18n();
  const [isToggling, setIsToggling] = useState(false);
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const [savingPort, setSavingPort] = useState<Promise<string | null> | null>(null);
  const { canManageService, isDesktopRuntime, mode } = useRuntimeCapabilities();
  const { data: session, isLoading: isSessionLoading } = useAppSession();
  const role = resolveSessionRole(session, isSessionLoading, isDesktopRuntime);
  const routeAccess = { role, mode: session?.mode ?? null, isDesktopRuntime };

  const currentAddr = serviceStatus.addr || DEFAULT_SERVICE_ADDR;
  const currentPort = currentAddr.match(/:(\d+)$/)?.[1] ?? "48760";
  const statusLabel = serviceStatus.connected ? t("服务已连接") : t("服务未连接");

  const pageTitle = t(getTopLevelRouteLabel(currentShellPath, routeAccess));

  const canLogoutWebSession =
    mode === "web-gateway" &&
    (appSettings.webAuthMode !== "none" || !serviceStatus.connected);

  /**
   * 函数 `persistServiceAddr`
   *
   * 作者: gaohongshun
   *
   * 时间: 2026-04-02
   *
   * # 参数
   * - nextAddr: 参数 nextAddr
   *
   * # 返回
   * 返回函数执行结果
   */
  const persistServiceAddr = async (nextAddr: string) => {
    const normalized = normalizeServiceAddr(nextAddr);
    const settings = await appClient.setSettings({ serviceAddr: normalized });
    setAppSettings(settings);
    setServiceStatus({ addr: normalized });
    return normalized;
  };

  /**
   * 函数 `handleToggleService`
   *
   * 作者: gaohongshun
   *
   * 时间: 2026-04-02
   *
   * # 参数
   * - enabled: 参数 enabled
   *
   * # 返回
   * 返回函数执行结果
   */
  const handleToggleService = async (enabled: boolean) => {
    setIsToggling(true);
    try {
      // A click on the switch can blur an edited port in the same interaction.
      const nextAddr = await (savingPort ?? persistServiceAddr(currentAddr));
      if (!nextAddr) return;
      if (enabled) {
        await serviceClient.start(nextAddr);
        const initResult = await serviceClient.initialize(nextAddr);
        if (!isExpectedInitializeResult(initResult)) {
          throw new Error("Port is in use or unexpected service responded (invalid initialize response)");
        }
        setServiceStatus({
          connected: true,
          version: initResult.version,
          addr: nextAddr,
        });
        toast.success(t("服务已启动"));
      } else {
        await serviceClient.stop();
        setServiceStatus({ connected: false, version: "" });
        toast.info(t("服务已停止"));
      }
    } catch (error: unknown) {
      toast.error(`${t("操作失败")}: ${formatServiceError(error)}`);
    } finally {
      setIsToggling(false);
    }
  };

  /**
   * 函数 `handlePortBlur`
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
  const handlePortBlur = async () => {
    if (portDraft === null || savingPort) return;
    const port = Number(portDraft);
    if (port === Number(currentPort)) {
      setPortDraft(null);
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error(t("请输入 1-65535 之间的端口"));
      setPortDraft(null);
      return;
    }
    const save = persistServiceAddr(`localhost:${port}`).catch((error: unknown) => {
      toast.error(`${t("保存失败")}: ${formatServiceError(error)}`);
      return null;
    });
    setSavingPort(save);
    await save;
    setSavingPort(null);
    setPortDraft(null);
  };

  const handleLogout = () => {
    if (typeof window === "undefined") return;
    window.location.assign("/__logout");
  };

  return (
    <>
      <header className={cn(
        "sticky top-0 z-30 flex h-[var(--shell-header-height)] shrink-0 items-center justify-between gap-2 glass-header px-3 sm:gap-3 sm:px-4 lg:px-6",
        "@max-[360px]:gap-1 @max-[360px]:px-2",
        canManageService && "@max-[460px]:h-auto @max-[460px]:flex-wrap @max-[460px]:gap-y-1 @max-[460px]:py-1.5",
      )}>
        <div className="header-title-group flex min-w-0 flex-1 basis-16 items-center overflow-hidden">
          <h1
            id="shell-page-title"
            className="header-page-title min-w-0 truncate text-base font-semibold text-foreground"
            title={pageTitle}
          >
            {pageTitle}
          </h1>
        </div>

        <div className="header-service-strip flex h-9 min-w-0 items-center rounded-xl border border-border/60 bg-muted/50 px-1 @max-[620px]:shrink-0">
          <Badge
            variant="secondary"
            title={statusLabel}
            className="header-service-badge h-8 min-w-0 shrink rounded-md border-0 bg-transparent px-2 text-xs font-medium text-foreground shadow-none @max-[620px]:px-1!"
          >
            <span className={cn("size-2 shrink-0 rounded-full ring-4", serviceStatus.connected ? "bg-emerald-500 ring-emerald-500/12" : "bg-rose-500 ring-rose-500/12")} />
            <span className="header-service-status-label truncate @max-[620px]:sr-only">
              {statusLabel}
            </span>
            {serviceStatus.version ? (
              <span className="header-service-version ml-2 truncate border-l border-border/70 pl-2 font-mono text-xs text-muted-foreground @max-[900px]:hidden">
                v{serviceStatus.version}
              </span>
            ) : null}
          </Badge>

          {canManageService ? (
            <div className="header-service-port flex h-7 shrink-0 items-center gap-1.5 border-l border-border/60 px-2">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Gauge className="size-3.5 text-primary" />
                <span className="header-service-port-label hidden lg:inline">{t("端口")}</span>
              </span>
              <Input
                aria-label={t("监听端口")}
                inputMode="numeric"
                className="h-7 w-12 shrink-0 border-0 bg-transparent p-0 font-mono text-xs text-foreground focus-visible:ring-0"
                placeholder="48760"
                value={portDraft ?? currentPort}
                readOnly={isToggling || !!savingPort}
                onChange={(event) => setPortDraft(event.target.value.replace(/\D/g, ""))}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing && !savingPort) {
                    event.preventDefault();
                    setPortDraft(null);
                  }
                }}
                onBlur={() => void handlePortBlur()}
              />
              <Switch
                aria-label={t("服务监听")}
                checked={serviceStatus.connected}
                disabled={isToggling}
                onCheckedChange={handleToggleService}
                className="scale-90 after:-inset-x-1"
              />
            </div>
          ) : null}
        </div>

        <div className={cn(
          "header-action-cluster ml-auto flex shrink-0 items-center justify-end gap-1 @min-[620px]:gap-2",
          canManageService && "@max-[460px]:w-full",
        )}>
          {(role === "system_admin" || role === "admin") && (
            <Button
              variant="ghost"
              size="icon"
              className="header-appearance hidden size-9 text-muted-foreground @min-[900px]:inline-flex"
              onClick={() => useAppStore.getState().navigateShellPath("/settings", { appearance: true })}
              title={t("外观")}
              aria-label={t("外观")}
            >
              <Palette />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="header-service-refresh size-9 text-muted-foreground hover:text-foreground"
            onClick={() => window.location.reload()}
            title={t("刷新数据")}
            aria-label={t("刷新数据")}
          >
            <RefreshCw />
          </Button>

          <DisclaimerTicker compact />
          <LanguageSwitcher
            compact
            className="header-language-switcher"
            triggerClassName="w-[124px] min-w-[124px] gap-2 px-2.5"
          />

          {canLogoutWebSession ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 gap-2 rounded-md px-2.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive xl:px-3"
              onClick={handleLogout}
              title={t("退出登录")}
              aria-label={t("退出登录")}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="text-xs @max-[761px]:hidden">{t("退出登录")}</span>
            </Button>
          ) : null}
        </div>
      </header>
    </>
  );
}
