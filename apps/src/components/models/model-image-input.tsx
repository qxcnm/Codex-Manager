"use client";

import { ImageIcon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/lib/i18n/provider";
import { manualInputModalities, withImageInput } from "@/lib/model-input-modalities";
import type { ModelResolvedCapabilitiesV2 } from "@/types/model-v2";

interface ModelImageInputProps {
  capabilities: Record<string, unknown> | null;
  resolved?: ModelResolvedCapabilitiesV2;
  sourceLabel: (source: string) => string;
  disabled?: boolean;
  onChange: (json: string) => void;
}

export function ModelImageInput({ capabilities, resolved, sourceLabel, disabled, onChange }: ModelImageInputProps) {
  const { t } = useI18n();
  const manual = capabilities ? manualInputModalities(capabilities) : undefined;
  // A stored override hides the automatic result. Do not present it as a fresh lookup.
  const inherited = resolved?.inputSource !== "stored" ? resolved?.inputModalities : undefined;
  const inputs = manual ?? inherited;
  const mode = !manual ? "auto" : manual.includes("image") ? "on" : "off";

  const inputSource = manual ? t("手动设置") : inherited && resolved ? sourceLabel(resolved.inputSource) : null;

  function setMode([value]: readonly string[]) {
    if (!capabilities || mode === value || (value !== "auto" && value !== "on" && value !== "off")) return;
    const next = withImageInput(capabilities, value, inputs ?? resolved?.inputModalities ?? ["text"]);
    onChange(JSON.stringify(next, null, 2));
  }

  return (
    <div className="space-y-2 rounded-lg border bg-muted/25 px-3 py-2.5" data-testid="model-resolved-capabilities">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          <ImageIcon className="size-4 text-muted-foreground" />{t("图像输入")}
        </span>
        <ToggleGroup
          aria-label={t("图像输入")} value={[mode]} onValueChange={setMode}
          disabled={disabled || !capabilities} size="sm" spacing={0} variant="outline"
          className="max-w-full"
        >
          {[["auto", t("自动识别")], ["on", t("启用")], ["off", t("禁用")]].map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} className="h-auto min-h-7 shrink whitespace-normal aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {capabilities && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" aria-live="polite">
          <span>{t("输入类型")}：{inputs ? inputs.join(", ") || t("未指定") : t("保存后重新识别")}</span>
          {inputSource && <span>{t("输入来源")}：{inputSource}</span>}
          {resolved && <>
            <span>{t("能力识别来源")}：{sourceLabel(resolved.source)}{resolved.matchedSlug ? ` (${resolved.matchedSlug})` : ""}</span>
            <span>{t("推理来源")}：{sourceLabel(resolved.reasoningSource)}</span>
          </>}
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {capabilities && inputs && !inputs.includes("image") && <strong className="mr-1 text-foreground">{t("当前配置会让 Codex 拒绝图片。")}</strong>}
        {t("仅在上游支持图片时启用。保存后重新打开 Codex，若未生效请重新应用模型。")}
      </p>
    </div>
  );
}
