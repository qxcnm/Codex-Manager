"use client";

import { useState } from "react";
import { Check, Minus, MonitorUp, Plus, RotateCcw, Palette } from "lucide-react";
import { APPEARANCE_PRESETS } from "@/lib/appearance";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { THEMES } from "@/app/settings/settings-page-helpers";
import { ThemePreviewSwatch } from "@/app/settings/components/theme-preview-swatch";

type TranslateFn = (key: string) => string;

interface AppearanceTabContentProps {
  t: TranslateFn;
  theme: string | undefined;
  appearancePreset: string | null | undefined;
  isDesktopRuntime: boolean;
  zoomFactor: number;
  onThemeChange: (nextTheme: string) => void;
  onAppearancePresetChange: (nextPreset: string) => void;
  onZoomFactorChange: (nextZoomFactor: number) => void;
}

function normalizeZoomFactor(value: number): number {
  return Math.round(Math.min(1.25, Math.max(0.75, value)) * 20) / 20;
}

export function AppearanceTabContent({
  t,
  theme,
  appearancePreset,
  isDesktopRuntime,
  zoomFactor,
  onThemeChange,
  onAppearancePresetChange,
  onZoomFactorChange,
}: AppearanceTabContentProps) {
  const savedZoom = normalizeZoomFactor(zoomFactor);
  const [draft, setDraft] = useState({ base: savedZoom, value: savedZoom });
  // Sync a new snapshot before painting without remounting the focused slider.
  if (draft.base !== savedZoom) {
    setDraft({ base: savedZoom, value: savedZoom });
  }
  const zoomDraft = draft.value;
  const setZoomDraft = (value: number) => setDraft({ base: savedZoom, value });

  const commitZoomFactor = (value: number) => {
    const normalized = normalizeZoomFactor(value);
    setZoomDraft(normalized);
    if (normalized !== savedZoom) {
      onZoomFactorChange(normalized);
    }
  };

  return (
    <>
      {isDesktopRuntime ? (
        <Card className="glass-card mission-panel shadow-sm">
          <CardHeader data-setting-target="zoomFactor">
            <div className="flex items-center gap-2">
              <MonitorUp className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">{t("界面缩放")}</CardTitle>
            </div>
            <CardDescription>{t("调整桌面主窗口的整体显示比例")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9 shrink-0"
                onClick={() => commitZoomFactor(zoomDraft - 0.05)}
                disabled={zoomDraft <= 0.75}
                aria-label={t("缩小界面")}
                title={t("缩小界面")}
              >
                <Minus className="h-4 w-4" />
              </Button>
              <input
                type="range"
                min={75}
                max={125}
                step={5}
                value={Math.round(zoomDraft * 100)}
                onChange={(event) =>
                  setZoomDraft(Number(event.currentTarget.value) / 100)
                }
                onPointerUp={(event) =>
                  commitZoomFactor(Number(event.currentTarget.value) / 100)
                }
                onKeyUp={(event) =>
                  commitZoomFactor(Number(event.currentTarget.value) / 100)
                }
                className="h-2 min-w-0 flex-1 cursor-pointer accent-primary"
                aria-label={t("界面缩放比例")}
              />
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9 shrink-0"
                onClick={() => commitZoomFactor(zoomDraft + 0.05)}
                disabled={zoomDraft >= 1.25}
                aria-label={t("放大界面")}
                title={t("放大界面")}
              >
                <Plus className="h-4 w-4" />
              </Button>
              <div className="w-14 shrink-0 text-right text-sm font-semibold tabular-nums">
                {Math.round(zoomDraft * 100)}%
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-9 w-9 shrink-0"
                onClick={() => commitZoomFactor(1)}
                disabled={zoomDraft === 1}
                aria-label={t("恢复默认缩放")}
                title={t("恢复默认缩放")}
              >
                <RotateCcw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="glass-card mission-panel shadow-sm">
        <CardHeader data-setting-target="appearancePreset">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">{t("样式版本")}</CardTitle>
          </div>
          <CardDescription>{t("在渐变版本和默认版本之间切换")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2">
            {APPEARANCE_PRESETS.map((item) => {
              const isActive = appearancePreset === item.id;
              return (
                <div key={item.id} data-setting-target={`preset-${item.id}`} className="min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onAppearancePresetChange(item.id)}
                    className={cn(
                      "group relative h-full w-full min-w-0 justify-start rounded-lg p-4 text-left whitespace-normal [overflow-wrap:anywhere] transition-all duration-200",
                      isActive
                        ? "border-primary/30 bg-primary/[0.055] shadow-[0_12px_28px_-24px_rgb(var(--primary-rgb)/0.28)] ring-1 ring-primary/10"
                        : "border-border/50 bg-background/45 hover:border-primary/20 hover:bg-accent/20",
                    )}
                  >
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="text-sm font-semibold">{t(item.name)}</div>
                        <p className="text-xs leading-5 text-muted-foreground">
                          {t(item.description)}
                        </p>
                      </div>
                      {isActive ? (
                        <div className="rounded-full bg-primary p-1 text-primary-foreground shadow-sm">
                          <Check className="h-3 w-3" />
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-3 flex items-end gap-2.5">
                      <div
                        className={cn(
                          "h-14 flex-1 rounded-lg border",
                          item.id === "modern"
                            ? "border-primary/10 bg-primary/[0.035]"
                            : "border-border/70 bg-muted/60",
                        )}
                      />
                      <div className="flex w-16 flex-col gap-1.5">
                        <div
                          className={cn(
                            "h-4 rounded-lg border",
                            item.id === "modern"
                              ? "border-primary/10 bg-card/75 shadow-[0_8px_18px_-16px_rgb(var(--primary-rgb)/0.16)]"
                              : "border-border/70 bg-card",
                          )}
                        />
                        <div
                          className={cn(
                            "h-4 rounded-lg border",
                            item.id === "modern"
                              ? "border-primary/10 bg-card/65 shadow-[0_8px_18px_-16px_rgb(var(--primary-rgb)/0.12)]"
                              : "border-border/70 bg-card/80",
                          )}
                        />
                      </div>
                    </div>
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="glass-card mission-panel shadow-sm">
        <CardHeader data-setting-target="theme">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">{t("界面主题")}</CardTitle>
          </div>
          <CardDescription>
            {t("选择您喜爱的配色方案，适配不同工作心情")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {THEMES.map((item) => {
              const isActive = theme === item.id;
              return (
                <div key={item.id} data-setting-target={`theme-${item.id}`} className="min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onThemeChange(item.id)}
                    className={cn(
                      "group relative h-full w-full min-w-0 justify-start rounded-lg p-3 text-left transition-all duration-200",
                      isActive
                        ? "border-primary/45 bg-primary/10 shadow-sm ring-1 ring-primary/20"
                        : "border-border/60 bg-background/55 hover:border-primary/25 hover:bg-accent/30",
                    )}
                  >
                    <div className="flex w-full items-center gap-3">
                      <ThemePreviewSwatch id={item.id} color={item.color} />
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "truncate text-sm font-semibold transition-colors",
                            isActive
                              ? "text-primary"
                              : "text-foreground group-hover:text-primary",
                          )}
                        >
                          {t(item.name)}
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                        </div>
                      </div>
                      {isActive ? (
                        <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                          <Check className="h-3 w-3" />
                        </div>
                      ) : null}
                    </div>
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
