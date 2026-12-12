"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Header } from "@/components/layout/header";
import { PageKeepAliveViewport } from "@/components/layout/page-keep-alive-viewport";
import { RouteTransitionOverlay } from "@/components/layout/route-transition-overlay";
import { Sidebar } from "@/components/layout/sidebar";
import type { TopLevelRoutePath } from "@/lib/app-shell/top-level-routes";
import { useAppStore } from "@/lib/store/useAppStore";
import { normalizeRoutePath } from "@/lib/utils/static-routes";

const TRAY_PREVIEW_PATH = "/tray-preview";
const NARROW_VIEWPORT_QUERY = "(max-width: 639px)";

export function isTrayPreviewPath(pathname: string): boolean {
  return normalizeRoutePath(pathname) === TRAY_PREVIEW_PATH;
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isTrayPreview = isTrayPreviewPath(pathname);
  const mainRef = useRef<HTMLElement>(null);
  const scrollPositions = useRef(new Map<TopLevelRoutePath, number>());
  const pendingMainFocus = useRef(false);
  const currentShellPath = useAppStore((state) => state.currentShellPath);
  const desktopSidebarOpen = useRef<boolean | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  const isSidebarOpen = useAppStore((state) => state.isSidebarOpen);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const navigateShellPath = useAppStore((state) => state.navigateShellPath);
  const drawerOpen = isNarrow && isSidebarOpen;

  useEffect(() => {
    document.documentElement.classList.toggle("tray-preview-mode", isTrayPreview);
    document.body.classList.remove("tray-preview-mode");
    return () => {
      document.documentElement.classList.remove("tray-preview-mode");
      document.body.classList.remove("tray-preview-mode");
    };
  }, [isTrayPreview]);

  useLayoutEffect(() => {
    const narrowViewport = window.matchMedia(NARROW_VIEWPORT_QUERY);
    const collapseSidebar = () => {
      setIsNarrow(narrowViewport.matches);
      if (narrowViewport.matches && desktopSidebarOpen.current === null) {
        desktopSidebarOpen.current = useAppStore.getState().isSidebarOpen;
      }
      if (narrowViewport.matches) {
        setSidebarOpen(false);
      } else if (desktopSidebarOpen.current !== null) {
        setSidebarOpen(desktopSidebarOpen.current);
        desktopSidebarOpen.current = null;
      }
    };

    collapseSidebar();
    narrowViewport.addEventListener("change", collapseSidebar);
    return () => {
      narrowViewport.removeEventListener("change", collapseSidebar);
    };
  }, [setSidebarOpen]);

  const goToContent = useCallback((path: TopLevelRoutePath) => {
    if (!drawerOpen && path === currentShellPath) {
      mainRef.current?.focus({ preventScroll: true });
      return;
    }
    // Wait for the new title and for the content to stop being inert.
    pendingMainFocus.current = true;
    if (drawerOpen) setSidebarOpen(false);
    if (path !== currentShellPath) navigateShellPath(path);
  }, [currentShellPath, drawerOpen, navigateShellPath, setSidebarOpen]);

  // All keep-alive panels share one scroller. Capture it before React hides
  // the outgoing panel and the browser clamps its scroll offset or drops focus.
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    return useAppStore.subscribe((state, previous) => {
      if (state.currentShellPath === previous.currentShellPath) return;
      scrollPositions.current.set(previous.currentShellPath, main.scrollTop);
      if (main.contains(document.activeElement)) pendingMainFocus.current = true;
      if (isNarrow && state.isSidebarOpen) {
        pendingMainFocus.current = true;
        setSidebarOpen(false);
      }
    });
  }, [isNarrow, isTrayPreview, setSidebarOpen]);

  useLayoutEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = scrollPositions.current.get(currentShellPath) ?? 0;
    }
  }, [currentShellPath]);

  useLayoutEffect(() => {
    if (!drawerOpen && pendingMainFocus.current) {
      pendingMainFocus.current = false;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [currentShellPath, drawerOpen]);

  if (isTrayPreview) {
    return <main className="h-screen overflow-hidden bg-transparent">{children}</main>;
  }

  return (
    <div
      className="console-shell flex h-screen overflow-hidden"
      data-command-center="true"
    >
      <div className={drawerOpen ? "flex w-(--sidebar-rail-width) shrink-0" : "flex shrink-0"}>
        <Sidebar drawerOpen={drawerOpen} onGoToContent={goToContent} />
      </div>
      <div
        data-slot="app-main-column"
        inert={drawerOpen}
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div
          data-slot="app-main-surface"
          className="flex h-full w-full flex-col"
        >
          <Header />
          <main
            ref={mainRef}
            tabIndex={-1}
            aria-labelledby="shell-page-title"
            className="relative min-w-0 flex-1 overflow-y-auto px-4 pb-5 pt-2 no-scrollbar focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-primary lg:px-6 lg:pb-6 lg:pt-3"
          >
            <RouteTransitionOverlay />
            <PageKeepAliveViewport initialChildren={children} />
          </main>
        </div>
      </div>
    </div>
  );
}
