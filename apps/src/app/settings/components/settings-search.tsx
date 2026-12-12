"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/provider";
import {
  buildSettingsSearchIndex,
  searchSettings,
  type SettingDestination,
  type SettingsSearchEntry,
  type SettingsSearchOptions,
} from "../settings-search";

interface SettingsSearchProps {
  rootRef: RefObject<HTMLDivElement | null>;
  options: SettingsSearchOptions;
  onNavigate: (destination: SettingDestination) => void;
}

export function SettingsSearch({ rootRef, options, onNavigate }: SettingsSearchProps) {
  const { t } = useI18n();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [destination, setDestination] = useState<SettingsSearchEntry | null>(null);
  const expanded = open && Boolean(query.trim());
  const index = useMemo(
    () => expanded ? buildSettingsSearchIndex(t, options) : [],
    [expanded, t, options],
  );
  const results = useMemo(() => searchSettings(index, query), [index, query]);
  const active = results[cursor] ? cursor : 0;

  useEffect(() => {
    // Only scroll the popup while browsing. The page moves on selection only.
    const list = listRef.current;
    const item = list?.children[active];
    if (!list || !item) return;
    const bounds = list.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }, [active, results]);

  useEffect(() => {
    if (!destination) return;
    // Wait for Tabs to swap panels. Never click or focus a control: several
    // settings commit on blur, and Enter may still be repeating.
    const frame = requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root || document.activeElement !== inputRef.current) return;
      const row = root.querySelector<HTMLElement>(`[data-setting-target="${destination.target}"]`);
      if (!row || row.closest('[hidden], [inert], [aria-hidden="true"]')) return;
      root.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({
        block: "nearest", inline: "nearest",
      });
      row.tabIndex = -1;
      row.setAttribute("role", "group");
      const name = [destination.tabLabel, destination.label, destination.envKey].filter(Boolean);
      row.setAttribute("aria-label", name.join(" · "));
      row.addEventListener("blur", () => {
        row.removeAttribute("tabindex");
        row.removeAttribute("role");
        row.removeAttribute("aria-label");
      }, { once: true });
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [destination, rootRef]);

  function clear() {
    setQuery("");
    setCursor(0);
    setOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  }

  function select(entry: SettingsSearchEntry) {
    clear();
    setDestination(entry);
    onNavigate(entry);
  }

  const status = results.length
    ? t("找到 {count} 项设置", { count: results.length })
    : t("未找到匹配的设置");

  return (
    <div
      className="relative w-full min-w-0 sm:w-80 sm:max-w-1/2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        role="combobox"
        aria-label={t("搜索设置")}
        placeholder={t("搜索设置")}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={results.length ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        className="h-9 px-9"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            clear();
          }
          if (!results.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setCursor((active + step + results.length) % results.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            select(results[active]);
          }
        }}
      />
      {query && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("清除搜索")}
          className="absolute inset-y-0 right-1 my-auto active:translate-y-0"
          onClick={clear}
        >
          <X aria-hidden />
        </Button>
      )}
      <span role="status" className="sr-only">{expanded && results.length ? status : ""}</span>
      {expanded && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 rounded-lg border bg-[var(--card-solid)] p-1 shadow-lg">
          {!results.length && (
            <p role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{status}</p>
          )}
          <ul
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label={t("搜索设置")}
            className="max-h-[min(46dvh,22rem)] overflow-y-auto overscroll-contain"
            onMouseDown={(event) => event.preventDefault()}
          >
            {results.map((entry, i) => (
              <li
                id={`${listId}-${i}`}
                key={`${entry.target}:${entry.envKey ?? ""}`}
                role="option"
                aria-selected={i === active}
                className="flex cursor-pointer items-start justify-between gap-2 rounded-md px-2.5 py-2 text-sm [overflow-wrap:anywhere] aria-selected:bg-primary/10 aria-selected:text-primary"
                onMouseMove={() => { if (i !== active) setCursor(i); }}
                onClick={() => select(entry)}
              >
                <span className="min-w-0 font-medium">
                  {entry.label}
                  {entry.envKey && <code className="mt-0.5 block break-all text-xs font-normal">{entry.envKey}</code>}
                </span>
                <span className="max-w-2/5 shrink-0 text-right text-xs leading-5 text-muted-foreground">
                  {entry.tabLabel}
                  {entry.disabled && <span className="block">{t("已禁用")}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
