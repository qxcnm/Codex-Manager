"use client";

import { useMemo, useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { findBestMatchingModel } from "@/lib/api/model-catalog";
import { useI18n } from "@/lib/i18n/provider";
import type { ModelInfo } from "@/types";

interface ApiKeyModelSelectProps {
  models: readonly ModelInfo[];
  value: string;
  onValueChange: (slug: string) => void;
  disabled: boolean;
  invalid: boolean;
}

export function ApiKeyModelSelect({
  models,
  value,
  onValueChange,
  disabled,
  invalid,
}: ApiKeyModelSelectProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const labels = useMemo(() => {
    const choices = new Map([["auto", t("跟随请求")]]);
    // Keep the exact existing slug, including external models and long aliases.
    // A prefix match supplies a label only; it must never change the saved value.
    if (value && value !== "auto") {
      choices.set(value, findBestMatchingModel(models, value)?.displayName || value);
    }
    for (const model of models) {
      if (
        model.slug && model.slug !== "auto" &&
        model.supportedInApi && model.supportsTextGeneration !== false
      ) {
        choices.set(model.slug, model.displayName || model.slug);
      }
    }
    return choices;
  }, [models, t, value]);
  const items = useMemo(() => Array.from(labels.keys()), [labels]);

  return (
    <Combobox.Root<string>
      items={items}
      autoHighlight
      value={value || "auto"}
      disabled={disabled}
      onValueChange={(slug) => {
        if (slug) onValueChange(slug === "auto" ? "" : slug);
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      itemToStringLabel={(slug) => labels.get(slug) || slug}
      filter={(slug, search) => {
        const term = search.trim().toLowerCase();
        return (
          slug.toLowerCase().includes(term) ||
          (labels.get(slug) || "").toLowerCase().includes(term)
        );
      }}
    >
      <Combobox.Trigger
        id="api-key-model"
        aria-invalid={invalid}
        aria-describedby={invalid ? "api-key-model-error" : undefined}
        className="flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-control-border bg-control-surface px-2.5 text-left text-sm hover:bg-control-surface-hover focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 aria-invalid:border-destructive"
      >
        <span className="truncate">{labels.get(value || "auto")}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="start" sideOffset={4} className="isolate z-50">
          <Combobox.Popup
            aria-label={t("绑定模型 (可选)")}
            className="flex max-h-[min(22rem,var(--available-height))] w-[max(16rem,var(--anchor-width))] max-w-[var(--available-width)] flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg"
          >
            <div className="flex shrink-0 items-center gap-2 border-b px-2">
              <Search className="size-4 text-muted-foreground" />
              <Combobox.Input
                ref={inputRef}
                aria-label={t("搜索模型")}
                placeholder={t("搜索模型名称或标识")}
                className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
              {query && (
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  className="size-7"
                  aria-label={t("清空模型搜索")}
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
            <Combobox.Empty className="p-3 text-center text-sm text-muted-foreground empty:hidden">
              {t("没有匹配的模型")}
            </Combobox.Empty>
            <Combobox.List className="min-h-0 overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(slug: string) => (
                <Combobox.Item
                  key={slug}
                  value={slug}
                  className="flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="min-w-0 wrap-anywhere">
                    {labels.get(slug)}
                    {slug !== "auto" && slug !== labels.get(slug) && (
                      <span className="block font-mono text-xs text-muted-foreground">{slug}</span>
                    )}
                  </span>
                  <Combobox.ItemIndicator><Check className="size-4" /></Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
