import { thingsDesktop } from "../../lib/things-desktop";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useTransition,
  type ComponentType,
} from "react";
import { ErrorBoundary } from "../ErrorBoundary";
import {
  Bell,
  Database,
  Info,
  Layers,
  Link2,
  ListChecks,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import {
  translateWithFallback,
  useTaskStore,
  type AppData,
} from "@mindwtr/core";

import { useKeybindings } from "../../contexts/keybinding-context";
import { useLanguage } from "../../contexts/language-context";
import { isTauriRuntime } from "../../lib/runtime";
import { maskCalendarSourceUrl as maskCalendarUrl } from "../../lib/external-calendar-source";
import {
  markSettingsOpenTrace,
  wrapSettingsOpenImport,
} from "../../lib/settings-open-diagnostics";
import { buildSettingsLabels } from "./settings/labels";
import {
  buildDesktopSettingsSearchResults,
  clearSettingsRowHighlight,
  expandSettingsSection,
  findSettingsRow,
  highlightSettingsRow,
  type SettingsSearchResult,
} from "./settings/settings-search";
import { LIST_END_GAP } from "./list/list-toolbar";
import { SettingsSidebar } from "./settings/SettingsSidebar";

import { SettingsMainPage } from "./settings/SettingsMainPage";
import { useCalendarSettings } from "./settings/useCalendarSettings";
import { useSettingsAboutPage } from "./settings/useSettingsAboutPage";
import { useSettingsAdvancedPage } from "./settings/useSettingsAdvancedPage";
import { useSettingsDataPage } from "./settings/useSettingsDataPage";
import { useSettingsMainPage } from "./settings/useSettingsMainPage";
import { useSettingsNotificationsPage } from "./settings/useSettingsNotificationsPage";
import { useSyncSettings } from "./settings/useSyncSettings";
import { useConfirmDialog } from "../../hooks/useConfirmDialog";
import { usePerformanceMonitor } from "../../hooks/usePerformanceMonitor";
import { checkBudget } from "../../config/performanceBudgets";
export type SettingsPage =
  | "main"
  | "gtd"
  | "manage"
  | "notifications"
  | "sync"
  | "data"
  | "integrations"
  | "advanced"
  | "about";

const SettingsGtdPage = lazy(
  wrapSettingsOpenImport("page-chunk:gtd", () =>
    import("./settings/SettingsGtdPage").then((m) => ({
      default: m.SettingsGtdPage,
    })),
  ),
);
const SettingsManagePage = lazy(
  wrapSettingsOpenImport("page-chunk:manage", () =>
    import("./settings/SettingsManagePage").then((m) => ({
      default: m.SettingsManagePage,
    })),
  ),
);
const SettingsNotificationsPage = lazy(
  wrapSettingsOpenImport("page-chunk:notifications", () =>
    import("./settings/SettingsNotificationsPage").then((m) => ({
      default: m.SettingsNotificationsPage,
    })),
  ),
);
const SettingsIntegrationsPage = lazy(
  wrapSettingsOpenImport("page-chunk:integrations", () =>
    import("./settings/SettingsIntegrationsPage").then((m) => ({
      default: m.SettingsIntegrationsPage,
    })),
  ),
);
const SettingsSyncPage = lazy(
  wrapSettingsOpenImport("page-chunk:sync", () =>
    import("./settings/SettingsSyncPage").then((m) => ({
      default: m.SettingsSyncPage,
    })),
  ),
);
const SettingsDataPage = lazy(
  wrapSettingsOpenImport("page-chunk:data", () =>
    import("./settings/SettingsDataPage").then((m) => ({
      default: m.SettingsDataPage,
    })),
  ),
);
const SettingsAdvancedPage = lazy(
  wrapSettingsOpenImport("page-chunk:advanced", () =>
    import("./settings/SettingsAdvancedPage").then((m) => ({
      default: m.SettingsAdvancedPage,
    })),
  ),
);
const SettingsAboutPage = lazy(
  wrapSettingsOpenImport("page-chunk:about", () =>
    import("./settings/SettingsAboutPage").then((m) => ({
      default: m.SettingsAboutPage,
    })),
  ),
);

type SettingsViewProps = {
  initialPage?: SettingsPage;
};

const QA_SETTINGS_PAGES = new Set<SettingsPage>(["main", "notifications", "sync", "data"]);

export function SettingsView({ initialPage }: SettingsViewProps = {}) {
  if (thingsDesktop && initialPage && !QA_SETTINGS_PAGES.has(initialPage)) initialPage = "main";
  const perf = usePerformanceMonitor("SettingsView");
  const [page, setPage] = useState<SettingsPage>(initialPage ?? "main");
  const [isPagePending, startPageTransition] = useTransition();

  const selectPage = useCallback((next: SettingsPage) => {
    startPageTransition(() => setPage(next));
  }, [startPageTransition]);

  const [visitedPages, setVisitedPages] = useState(() => new Set<SettingsPage>([initialPage ?? "main"]));
  useEffect(() => {
    setVisitedPages((visited) => visited.has(page) ? visited : new Set([...visited, page]));
  }, [page]);
  const hasVisited = (target: SettingsPage) => page === target || visitedPages.has(target);
  const integrationsLoadEnabled = hasVisited("integrations");
  const syncLoadEnabled = hasVisited("sync") || hasVisited("data");
  const advancedLoadEnabled = hasVisited("advanced");
  useEffect(() => {
    markSettingsOpenTrace("settings-resource-activation", {
      releaseCheck: "v1.3.0/settings-lazy-resources",
      page,
      integrationsLoadEnabled,
      syncLoadEnabled,
      advancedLoadEnabled,
    });
  }, [page, integrationsLoadEnabled, syncLoadEnabled, advancedLoadEnabled]);
  const { language, t: translate } = useLanguage();
  const {
    style: keybindingStyle,
    setStyle: setKeybindingStyle,
    quickAddShortcut: globalQuickAddShortcut,
    setQuickAddShortcut: setGlobalQuickAddShortcut,
    openHelp,
  } = useKeybindings();
  const settings =
    useTaskStore((state) => state.settings) ?? ({} as AppData["settings"]);
  const areas = useTaskStore((state) => state.areas);
  const updateSettings = useTaskStore((state) => state.updateSettings);
  const isTauri = isTauriRuntime();
  const autoArchiveDays = Number.isFinite(settings?.gtd?.autoArchiveDays)
    ? Math.max(0, Math.floor(settings?.gtd?.autoArchiveDays as number))
    : 7;
  const { requestConfirmation, confirmModal } = useConfirmDialog();

  const showSaved = useCallback(() => {

  }, []);

  useEffect(() => {
    if (!initialPage) return;
    selectPage(initialPage);
  }, [initialPage, selectPage]);

  const selectSyncFolderTitle = useMemo(() => {
    return translateWithFallback(translate, "settings.selectSyncFolderTitle", "Select sync folder");
  }, [translate]);
  const cancelLabel = useMemo(() => {
    return translateWithFallback(translate, "common.cancel", "Cancel");
  }, [translate]);

  const t = useMemo(() => buildSettingsLabels(translate), [translate]);

  const searchResults = useMemo(
    () => buildDesktopSettingsSearchResults((key) => translateWithFallback(translate, key, "")),
    [translate],
  );
  const [revealSetting, setRevealSetting] = useState<SettingsSearchResult | null>(null);

  useEffect(() => {
    if (!revealSetting) return;
    let cancelled = false;
    let frameId = 0;
    let highlighted: HTMLElement | null = null;
    let clearTimer = 0;
    const attempt = (remaining: number) => {
      if (cancelled) return;
      const expanded = expandSettingsSection(revealSetting.sectionKey);
      const row = expanded ? null : findSettingsRow(revealSetting.key);
      if (row) {
        highlighted = row;
        highlightSettingsRow(row);
        clearTimer = window.setTimeout(() => setRevealSetting(null), 4000);
        return;
      }
      if (remaining > 0) {
        frameId = window.requestAnimationFrame(() => attempt(remaining - 1));
      }
    };
    attempt(20);
    return () => {
      cancelled = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      if (clearTimer) window.clearTimeout(clearTimer);
      if (highlighted) clearSettingsRowHighlight(highlighted);
    };
  }, [revealSetting]);

  const handleSelectSearchResult = useCallback((result: SettingsSearchResult) => {
    startPageTransition(() => {
      setPage(result.pageId as SettingsPage);

      setRevealSetting({ ...result });
    });
  }, [startPageTransition]);

  const advancedPageProps = useSettingsAdvancedPage({ loadEnabled: advancedLoadEnabled, isTauri, showSaved, t });

  const requestSettingsConfirmation = useCallback(
    ({ title, message, confirmLabel }: { title: string; message: string; confirmLabel?: string }) =>
      requestConfirmation({
        title,
        description: message,
        confirmLabel: confirmLabel ?? "Continue",
        cancelLabel,
      }),
    [cancelLabel, requestConfirmation],
  );
  const mainPageProps = useSettingsMainPage({
    globalQuickAddShortcut,
    isTauri,
    keybindingStyle,
    openHelp,
    setGlobalQuickAddShortcut,
    setKeybindingStyle,
    settings,
    showSaved,
    updateSettings,
  });
  const { aboutPageProps, logPath } = useSettingsAboutPage();

  useLayoutEffect(() => {
    markSettingsOpenTrace(
      "settings-view-layout-effect",
      page === "main"
        ? { page, releaseCheck: "v1.3.0/settings-default-coload" }
        : { page, releaseCheck: "v1.3.0/settings-page-transition" },
    );
  }, [page]);

  useEffect(() => {
    markSettingsOpenTrace("settings-view-effect", { page });
    const frameId = window.requestAnimationFrame(() => {
      markSettingsOpenTrace("settings-view-first-paint", { page });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [page]);

  useEffect(() => {
    if (!perf.enabled) return;
    const timer = window.setTimeout(() => {
      checkBudget("SettingsView", perf.metrics, "settings");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [perf.enabled]);

  const notificationsPageProps = useSettingsNotificationsPage({
    language,
    dateFormat: mainPageProps.dateFormat,
    showSaved,
  });

  const pageTitle = useMemo(() => {
    switch (page) {
      case "gtd":
        return t.gtd;
      case "manage":
        return t.manage;
      case "notifications":
        return t.notifications;
      case "advanced":
        return t.advanced;
      case "sync":
        return t.sync;
      case "data":
        return t.data;
      case "integrations":
        return t.integrations;
      case "about":
        return t.about;
      default:
        return t.general;
    }
  }, [page, t]);
  const navItems = useMemo<
    Array<{
      id: SettingsPage;
      icon: ComponentType<{ className?: string }>;
      label: string;
      description?: string;
    }>
  >(
    () => [
      {
        id: "main",
        icon: Monitor,
        label: t.general,
      },
      {
        id: "gtd",
        icon: ListChecks,
        label: t.gtd,
      },
      {
        id: "manage",
        icon: Layers,
        label: t.manage,
      },
      {
        id: "notifications",
        icon: Bell,
        label: t.notifications,
      },
      {
        id: "sync",
        icon: RefreshCw,
        label: t.sync,
      },
      {
        id: "data",
        icon: Database,
        label: t.data,
      },
      {
        id: "integrations",
        icon: Link2,
        label: t.integrations,
      },
      {
        id: "advanced",
        icon: SlidersHorizontal,
        label: t.advanced,
      },
      {
        id: "about",
        icon: Info,
        label: t.about,
      },
    ],
    [t],
  );

  const { syncPageProps, dataTransferProps } = useSyncSettings({
    loadEnabled: syncLoadEnabled,
    appVersion: aboutPageProps.appVersion,
    isTauri,
    showSaved,
    selectSyncFolderTitle,
    lastSyncNeverLabel: t.lastSyncNever,
    requestConfirmation: requestSettingsConfirmation,
  });
  const dataPageProps = useSettingsDataPage({
    isTauri,
    logPath,
    cancelLabel,
    translate,
    showSaved,
    requestConfirmation,
    t,
    dataTransferProps,
  });
  const calendarPageProps = useCalendarSettings({
    loadEnabled: integrationsLoadEnabled,
    showSaved,
    settings,
    updateSettings,
    supportsSystemCalendar: true,
  });

  const renderPage = () => {
    if (page === "main") {
      return <SettingsMainPage t={t} translate={translate} {...mainPageProps} />;
    }

    if (page === "gtd") {
      return (
        <SettingsGtdPage
          t={t}
          language={language}
          settings={settings}
          updateSettings={updateSettings}
          showSaved={showSaved}
          autoArchiveDays={autoArchiveDays}
          areas={areas}
        />
      );
    }

    if (page === "manage") {
      return <SettingsManagePage t={t} translate={translate} requestConfirmation={requestConfirmation} />;
    }

    if (page === "notifications") {
      return <SettingsNotificationsPage t={t} {...notificationsPageProps} />;
    }

    if (page === "integrations") {
      return (
        <SettingsIntegrationsPage
          t={t}
          isTauri={isTauri}
          maskCalendarUrl={maskCalendarUrl}
          {...calendarPageProps}
        />
      );
    }

    if (page === "sync") {
      return <SettingsSyncPage t={t} {...syncPageProps} />;
    }

    if (page === "data") {
      return <SettingsDataPage t={t} {...dataPageProps} />;
    }

    if (page === "advanced") {
      return (
        <SettingsAdvancedPage
          t={t}
          {...advancedPageProps}
          onOpenHelp={mainPageProps.onOpenHelp}
          keybindingStyle={mainPageProps.keybindingStyle}
          onKeybindingStyleChange={mainPageProps.onKeybindingStyleChange}
          windowDecorationsEnabled={mainPageProps.windowDecorationsEnabled}
          onWindowDecorationsChange={mainPageProps.onWindowDecorationsChange}
          showCloseBehavior={mainPageProps.showCloseBehavior}
          closeBehavior={mainPageProps.closeBehavior}
          onCloseBehaviorChange={mainPageProps.onCloseBehaviorChange}
          showLaunchAtStartup={mainPageProps.showLaunchAtStartup}
          launchAtStartupEnabled={mainPageProps.launchAtStartupEnabled}
          launchAtStartupLoading={mainPageProps.launchAtStartupLoading}
          onLaunchAtStartupChange={mainPageProps.onLaunchAtStartupChange}
          showTrayToggle={mainPageProps.showTrayToggle}
          trayVisible={mainPageProps.trayVisible}
          onTrayVisibleChange={mainPageProps.onTrayVisibleChange}
        />
      );
    }

    if (page === "about") {
      return (
        <SettingsAboutPage t={t} {...aboutPageProps} />
      );
    }

    return null;
  };

  const PageFallback = ({ currentPage }: { currentPage: SettingsPage }) => {
    useEffect(() => {
      markSettingsOpenTrace("settings-page-fallback-mounted", {
        page: currentPage,
      });
    }, [currentPage]);

    return (
      <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
        {translate("common.loading")}
      </div>
    );
  };

  return (
    <ErrorBoundary>
      <div className="h-full overflow-y-auto">
        <div className="h-full px-4 pt-3">
          <div className="settings-layout mx-auto flex h-full w-full max-w-[calc(12rem+920px+1.5rem)] flex-col gap-6 lg:flex-row">
            {thingsDesktop ? (
              <nav className="things-settings-nav" aria-label={t.title}>
                {navItems.filter(item => QA_SETTINGS_PAGES.has(item.id)).map(item =>
                  <button key={item.id} aria-current={page === item.id ? "page" : undefined} onClick={() => selectPage(item.id)}>
                    <item.icon className="h-4 w-4"/>{item.label}
                  </button>
                )}
              </nav>
            ) : <SettingsSidebar
              title={t.title}
              subtitle={t.subtitle}
              searchPlaceholder={t.searchPlaceholder}
              items={navItems}
              activeId={page}
              onSelect={(id) => selectPage(id as SettingsPage)}
              searchResults={searchResults}
              onSelectSearchResult={handleSelectSearchResult}
              noResultsLabel={translateWithFallback(translate, "common.noMatches", "No matches")}
            />}

            <main className="min-w-0 flex-1 lg:max-w-[920px]" aria-busy={isPagePending}>
              <div className={`space-y-6 ${LIST_END_GAP}`} data-list-end>
                <header className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-semibold tracking-tight">
                      {pageTitle}
                    </h2>
                  </div>
                </header>
                <Suspense fallback={<PageFallback currentPage={page} />}>
                  {renderPage()}
                </Suspense>
              </div>
            </main>
          </div>
        </div>

        {confirmModal}
      </div>
    </ErrorBoundary>
  );
}
