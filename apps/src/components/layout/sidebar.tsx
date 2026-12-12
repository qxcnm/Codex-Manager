"use client";

import Image from "next/image";
import {
  Cable,
  House,
  HeartPulse,
  Users,
  UserCog,
  Key,
  Boxes,
  Database,
  Puzzle,
  WandSparkles,
  FileText,
  FolderKanban,
  Route,
  Settings,
  UserRound,
  Globe,
  ChevronLeft,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { buildStaticRouteUrl } from "@/lib/utils/static-routes";
import { Button } from "@/components/ui/button";
import { useAppStore } from "@/lib/store/useAppStore";
import { useI18n } from "@/lib/i18n/provider";
import { useRuntimeCapabilities } from "@/hooks/useRuntimeCapabilities";
import {
  getAllowedTopLevelRouteSections,
  getTopLevelRouteLabel,
  type TopLevelRoutePath,
} from "@/lib/app-shell/top-level-routes";
import { resolveSessionRole, useAppSession } from "@/hooks/useAppSession";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

const NAV_ITEM_BY_PATH = new Map<TopLevelRoutePath, { icon: LucideIcon }>([
  ["/", { icon: House }],
  ["/accounts", { icon: Users }],
  ["/account-manager", { icon: UserCog }],
  ["/aggregate-api", { icon: Database }],
  ["/apikeys", { icon: Key }],
  ["/platform-mode", { icon: Cable }],
  ["/projects", { icon: FolderKanban }],
  ["/models", { icon: Boxes }],
  ["/model-groups", { icon: Route }],
  ["/plugins", { icon: Puzzle }],
  ["/skills", { icon: WandSparkles }],
  ["/logs", { icon: FileText }],
  ["/service-health", { icon: HeartPulse }],
  ["/settings", { icon: Settings }],
  ["/proxy-settings", { icon: Globe }],
  ["/author", { icon: UserRound }],
]);

type SidebarNavItem = {
  href: TopLevelRoutePath;
  icon: LucideIcon;
};

const NavItem = memo(({
  item,
  isActive,
  isSidebarOpen,
  onNavigate,
  itemName,
}: {
  item: SidebarNavItem,
  isActive: boolean,
  isSidebarOpen: boolean,
  onNavigate: (href: TopLevelRoutePath, event: MouseEvent<HTMLAnchorElement>) => void,
  itemName: string,
}) => (
  <a
    href={buildStaticRouteUrl(item.href)}
    onClick={(event) => onNavigate(item.href, event)}
    aria-current={isActive ? "page" : undefined}
    aria-label={itemName}
    title={itemName}
    className={cn(
      "group/nav relative flex min-h-8 items-center gap-3 overflow-hidden rounded-md px-3 py-1 text-sm font-medium transition-colors hover:bg-primary/6 hover:text-foreground xl:min-h-9",
      "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-primary",
      !isSidebarOpen && "justify-center px-0",
      isActive
        ? "bg-primary/10 text-primary hover:text-primary"
        : "text-foreground/75",
    )}
  >
    {isActive ? <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary" /> : null}
    <item.icon className="size-[18px] shrink-0" />
    {isSidebarOpen && (
      <span className="min-w-0 truncate">{itemName}</span>
    )}
  </a>
));

NavItem.displayName = "NavItem";

function handleNavKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!(event.target instanceof HTMLAnchorElement)) return;
  const links = Array.from(event.currentTarget.querySelectorAll("a"));
  const index = links.indexOf(event.target);
  let next: number;
  switch (event.key) {
    case "Home": next = 0; break;
    case "End": next = links.length - 1; break;
    case "ArrowDown": next = Math.min(index + 1, links.length - 1); break;
    case "ArrowUp": next = Math.max(index - 1, 0); break;
    default: return;
  }
  event.preventDefault();
  links[next]?.focus();
}

