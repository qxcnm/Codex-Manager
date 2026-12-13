"use client";

import { Activity, AlertTriangle, ArrowRight, Gauge } from "lucide-react";
import { GatewayIllustration } from "./gateway-illustration";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatCompactTokenAmount,
  formatPercent,
} from "@/lib/dashboard/format";
import { useI18n } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store/useAppStore";
import { buildStaticRouteUrl } from "@/lib/utils/static-routes";

interface DashboardGatewayStatusProps {
  connected: boolean;
  directMode: boolean;
  stats: {
    total: number;
    available: number;
    unavailable: number;
    todayTokens: number;
    cachedTokens: number;
    reasoningTokens: number;
    todayCost: number;
  };
  isLoading: boolean;
}

interface DashboardPoolRemainingProps {
  primary: number | null;
  secondary: number | null;
  primaryKnownCount: number;
  primaryBucketCount: number;
  secondaryKnownCount: number;
  secondaryBucketCount: number;
  isLoading: boolean;
}

function formatUsd(value: number): string {
  return `$${Math.max(0, value || 0).toFixed(2)}`;
}

function StatusMetric({
  label,
  value,
  tone,
  detail,
}: {
  label: string;
  value: string;
  tone?: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="gateway-caption text-xs font-medium">{label}</dt>
      <dd className={cn("mt-1 text-[1.375rem] font-semibold leading-6 tabular-nums", tone)}>
        {value}
      </dd>
      {detail ? (
        <dd className="gateway-caption mt-1 text-[11px] leading-4 tabular-nums">
          {detail}
        </dd>
      ) : null}
    </div>
  );
}

export function DashboardGatewayStatus({
  connected,
  directMode,
  stats,
  isLoading,
}: DashboardGatewayStatusProps) {
  const { t } = useI18n();

  if (isLoading) {
    return <Skeleton className="min-h-40 rounded-xl" />;
  }

  const title = connected ? t("网关运行正常") : t("正在等待网关连接");
  const description = directMode
    ? t("本机 Codex 的直连请求不会经过网关；下方仍展示 CodexManager 已记录的网关流量。")
    : connected
      ? null
      : t("正在等待服务连接。");
  const actionHref = "/logs";
  const actionLabel = directMode ? t("打开请求日志") : t("查看异常请求");

  return (
    <Card className="glass-card dashboard-gateway @container/gateway rounded-xl py-0">
      <CardContent className="gateway-surface">
        <div className="gateway-intro">
          <GatewayIllustration />
          <h2 className="flex items-center gap-2.5 text-base font-semibold @min-[520px]/gateway:text-lg">
            <span className={cn("gateway-pulse", connected ? "is-connected" : "is-waiting")}>
              {connected ? <Activity /> : <AlertTriangle />}
            </span>
            {title}
          </h2>
          <a
            href={buildStaticRouteUrl(actionHref, directMode ? "" : "?status=error")}
            onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
              event.preventDefault();
              useAppStore.getState().navigateShellPath(actionHref, {
                logTarget: directMode ? undefined : { kind: "error" },
              });
            }}
            className={cn(
              buttonVariants({ size: "sm", variant: "ghost" }),
              "gateway-action h-8 rounded-lg px-2.5 text-xs @max-[420px]/gateway:size-8 @max-[420px]/gateway:p-0",
            )}
            title={actionLabel}
          >
            <span className="@max-[420px]/gateway:sr-only">{actionLabel}</span>
            <ArrowRight className="size-4" />
          </a>
          {description && <p className="gateway-caption w-full text-xs leading-5">{description}</p>}
        </div>
        <dl className="gateway-metrics">
          <StatusMetric
            label={t("可用账号")}
            value={`${stats.available} / ${stats.total}`}
          />
          <StatusMetric
            label={t("异常")}
            value={String(stats.unavailable)}
            tone={stats.unavailable > 0 ? "gateway-warning" : undefined}
          />
          <StatusMetric
            label={`${t("今日")} Token`}
            value={formatCompactTokenAmount(stats.todayTokens)}
            detail={`${t("缓存")} ${formatCompactTokenAmount(stats.cachedTokens)} · ${t("推理")} ${formatCompactTokenAmount(stats.reasoningTokens)}`}
          />
          <StatusMetric
            label={t("预计费用")}
            value={formatUsd(stats.todayCost)}
          />
        </dl>
      </CardContent>
    </Card>
  );
}

function PoolBucket({
  label,
  value,
  knownCount,
  bucketCount,
  tone,
}: {
  label: string;
  value: number | null;
  knownCount: number;
  bucketCount: number;
  tone: "emerald" | "blue";
}) {
  const percent = value == null ? null : Math.max(0, Math.min(100, value));

  return (
    <div className="pool-bucket" data-tone={tone}>
      <div className="flex min-w-0 items-baseline gap-2 text-xs font-medium">
        <span>{label}</span>
        <span className="font-normal tabular-nums text-muted-foreground">{knownCount}/{bucketCount}</span>
        <span
          className="pool-gauge ml-auto text-base font-semibold tabular-nums"
          role={percent == null ? undefined : "meter"}
          aria-label={percent == null ? undefined : label}
          aria-valuenow={percent ?? undefined}
          aria-valuemin={percent == null ? undefined : 0}
          aria-valuemax={percent == null ? undefined : 100}
        >
          {formatPercent(percent)}
        </span>
      </div>
      <div aria-hidden="true" className="pool-track">
        {percent != null && <span style={{ width: `${percent}%` }} />}
      </div>
    </div>
  );
}

export function DashboardPoolRemaining({
  primary,
  secondary,
  primaryKnownCount,
  primaryBucketCount,
  secondaryKnownCount,
  secondaryBucketCount,
  isLoading,
}: DashboardPoolRemainingProps) {
  const { t } = useI18n();

  if (isLoading) {
    return <Skeleton className="min-h-40 rounded-xl" />;
  }

  return (
    <Card className="dashboard-pool-remaining dashboard-primary-panel glass-card rounded-xl py-3.5">
      <CardContent className="flex flex-1 flex-col gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Gauge className="size-[18px] text-primary" />
          {t("账号池剩余")}
        </h2>
        <div className="grid min-w-0 flex-1 content-evenly gap-2">
          <PoolBucket
            label={t("5小时内")}
            value={primary}
            knownCount={primaryKnownCount}
            bucketCount={primaryBucketCount}
            tone="emerald"
          />
          <PoolBucket
            label={t("7天内")}
            value={secondary}
            knownCount={secondaryKnownCount}
            bucketCount={secondaryBucketCount}
            tone="blue"
          />
        </div>
      </CardContent>
    </Card>
  );
}
