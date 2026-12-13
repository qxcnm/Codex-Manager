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
import { ThemeGallery } from "@/app/settings/components/theme-gallery";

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
      <Card className="glass-card mission-panel shadow-sm">
        <CardHeader data-setting-target="theme">
          <div className="flex items-center gap-2">
            <Palette className="size-4 text-primary" />
            <CardTitle className="text-base">{t("界面主题")}</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="theme-gallery-panel">
          <ThemeGallery t={t} theme={theme} onThemeChange={onThemeChange} />
        </CardContent>
      </Card>

      <Card className="glass-card mission-panel shadow-sm">
        <CardHeader data-setting-target="appearancePreset">
          <CardTitle className="text-base">{t("样式版本")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 md:grid-cols-2">
          {APPEARANCE_PRESETS.map((item) => {
            const isActive = appearancePreset === item.id;
            return (
              <div key={item.id} data-setting-target={`preset-${item.id}`} className="min-w-0">
                <Button
                  variant="outline"
                  aria-pressed={isActive}
                  onClick={() => onAppearancePresetChange(item.id)}
                  className="theme-option h-full w-full justify-start gap-3 p-3 text-left whitespace-normal"
                >
                  <span className="preset-finishing" data-preset={item.id} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{t(item.name)}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{t(item.description)}</span>
                  </span>
                  {isActive && <Check className="size-4 text-primary" />}
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>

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
    </>
  );
}
