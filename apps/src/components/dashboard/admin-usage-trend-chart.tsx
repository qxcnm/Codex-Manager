"use client";

import {
  useEffect,
  useMemo,
  useState,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { ChartNoAxesCombined, Check, LoaderCircle, RotateCcw } from "lucide-react";
import {
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  estimateChartYAxisWidth,
  formatCompactTokenAmount,
} from "@/lib/dashboard/format";
import type { AppLocale } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/provider";
import type {
  DashboardAdminUsageSummary,
  DashboardTokenUsage,
  DashboardUsageSeriesPoint,
} from "@/types";

export type AdminUsageGranularity = "day" | "hour";
type AdminUsageMetric = "tokens" | "requests";

const MODEL_SERIES_COLORS = [
  "var(--usage-series-1)",
  "var(--usage-series-2)",
  "var(--usage-series-3)",
  "var(--usage-series-4)",
  "var(--usage-series-5)",
  "var(--usage-series-6)",
  "var(--usage-series-7)",
  "var(--usage-series-8)",
] as const;
const MAX_SELECTED_MODELS = 5;

const SUPPORTED_INTL_LOCALES = ["zh-CN", "en-US", "ru-RU", "ko-KR"] as const;
const INTL_LOCALE_BY_APP_LOCALE: Record<Exclude<AppLocale, "zh-CN">, string> = {
  en: "en-US",
  ru: "ru-RU",
  ko: "ko-KR",
};

function intlLocaleFromAppLocale(locale: AppLocale): string {
  if (
    SUPPORTED_INTL_LOCALES.includes(
      locale as (typeof SUPPORTED_INTL_LOCALES)[number],
    )
  ) {
    return locale;
  }
  return INTL_LOCALE_BY_APP_LOCALE[locale as Exclude<AppLocale, "zh-CN">] ?? "zh-CN";
}

function metricValue(usage: DashboardTokenUsage, metric: AdminUsageMetric): number {
  return metric === "requests" ? usage.requestCount : usage.totalTokens;
}

function finiteChartIndex(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function fallbackSeries(summary: DashboardAdminUsageSummary): DashboardUsageSeriesPoint[] {
  if (summary.seriesUsage.length > 0) {
    return summary.seriesUsage;
  }
  return summary.dailyUsage.map((point) => ({
    bucketStartTs: point.dayStartTs,
    bucketEndTs: point.dayEndTs,
    usage: point.usage,
  }));
}

export function useAdminUsageChartSelection() {
  const [metric, setMetric] = useState<AdminUsageMetric>("tokens");
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [showTotal, setShowTotal] = useState(false);
  return { metric, setMetric, selectedModels, setSelectedModels, showTotal, setShowTotal };
}

export function AdminUsageTrendChart({
  summary,
  selection,
  granularity,
  onGranularityChange,
  hourlyAvailable,
  isRefreshing,
}: {
  summary: DashboardAdminUsageSummary;
  selection: ReturnType<typeof useAdminUsageChartSelection>;
  granularity: AdminUsageGranularity;
  onGranularityChange: (granularity: AdminUsageGranularity) => void;
  hourlyAvailable: boolean;
  isRefreshing: boolean;
}) {
  const { t, locale } = useI18n();
  const { metric, setMetric, selectedModels, setSelectedModels, showTotal, setShowTotal } = selection;
  const [hoveredModel, setHoveredModel] = useState<string | null>(null);
  const [zoomWindow, setZoomWindow] = useState<{
    startIndex: number;
    endIndex: number;
  } | null>(null);

  const rankedModelSeries = useMemo(
    () =>
      [...summary.modelUsage].sort((left, right) => {
        const valueDifference =
          metricValue(right.usage, metric) - metricValue(left.usage, metric);
        return valueDifference !== 0
          ? valueDifference
          : left.model.localeCompare(right.model);
      }),
    [metric, summary.modelUsage],
  );
  const availableModelNames = useMemo(
    () => rankedModelSeries.map((series) => series.model),
    [rankedModelSeries],
  );
  const stableModelIndexByName = useMemo(
    () =>
      new Map(
        summary.modelUsage.map((series, index) => [series.model, index] as const),
      ),
    [summary.modelUsage],
  );
  const activeModels = useMemo(() => {
    const available = new Set(availableModelNames);
    const retained = selectedModels.filter((model) => available.has(model));
    return retained.length > 0
      ? retained.slice(0, MAX_SELECTED_MODELS)
      : availableModelNames.slice(0, Math.min(3, MAX_SELECTED_MODELS));
  }, [availableModelNames, selectedModels]);
  const activeModelSet = useMemo(() => new Set(activeModels), [activeModels]);
  const modelDefinitions = useMemo(
    () =>
      activeModels.map((model) => {
        const stableIndex = stableModelIndexByName.get(model) ?? 0;
        return {
          model,
          key: `model${stableIndex}`,
          color: MODEL_SERIES_COLORS[stableIndex % MODEL_SERIES_COLORS.length],
          usageByBucket: new Map(
            summary.modelUsage[stableIndex].points.map((point) => [
              point.bucketStartTs,
              point.usage,
            ]),
          ),
        };
      }),
    [activeModels, stableModelIndexByName, summary.modelUsage],
  );
  const points = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(intlLocaleFromAppLocale(locale), {
      month: "2-digit",
      day: "2-digit",
      ...(granularity === "hour"
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : {}),
    });
    return fallbackSeries(summary).map(({ bucketStartTs, usage }) => {
      const date = new Date(bucketStartTs * 1_000);
      const label = Number.isNaN(date.getTime()) ? "--" : formatter.format(date);
      return { bucketStartTs, usage, label };
    });
  }, [granularity, locale, summary]);
  const shouldShowTotal = showTotal || modelDefinitions.length === 0;
  const hasUsageActivity =
    points.some(
      ({ usage }) => usage.requestCount > 0 || usage.totalTokens > 0,
    ) ||
    summary.modelUsage.some(
      ({ usage }) => usage.requestCount > 0 || usage.totalTokens > 0,
    );
  const chartConfig = useMemo(() => {
    const config: ChartConfig = {
      total: {
        label: t("全部模型"),
        color: modelDefinitions.length === 0 ? "var(--primary)" : "var(--usage-total-line)",
      },
    };
    for (const definition of modelDefinitions) {
      config[definition.key] = {
        label: definition.model,
        color: definition.color,
      };
    }
    return config;
  }, [modelDefinitions, t]);

  const chartData = useMemo(() => {
    return points.map(({ bucketStartTs, label, usage }) => {
      const row: Record<string, number | string> = {
        bucketStartTs,
        label,
        name: label,
        total: metricValue(usage, metric),
      };
      for (const { key, usageByBucket } of modelDefinitions) {
        const modelUsage = usageByBucket.get(bucketStartTs);
        row[key] = modelUsage ? metricValue(modelUsage, metric) : 0;
      }
      return row;
    });
  }, [metric, modelDefinitions, points]);

  const normalizedZoomWindow = useMemo(() => {
    if (chartData.length === 0) return null;
    const startIndex = Math.max(
      0,
      Math.min(finiteChartIndex(zoomWindow?.startIndex, 0), chartData.length - 1),
    );
    const endIndex = Math.max(
      startIndex,
      Math.min(
        finiteChartIndex(zoomWindow?.endIndex, chartData.length - 1),
        chartData.length - 1,
      ),
    );
    return { startIndex, endIndex };
  }, [chartData.length, zoomWindow?.endIndex, zoomWindow?.startIndex]);
  const visibleStartIndex = normalizedZoomWindow?.startIndex ?? 0;
  const visibleEndIndex =
    normalizedZoomWindow?.endIndex ?? Math.max(0, chartData.length - 1);
  const visibleChartData = useMemo(
    () => chartData.slice(visibleStartIndex, visibleEndIndex + 1),
    [chartData, visibleEndIndex, visibleStartIndex],
  );
  const hasZoomWindow =
    chartData.length > 1 &&
    (visibleStartIndex > 0 || visibleEndIndex < chartData.length - 1);
  const visibleRangeLabel =
    visibleChartData.length > 0
      ? `${String(visibleChartData[0]?.label ?? "")} – ${String(
          visibleChartData[visibleChartData.length - 1]?.label ?? "",
        )}`
      : "";
  const chartInstanceKey = [
    summary.rangeStartTs,
    summary.rangeEndTs,
    granularity,
    summary.seriesBucketSeconds,
    chartData.length,
  ].join(":");

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setZoomWindow(null);
    });
    return () => {
      active = false;
    };
  }, [summary.rangeEndTs, summary.rangeStartTs, summary.seriesBucketSeconds]);

  const formatMetric = useMemo(() => {
    if (metric === "tokens") return formatCompactTokenAmount;
    const formatter = new Intl.NumberFormat(intlLocaleFromAppLocale(locale), {
      notation: "compact",
      maximumFractionDigits: 1,
    });
    return (value: number) => formatter.format(Math.max(0, value));
  }, [locale, metric]);
  const yAxisWidth = useMemo(() => {
    const values = [0];
    for (const row of visibleChartData) {
      if (shouldShowTotal) values.push(Number(row.total));
      for (const { key } of modelDefinitions) values.push(Number(row[key] ?? 0));
    }
    return estimateChartYAxisWidth(values, formatMetric);
  }, [formatMetric, modelDefinitions, shouldShowTotal, visibleChartData]);

  const handleWheelZoom = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (chartData.length <= 2) return;
    event.preventDefault();
    const currentCount = visibleEndIndex - visibleStartIndex + 1;
    const minCount = Math.min(granularity === "hour" ? 8 : 3, chartData.length);
    const step = Math.max(1, Math.round(currentCount * 0.2));
    const nextCount =
      event.deltaY < 0
        ? Math.max(minCount, currentCount - step)
        : Math.min(chartData.length, currentCount + step);
    if (nextCount === currentCount) return;

    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio =
      bounds.width > 0
        ? Math.min(Math.max((event.clientX - bounds.left) / bounds.width, 0), 1)
        : 0.5;
    const focalIndex = visibleStartIndex + Math.round((currentCount - 1) * ratio);
    let nextStartIndex = focalIndex - Math.floor((nextCount - 1) * ratio);
    let nextEndIndex = nextStartIndex + nextCount - 1;
    if (nextStartIndex < 0) {
      nextStartIndex = 0;
      nextEndIndex = nextCount - 1;
    }
    if (nextEndIndex > chartData.length - 1) {
      nextEndIndex = chartData.length - 1;
      nextStartIndex = Math.max(0, nextEndIndex - nextCount + 1);
    }
    setZoomWindow({ startIndex: nextStartIndex, endIndex: nextEndIndex });
  };

  const toggleModel = (model: string) => {
    if (activeModelSet.has(model)) {
      if (activeModels.length <= 1) return;
      setSelectedModels(activeModels.filter((item) => item !== model));
      return;
    }
    if (activeModels.length >= MAX_SELECTED_MODELS) return;
    setSelectedModels([...activeModels, model]);
  };
  const totalMetricForRange = useMemo(
    () => points.reduce((total, point) => total + metricValue(point.usage, metric), 0),
    [metric, points],
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            value={[granularity]}
            size="sm"
            spacing={1}
            aria-label={t("时间粒度")}
            title={
              hourlyAvailable ? undefined : t("小时曲线最多支持 31 天区间")
            }
            onValueChange={([value]) => {
              if (value !== "day" && value !== "hour") return;
              setZoomWindow(null);
              onGranularityChange(value);
            }}
          >
            {(["day", "hour"] as const).map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                disabled={value === "hour" && !hourlyAvailable}
              >
                {value === "day" ? t("按天") : t("按小时")}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup
            value={[metric]}
            size="sm"
            spacing={1}
            aria-label={t("指标")}
            onValueChange={([value]) => {
              if (value === "tokens" || value === "requests") setMetric(value);
            }}
          >
            {(["tokens", "requests"] as const).map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
              >
                {value === "tokens" ? t("Token") : t("请求数")}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {hasZoomWindow ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setZoomWindow(null)}
            >
              <RotateCcw data-icon="inline-start" />
              {t("重置缩放")}
            </Button>
          ) : null}
        </div>
        {isRefreshing ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-primary">
            <LoaderCircle className="size-3 animate-spin" />
            {t("正在更新曲线")}
          </span>
        ) : null}
      </div>

      {hasUsageActivity && availableModelNames.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex shrink-0 items-center gap-2">
            <div className="text-xs font-medium text-muted-foreground">
              {t("模型曲线")} · {t("已选 {selected}/{max}", {
                selected: activeModels.length,
                max: MAX_SELECTED_MODELS,
              })}
            </div>
            {selectedModels.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={() => setSelectedModels([])}
              >
                <RotateCcw data-icon="inline-start" />
                {t("恢复默认")}
              </Button>
            ) : null}
          </div>
          <div
            className="flex min-w-0 w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:w-auto sm:flex-1"
            aria-label={t("模型曲线")}
          >
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
              aria-pressed={showTotal}
              onClick={() => setShowTotal((value) => !value)}
            >
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-(--usage-total-line)">
                {showTotal ? (
                  <Check className="size-3 text-(--usage-total-line)" />
                ) : (
                  <span className="size-1.5 rounded-full bg-(--usage-total-line)" />
                )}
              </span>
              {t("全部模型")}
            </Button>
            {rankedModelSeries.map((series) => {
              const model = series.model;
              const isSelected = activeModelSet.has(model);
              const disabled =
                !isSelected && activeModels.length >= MAX_SELECTED_MODELS;
              const stableIndex = stableModelIndexByName.get(model) ?? 0;
              const color =
                MODEL_SERIES_COLORS[stableIndex % MODEL_SERIES_COLORS.length];
              const value = metricValue(series.usage, metric);
              const formattedValue = formatMetric(value);
              const share =
                totalMetricForRange > 0 ? (value / totalMetricForRange) * 100 : 0;
              return (
                <Button
                  key={model}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="relative h-8 max-w-[19rem] overflow-hidden shrink-0 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground aria-pressed:text-foreground"
                  style={isSelected ? {
                    backgroundColor: `color-mix(in srgb, ${color} 9%, var(--card-solid))`,
                  } : undefined}
                  aria-label={`${model}: ${formattedValue}, ${share.toFixed(1)}%`}
                  aria-pressed={isSelected}
                  disabled={disabled}
                  title={`${model} · ${formattedValue} · ${share.toFixed(1)}%`}
                  onClick={() => toggleModel(model)}
                  onMouseEnter={() => isSelected && setHoveredModel(model)}
                  onMouseLeave={() => setHoveredModel(null)}
                  onFocus={() => isSelected && setHoveredModel(model)}
                  onBlur={() => setHoveredModel(null)}
                >
                  <span
                    className="flex size-4 shrink-0 items-center justify-center rounded-full border"
                    style={{ borderColor: color }}
                    aria-hidden="true"
                  >
                    {isSelected ? (
                      <Check className="size-3" style={{ color }} />
                    ) : (
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 h-0.5"
                    style={{ backgroundColor: color, width: `${Math.min(100, share)}%` }}
                  />
                  <span className="max-w-32 truncate">{model}</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {formattedValue} · {share.toFixed(0)}%
                  </span>
                </Button>
              );
            })}
          </div>
          {activeModels.length >= MAX_SELECTED_MODELS ? (
            <p className="text-[11px] text-muted-foreground">
              {t("最多同时比较 {count} 个模型", {
                count: MAX_SELECTED_MODELS,
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      <div
        className="overflow-hidden"
        onWheel={hasUsageActivity ? handleWheelZoom : undefined}
      >
        <p id="usage-chart-range-help" className="sr-only">
          {t("拖动底部时间滑块调整范围，滚轮可快速缩放")}
        </p>
        {!hasUsageActivity || chartData.length === 0 ? (
          <Empty data-slot="usage-chart-empty" className="min-h-44 py-7">
            <EmptyHeader>
              <EmptyMedia variant="icon"><ChartNoAxesCombined /></EmptyMedia>
              <EmptyTitle>{t(hasUsageActivity ? "暂无模型用量数据" : "所选区间暂无请求")}</EmptyTitle>
              {!hasUsageActivity ? (
                <EmptyDescription>{t("请求产生后，用量趋势会显示在这里。")}</EmptyDescription>
              ) : null}
            </EmptyHeader>
          </Empty>
        ) : (
          <ChartContainer
            config={chartConfig}
            className="h-[clamp(216px,29vh,264px)] w-full bg-transparent py-1"
            initialDimension={{ width: 720, height: 256 }}
            aria-label={t("模型用量趋势图")}
            aria-describedby="usage-chart-range-help usage-chart-visible-range"
          >
            <ComposedChart
              key={chartInstanceKey}
              accessibilityLayer
              data={chartData}
              margin={{ top: 14, right: 20, left: 6, bottom: 6 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="3 5"
              />
              <XAxis
                dataKey="label"
                padding={{ left: 8, right: 24 }}
                tick={{ fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                minTickGap={granularity === "hour" ? 36 : 18}
              />
              <YAxis
                tick={{ fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                width={yAxisWidth}
                tickFormatter={(value) => formatMetric(Number(value))}
              />
              <ChartTooltip
                cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
                itemSorter={(item) => -Number(item.value ?? 0)}
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(value) => value}
                    formatter={(value, name) =>
                      Number(value) === 0 && String(name) !== "total" ? null : (
                        <div className="flex min-w-40 items-center justify-between gap-4">
                          <span className="truncate text-muted-foreground">
                            {String(name) === "total" ? t("全部模型") : String(name)}
                          </span>
                          <span className="font-mono font-medium text-foreground">
                            {formatMetric(Number(value))}
                          </span>
                        </div>
                      )
                    }
                  />
                }
              />
              {shouldShowTotal ? (
                <Line
                  dataKey="total"
                  isAnimationActive={false}
                  name="total"
                  type="monotone"
                  stroke="var(--color-total)"
                  strokeWidth={modelDefinitions.length > 0 ? 1.5 : 2.25}
                  strokeDasharray={modelDefinitions.length > 0 ? "7 5" : undefined}
                  dot={chartData.length === 1 ? { r: 3 } : false}
                  activeDot={{ r: 4, strokeWidth: 2 }}
                />
              ) : null}
              {modelDefinitions.map((definition) => (
                <Line
                  key={definition.model}
                  isAnimationActive={false}
                  dataKey={definition.key}
                  name={definition.model}
                  type="monotone"
                  stroke={`var(--color-${definition.key})`}
                  strokeWidth={2.25}
                  opacity={
                    hoveredModel == null || hoveredModel === definition.model
                      ? 1
                      : 0.18
                  }
                  dot={chartData.length === 1 ? { r: 3 } : false}
                  activeDot={{ r: 4, strokeWidth: 2 }}
                  connectNulls
                />
              ))}
              {chartData.length > 2 ? <Brush
                dataKey="label"
                height={18}
                travellerWidth={10}
                tickFormatter={() => ""}
                startIndex={visibleStartIndex}
                endIndex={visibleEndIndex}
                stroke="var(--primary)"
                fill="var(--muted)"
                onChange={(nextWindow) => {
                  if (
                    typeof nextWindow.startIndex === "number" &&
                    typeof nextWindow.endIndex === "number" &&
                    Number.isFinite(nextWindow.startIndex) &&
                    Number.isFinite(nextWindow.endIndex)
                  ) {
                    setZoomWindow({
                      startIndex: nextWindow.startIndex,
                      endIndex: nextWindow.endIndex,
                    });
                  }
                }}
              /> : null}
            </ComposedChart>
          </ChartContainer>
        )}
      </div>
      {hasUsageActivity && visibleRangeLabel ? (
        <div
          id="usage-chart-visible-range"
          className="text-right text-[11px] text-muted-foreground"
          aria-live="polite"
        >
          {t("当前可视区间")}: {visibleRangeLabel}
        </div>
      ) : null}
    </div>
  );
}