export function Sidebar({ drawerOpen, onGoToContent }: {
  drawerOpen: boolean;
  onGoToContent: (path: TopLevelRoutePath) => void;
}) {
  const { t } = useI18n();
  const [logoFailed, setLogoFailed] = useState(false);
  const navScrollRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const isSidebarOpen = useAppStore((state) => state.isSidebarOpen);
  const currentShellPath = useAppStore((state) => state.currentShellPath);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const openCodexCliGuide = useAppStore((state) => state.openCodexCliGuide);
  const { isDesktopRuntime } = useRuntimeCapabilities();
  const { data: session, isLoading: isSessionLoading } = useAppSession();
  const role = resolveSessionRole(session, isSessionLoading, isDesktopRuntime);
  const brandTitle = isSidebarOpen ? t("重新打开 Codex 引导") : "CodexManager";
  const toggleTitle = isSidebarOpen ? t("收起侧边栏") : t("展开侧边栏");
  const routeAccess = useMemo(
    () => ({ role, mode: session?.mode ?? null, isDesktopRuntime }),
    [isDesktopRuntime, role, session?.mode],
  );

  const handleNavigate = useCallback(
    (href: TopLevelRoutePath, event: MouseEvent<HTMLAnchorElement>) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();
      onGoToContent(href);
    },
    [onGoToContent],
  );

  const dismissDrawer = () => {
    setSidebarOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
  };

  const handleDrawerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      dismissDrawer();
    } else if (event.key === "Tab") {
      if (event.shiftKey && event.target === brandRef.current) {
        event.preventDefault();
        toggleRef.current?.focus();
      } else if (!event.shiftKey && event.target === toggleRef.current) {
        event.preventDefault();
        brandRef.current?.focus();
      }
    }
  };

  const renderedItems = useMemo(() => {
    const sections = getAllowedTopLevelRouteSections(routeAccess);
    const showGroups = sections.length > 5;

    return sections.map((section, index) => {
      const items: SidebarNavItem[] = section.routes.flatMap((route) => {
        const item = NAV_ITEM_BY_PATH.get(route.path);
        return item ? [{ href: route.path, icon: item.icon }] : [];
      });
      if (items.length === 0) return null;

      return (
        <div
          key={section.id}
          className={cn(
            "grid gap-0.5",
            showGroups && index > 0 && "mt-1.5 border-t border-border/60 pt-1.5",
          )}
        >
          {showGroups && isSidebarOpen && items.length > 1 ? (
            <div className="px-3 text-[11px] font-semibold text-muted-foreground">
              {t(section.label)}
            </div>
          ) : null}
          {items.map((item) => {
            const itemName = t(getTopLevelRouteLabel(item.href, routeAccess));
            return (
              <NavItem
                key={item.href}
                item={item}
                itemName={itemName}
                isActive={item.href === currentShellPath}
                isSidebarOpen={isSidebarOpen}
                onNavigate={handleNavigate}
              />
            );
          })}
        </div>
      );
    });
  }, [currentShellPath, handleNavigate, isSidebarOpen, routeAccess, t]);

  useLayoutEffect(() => {
    if (!drawerOpen) return;
    const active = navScrollRef.current?.querySelector<HTMLAnchorElement>('[aria-current="page"]');
    (active ?? toggleRef.current)?.focus();
  }, [drawerOpen]);

  useEffect(() => {
    const nav = navScrollRef.current;
    const target = nav?.contains(document.activeElement)
      ? document.activeElement
      : nav?.querySelector('[aria-current="page"]');
    target?.scrollIntoView({ block: "nearest" });
  }, [renderedItems]);

  return (
    <div
      data-slot="app-sidebar"
      className={cn(
        "relative z-20 flex shrink-0 flex-col glass-sidebar",
        drawerOpen ? "z-[42]" : "focus-within:z-40",
        isSidebarOpen ? "w-[220px] xl:w-[248px]" : "w-[60px] xl:w-[72px]"
      )}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen || undefined}
      aria-label={drawerOpen ? "CodexManager" : undefined}
      onKeyDown={drawerOpen ? handleDrawerKeyDown : undefined}
    >
      {drawerOpen ? (
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-full w-[calc(100vw-100%)] bg-black/30"
          onClick={dismissDrawer}
        />
      ) : (
        <Button
          type="button"
          className="pointer-events-none absolute left-2 top-2 z-30 max-w-[calc(100vw-1rem)] opacity-0 focus:pointer-events-auto focus:opacity-100"
          onClick={() => onGoToContent(currentShellPath)}
        >
          <span className="truncate">
            {t("跳至")} {t(getTopLevelRouteLabel(currentShellPath, routeAccess))}
          </span>
        </Button>
      )}
      <div
        aria-hidden="true"
        data-slot="app-sidebar-motion-edge"
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 z-20 w-px bg-border/70 transition-transform duration-300 ease-out will-change-transform motion-reduce:transition-none",
          isSidebarOpen
            ? "translate-x-[calc(220px-1px)] xl:translate-x-[calc(248px-1px)]"
            : "translate-x-[calc(60px-1px)] xl:translate-x-[calc(72px-1px)]",
        )}
      />
      <div
        className={cn(
          "flex h-[var(--shell-header-height)] shrink-0 items-center border-b border-border/55",
          isSidebarOpen ? "px-3.5" : "px-2 xl:px-2.5"
        )}
      >
        <Button
          ref={brandRef}
          type="button"
          variant="ghost"
          onClick={openCodexCliGuide}
          title={brandTitle}
          aria-label={brandTitle}
          className={cn(
            "flex h-auto w-full items-center gap-2.5 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-primary/5",
            isSidebarOpen ? "justify-start px-2 text-left" : "justify-center px-0"
          )}
        >
          <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-primary/20 bg-card text-primary">
            {logoFailed ? (
              <span className="text-sm font-bold">CM</span>
            ) : (
              <Image
                src="/logo.png"
                alt="CodexManager"
                width={48}
                height={48}
                className="h-full w-full object-cover"
                onError={() => setLogoFailed(true)}
              />
            )}
          </div>
          {isSidebarOpen && (
            <div className="flex flex-col overflow-hidden animate-in fade-in slide-in-from-left-1 duration-200 motion-reduce:animate-none">
              <span className="truncate text-sm font-semibold text-foreground">CodexManager</span>
              <span className="truncate text-xs text-muted-foreground">
                {t("账号池 · 路由管理")}
              </span>
            </div>
          )}
        </Button>
      </div>

      <div
        ref={navScrollRef}
        data-slot="app-sidebar-scroll"
        className="sidebar-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
      >
        <nav id="shell-navigation" className="px-2.5" aria-label="CodexManager" onKeyDown={handleNavKeyDown}>
          {renderedItems}
        </nav>
      </div>

      <div
        className={cn(
          "shrink-0 border-t border-border/55 p-2.5",
          !isSidebarOpen && "flex justify-center",
        )}
      >
        <Button
          ref={toggleRef}
          variant="ghost"
          size="icon"
          className={cn(
            "h-9 rounded-md border border-transparent text-muted-foreground hover:border-primary/20 hover:text-primary",
            isSidebarOpen
              ? "w-full justify-start gap-3 px-3"
              : "w-9 justify-center px-0",
          )}
          title={toggleTitle}
          aria-label={toggleTitle}
          aria-controls="shell-navigation"
          aria-expanded={isSidebarOpen}
          onClick={toggleSidebar}
        >
          {isSidebarOpen ? (
            <>
              <ChevronLeft className="h-4 w-4 shrink-0" />
              <span className="text-sm">{t("收起侧边栏")}</span>
            </>
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0" />
          )}
        </Button>
      </div>
    </div>
  );
}
