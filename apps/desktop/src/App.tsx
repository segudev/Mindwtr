import { listenThingsCommands, qaDesktop, thingsDesktop } from './lib/things-desktop';
import { ThingsLists } from './components/things/ThingsLists';
import { desktopList } from './components/things/things-lists';
import { ThingsFind } from './components/things/ThingsFind';
import { useTaskDeepLink } from './hooks/use-task-deep-link';
import { CalendarOpenTaskModal } from './components/views/calendar/CalendarModals';
import { useEffect, useLayoutEffect, useState, useRef, useTransition, useCallback, useMemo, Suspense, lazy } from 'react';
import { StartupReadyProbe } from './components/StartupReadyProbe';
import { RendererNavigationProbe } from './components/RendererNavigationProbe';
import { beginRendererNavigation, type RendererNavigationTrace } from './lib/renderer-navigation-diagnostics';
import { markDesktopStartup } from './lib/startup-profiler';
import { Layout } from './components/Layout';
import { ListView } from './components/views/ListView';
import { CalendarView } from './components/views/CalendarView';
const BoardView = lazy(() => import('./components/views/BoardView').then((m) => ({ default: m.BoardView })));
const TimelineView = lazy(() => import('./components/views/TimelineView').then((m) => ({ default: m.TimelineView })));
import { ContextsView } from './components/views/ContextsView';
import { ProjectsView as ProjectsViewEager } from './components/views/ProjectsView';
const ReviewView = lazy(() => import('./components/views/ReviewView').then((m) => ({ default: m.ReviewView })));
import { HistoryView } from './components/views/HistoryView';
import { TrashView } from './components/views/TrashView';
import { AgendaView } from './components/views/AgendaView';
import { SearchView } from './components/views/SearchView';
import {
    addBreadcrumb,
    createAutoSyncController,
    flushPendingSave,
    isTaskFinished,
    isTaskFocusedNow,
    sortTasksByFocusOrder,
    summarizeMergeStats,
    translateWithFallback,
    useTaskStore,
    resolveFeatureFlags,
    resolveI18nText,
} from '@mindwtr/core';
import { buildTrayTooltip } from './lib/tray-tooltip';
import { useLocalDayKey } from './hooks/useLocalDayKey';
import { GlobalSearch } from './components/GlobalSearch';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Dialog, DialogBody, DialogFooter } from './components/ui/Dialog';
import { useLanguage } from './contexts/language-context';
import { KeybindingProvider } from './contexts/keybinding-context';
import { QuickAddModal } from './components/QuickAddModal';
import { runAfterTaskEditExit } from './components/Task/task-edit-session';
import { CloseBehaviorModal } from './components/CloseBehaviorModal';
import { PersistenceFailureBanner } from './components/PersistenceFailureBanner';
import { startDesktopNotifications, stopDesktopNotifications } from './lib/notification-service';
import {
    runFullDesktopCalendarPushSync,
    startDesktopCalendarPushSync,
    stopDesktopCalendarPushSync,
} from './lib/desktop-calendar-push-sync';
import { startDesktopWidgetSync, stopDesktopWidgetSync } from './lib/desktop-widget-sync';
import { SyncService } from './lib/sync-service';
import { showSyncErrorToast } from './lib/sync-error-toast';
import type { ExternalSyncChange, ExternalSyncChangeResolution } from './lib/sync-service';
import { logDesktopStartupContext } from './lib/startup-context';
import * as LocalDataWatcher from './lib/local-data-watcher';
import { invokeNative } from './lib/tauri-invoke';
import { syncDesktopDateFormatting } from './lib/system-locale';
import { isTauriRuntime } from './lib/runtime';
import { useDesktopShellSync } from './lib/desktop-shell-sync';
import { reportError as reportAppError } from './lib/report-error';
import { syncNativeProxyUrl } from './lib/tauri-http';
import { resolveDesktopStartupView } from './lib/sidebar-views';
import { persistLastView, readRestorableLastView } from './lib/session-restore';
import { readViewFromUrl, writeViewToUrl } from './lib/view-url-params';
import { logError, logInfo } from './lib/app-log';
import { canDesktopAutoSync } from './lib/desktop-auto-sync-eligibility';
import { beginSettingsOpenTrace, markSettingsOpenTrace, wrapSettingsOpenImport } from './lib/settings-open-diagnostics';
import {
    THEME_STORAGE_KEY,
    applyNativeTheme,
    applyThemeMode,
    resolveDesktopThemeMode,
    resolveNativeTheme,
    watchNativeSystemThemePreference,
    watchSystemThemePreference,
    watchThemeBackgroundColor,
} from './lib/theme';
import {
    DEFAULT_DESKTOP_TEXT_SIZE_MODE,
    TEXT_SIZE_STORAGE_KEY,
    applyDesktopTextSize,
    coerceDesktopTextSize,
} from './lib/text-size';
import { FONT_FAMILY_STORAGE_KEY, applyDesktopFontFamily, coerceDesktopFontFamily } from './lib/font-family';
import { saveStoredFullscreen } from './lib/window-state';
import { installWebviewZoomShortcuts } from './lib/webview-zoom';
import { isEditableManualSyncShortcutTarget, isManualSyncShortcut } from './lib/manual-sync-shortcut';
import {
    isDesktopSyncRuntimeActive,
    logDesktopAutoSyncTrace,
    resolveVisibilitySyncAction,
    shouldHandleDesktopManualSyncShortcut,
} from './lib/desktop-sync-runtime';
import { resolveCloseBehavior } from './lib/window-behavior';
import { handleDesktopCloseRequest } from './lib/close-request-handler';
import { beginCloseFlush, resetCloseFlushGate } from './lib/close-flush-gate';
import { hideMainWindowToTray } from './lib/hide-to-tray';
import { useConfirmDialog } from './hooks/useConfirmDialog';
import { useArchiveRetentionRunner } from './hooks/useArchiveRetentionRunner';
import { subscribeNavigateEvent } from './lib/navigation-events';
import { DesktopNavigationHistory, readDestination, type NavigationDirection, type NavigationInput } from './lib/navigation-history';
import { dispatchContextsViewSelection, type ContextsViewSelection } from './lib/contexts-view-state';
import { QUICK_ADD_SAVED_EVENT, type QuickAddSavedEvent } from './lib/quick-add-saved-event';
import { enrichDesktopCapturedLinkTitle } from './lib/link-title';
import { usePomodoroStore } from './store/pomodoro-store';
import { usePomodoroAlerts } from './hooks/usePomodoroAlerts';
import { useUiStore } from './store/ui-store';
import type { SettingsPage } from './components/views/SettingsView';

import { installKeyringFallbackWarningListener } from './lib/keyring-fallback-warning';

const ProjectsView = import.meta.env.DEV
    ? ProjectsViewEager
    : lazy(() => import('./components/views/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const SettingsView = lazy(wrapSettingsOpenImport(
    'settings-view-chunk',
    () => import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView }))
));

const CLOSE_FLUSH_TIMEOUT_MS = 10_000;
const FOCUS_TITLE_SEPARATOR = '\u0000';

function App() {
    const [restoredLastView] = useState(() => {
        if ((import.meta.env.MODE === 'test') || import.meta.env.VITEST || process.env.NODE_ENV === 'test') return null;
        return readRestorableLastView();
    });

    const hiddenSidebarViews = useUiStore((state) => state.hiddenSidebarViews);
    const [startupView] = useState(() => resolveDesktopStartupView(
        readViewFromUrl(), restoredLastView?.view, hiddenSidebarViews,
    ));
    const [currentView, setCurrentView] = useState(startupView);
    const [activeView, setActiveView] = useState(startupView);
    const [navigationHistory] = useState(() => {
        const destination = readDestination(currentView);
        if (destination.kind === 'project' && restoredLastView?.view === 'projects' && restoredLastView.projectId) {
            destination.projectId = restoredLastView.projectId;
        }
        return new DesktopNavigationHistory(destination);
    });
    const [navigationTrace, setNavigationTrace] = useState<RendererNavigationTrace | null>(null);

    useEffect(() => {
        writeViewToUrl(currentView);
    }, []);
    const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsPage | undefined>();
    const [, startTransition] = useTransition();
    const fetchData = useTaskStore((state) => state.fetchData);
    const isLoading = useTaskStore((state) => state.isLoading);
    const timelineEnabled = useTaskStore((state) => resolveFeatureFlags(state.settings).timeline);
    const setError = useTaskStore((state) => state.setError);
    const windowDecorations = useTaskStore((state) => state.settings?.window?.decorations);
    const closeBehavior = useTaskStore((state) => (
        resolveCloseBehavior(state.settings?.window?.closeBehavior)
    ));
    const showTray = useTaskStore((state) => state.settings?.window?.showTray);
    const settingsTheme = useTaskStore((state) => state.settings?.theme);
    const settingsProxyUrl = useTaskStore((state) => state.settings?.network?.proxyUrl);
    const settingsTextSize = useTaskStore((state) => state.settings?.appearance?.textSize);
    const settingsFontFamily = useTaskStore((state) => state.settings?.appearance?.fontFamily);
    const settingsDateFormat = useTaskStore((state) => state.settings?.dateFormat);
    const settingsCalendarSystem = useTaskStore((state) => state.settings?.calendarSystem);
    const settingsTimeFormat = useTaskStore((state) => state.settings?.timeFormat);
    const updateSettings = useTaskStore((state) => state.updateSettings);

    const showToast = useUiStore((state) => state.showToast);
    const { requestConfirmation, confirmModal } = useConfirmDialog();
    const { t, refreshRegionalFormats } = useLanguage();

    usePomodoroAlerts();

    const focusTasks = useTaskStore((state) => state.tasks);
    const localDayKey = useLocalDayKey();
    const focusTaskTitles = useMemo(() => {
        const now = new Date();
        return sortTasksByFocusOrder(
            focusTasks.filter((task) => isTaskFocusedNow(task, now) && !isTaskFinished(task))
        ).map((task) => task.title).join(FOCUS_TITLE_SEPARATOR);
    }, [focusTasks, localDayKey]);

    useEffect(() => {
        if (qaDesktop) document.title = t('app.qaName');
    }, [t]);

    const trayTooltip = useMemo(() => buildTrayTooltip({
        appName: qaDesktop ? t('app.qaName') : translateWithFallback(t, 'app.name', 'Mindwtr'),
        focusLabel: translateWithFallback(t, 'agenda.todaysFocus', "Today's Focus"),
        titles: focusTaskTitles ? focusTaskTitles.split(FOCUS_TITLE_SEPARATOR) : [],
    }), [focusTaskTitles, t]);
    const isActiveRef = useRef(true);
    const lastSyncErrorRef = useRef<string | null>(null);
    const lastSyncErrorAtRef = useRef(0);
    const [closePromptOpen, setClosePromptOpen] = useState(false);
    const [closePromptRemember, setClosePromptRemember] = useState(false);
    const [externalSyncChange, setExternalSyncChange] = useState<ExternalSyncChange | null>(null);
    const [resolvingExternalSync, setResolvingExternalSync] = useState(false);
    const [hasHydratedSettings, setHasHydratedSettings] = useState(false);
    const [startupDataReady, setStartupDataReady] = useState(false);
    const taskLinkController = useTaskDeepLink(startupDataReady && !isLoading, isTauriRuntime(), t);
    useArchiveRetentionRunner(hasHydratedSettings && !isLoading);

    const viewSettingsHydrated = hasHydratedSettings
        || import.meta.env.MODE === 'test'
        || import.meta.env.VITEST
        || process.env.NODE_ENV === 'test';
    const closePromptRememberRef = useRef(false);
    const closePromptOpenRef = useRef(false);
    const lastViewBreadcrumbRef = useRef<string | null>(null);
    const setClosePromptRememberValue = useCallback((next: boolean) => {
        closePromptRememberRef.current = next;
        setClosePromptRemember(next);
    }, []);

    const setClosePromptOpenValue = useCallback((next: boolean) => {
        closePromptOpenRef.current = next;
        setClosePromptOpen(next);
    }, []);

    const resolveExternalSync = useCallback(async (resolution: ExternalSyncChangeResolution) => {
        setResolvingExternalSync(true);
        try {
            const result = await SyncService.resolveExternalSyncChange(resolution);
            if (result.success) {
                if (resolution === 'keep-local') {
                    showToast(t('settings.externalSyncKeptLocal'), 'success');
                } else if (resolution === 'use-external') {
                    showToast(t('settings.externalSyncUsedExternal'), 'success');
                } else {
                    const conflicts = summarizeMergeStats(result.stats).conflicts;
                    showToast(
                        conflicts > 0
                            ? resolveI18nText(t, 'settings.externalSyncMergedConflicts', { values: { count: conflicts } })
                            : t('settings.externalSyncMerged'),
                        'success'
                    );
                }
                setExternalSyncChange(null);
                return;
            }
            showToast(result.error || t('settings.externalSyncResolveFailed'), 'error');
        } finally {
            setResolvingExternalSync(false);
        }
    }, [showToast, t]);

    const persistCloseBehavior = useCallback(async (behavior: 'tray' | 'quit') => {
        await updateSettings({
            window: {
                ...(useTaskStore.getState().settings?.window ?? {}),
                closeBehavior: behavior,
            },
        });
        await flushPendingSave();
    }, [updateSettings]);

    const getActiveThemeMode = useCallback(() => (
        resolveDesktopThemeMode(settingsTheme, localStorage.getItem(THEME_STORAGE_KEY))
    ), [settingsTheme]);

    const applyActiveNativeTheme = useCallback((stepPrefix = 'apply') => {
        if (!isTauriRuntime()) return;
        const mode = getActiveThemeMode();
        const nativeTheme = resolveNativeTheme(mode);
        void applyNativeTheme(
            nativeTheme,
            () => import('@tauri-apps/api/app'),
            () => import('@tauri-apps/api/window'),
            (step, error) => void logError(error, { scope: 'theme', step: `${stepPrefix}:${step}` }),
        );
    }, [getActiveThemeMode]);

    useEffect(() => {
        if (!hasHydratedSettings) return;
        const normalizedTheme = getActiveThemeMode();
        localStorage.setItem(THEME_STORAGE_KEY, normalizedTheme);
        applyThemeMode(normalizedTheme);
        applyActiveNativeTheme();
        return () => {
        };
    }, [applyActiveNativeTheme, getActiveThemeMode, hasHydratedSettings]);

    useEffect(() => {
        if (!hasHydratedSettings || isLoading) return;
        const { settings: currentSettings } = useTaskStore.getState();
        if (!resolveFeatureFlags(currentSettings).pomodoro) return;
        const pomodoroState = usePomodoroStore.getState();
        if (pomodoroState.hasHydrated) return;
        pomodoroState.hydratePomodoro({
            autoStartBreaks: currentSettings.gtd?.pomodoro?.autoStartBreaks === true,
            autoStartFocus: currentSettings.gtd?.pomodoro?.autoStartFocus === true,
        });
    }, [hasHydratedSettings, isLoading]);

    useEffect(() => {
        if (!hasHydratedSettings || !isTauriRuntime()) return;
        const reapplyTheme = () => applyActiveNativeTheme('reapply');
        const reapplyThemeWhenVisible = () => {
            if (document.visibilityState === 'visible') {
                reapplyTheme();
            }
        };

        window.addEventListener('focus', reapplyTheme);
        document.addEventListener('visibilitychange', reapplyThemeWhenVisible);
        return () => {
            window.removeEventListener('focus', reapplyTheme);
            document.removeEventListener('visibilitychange', reapplyThemeWhenVisible);
        };
    }, [applyActiveNativeTheme, hasHydratedSettings]);

    useEffect(() => {
        if (!hasHydratedSettings) return;

        syncNativeProxyUrl(settingsProxyUrl).catch((error) => {
            reportAppError('Failed to apply proxy to native sync', error);
        });
    }, [hasHydratedSettings, settingsProxyUrl]);

    useEffect(() => {
        if (!hasHydratedSettings) return;
        const normalizedTextSize = coerceDesktopTextSize(settingsTextSize);
        if (normalizedTextSize === DEFAULT_DESKTOP_TEXT_SIZE_MODE) {
                localStorage.removeItem(TEXT_SIZE_STORAGE_KEY);
            } else {
                localStorage.setItem(TEXT_SIZE_STORAGE_KEY, normalizedTextSize);
            }
        applyDesktopTextSize(normalizedTextSize);
    }, [hasHydratedSettings, settingsTextSize]);

    useEffect(() => {
        if (!hasHydratedSettings) return;
        const fontFamily = coerceDesktopFontFamily(settingsFontFamily);
        if (fontFamily) localStorage.setItem(FONT_FAMILY_STORAGE_KEY, fontFamily);
            else localStorage.removeItem(FONT_FAMILY_STORAGE_KEY);
        applyDesktopFontFamily(fontFamily);
    }, [hasHydratedSettings, settingsFontFamily]);

    useEffect(() => {
        if (!hasHydratedSettings) return;
        const normalizedTheme = getActiveThemeMode();
        if (normalizedTheme !== 'system' && normalizedTheme !== 'system-oled') return;

        const stopWatchingSystemTheme = watchSystemThemePreference((theme) => {
            applyThemeMode(normalizedTheme, theme);
        });

        if (!isTauriRuntime()) {
            return () => {
                stopWatchingSystemTheme();
            };
        }

        const stopWatchingNativeTheme = watchNativeSystemThemePreference(
            () => import('@tauri-apps/api/window'),
            (theme) => {
                applyThemeMode(normalizedTheme, theme);
            },
            (step, error) => {
                void logError(error, { scope: 'theme', step });
            }
        );
        return () => {
            stopWatchingSystemTheme();
            stopWatchingNativeTheme();
        };
    }, [applyActiveNativeTheme, getActiveThemeMode, hasHydratedSettings]);

    useEffect(() => {
        const next = `view:${currentView}`;
        if (lastViewBreadcrumbRef.current === next) return;
        lastViewBreadcrumbRef.current = next;
        addBreadcrumb(next);
    }, [currentView]);

    useLayoutEffect(() => {
        if (syncDesktopDateFormatting({
            language: 'en',
            dateFormat: settingsDateFormat,
            calendarSystem: settingsCalendarSystem,
            timeFormat: settingsTimeFormat,
        })) {
            refreshRegionalFormats?.();
        }
    }, [refreshRegionalFormats, settingsCalendarSystem, settingsDateFormat, settingsTimeFormat]);

    const translateOrFallback = useCallback((key: string, fallback: string) => {
        return translateWithFallback(t, key, fallback);
    }, [t]);

    const translateOrFallbackRef = useRef(translateOrFallback);
    translateOrFallbackRef.current = translateOrFallback;

    const hideToTray = useCallback(async () => {

        resetCloseFlushGate();
        await hideMainWindowToTray();
    }, []);

    const quitAfterCloseFlush = useCallback(async () => {

        await beginCloseFlush({
            flush: flushPendingSave,
            timeoutMs: CLOSE_FLUSH_TIMEOUT_MS,
            logStep: (step) => {
                void logInfo(`Close trace: ${step}`, { scope: 'app', force: true });
            },
            reportError: (label, error) => {
                void logError(error, { scope: 'app', step: label });
            },
        });
        void logInfo('Close trace: invoking quit_app', { scope: 'app', force: true });
        await invokeNative('quit_app');

        void logInfo('Close trace: quit_app invoke returned without exit', { scope: 'app', force: true });
    }, []);

    const quitApp = useCallback(() => new Promise<void>((resolve, reject) => {
        runAfterTaskEditExit(() => {
            quitAfterCloseFlush().then(resolve, reject);
        });
    }), [quitAfterCloseFlush]);

    useEffect(() => {
        if (import.meta.env.MODE === 'test' || import.meta.env.VITEST || process.env.NODE_ENV === 'test') return;
        let cancelled = false;
        let disposed = false;
        let stopCalendarPush: (() => void) | null = null;

        const reportError = (label: string, error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            setError(`${label}: ${message}`);
            void logError(error, { scope: 'app', step: label });
        };

        fetchData()
            .finally(() => {
                if (!cancelled) {
                    setHasHydratedSettings(true);
                }
                void logDesktopStartupContext(
                        useTaskStore.getState().settings?.diagnostics?.loggingEnabled === true,
                    ).catch(() => undefined);
            })
            .then(() => {
                if (!cancelled && !useTaskStore.getState().error) {
                    markDesktopStartup('local_data_ready');
                    setStartupDataReady(true);
                }
                if (!disposed && isTauriRuntime()) {
                    stopCalendarPush = startDesktopCalendarPushSync();
                    runFullDesktopCalendarPushSync()
                        .catch((error) => reportError('Calendar push failed', error));
                    startDesktopWidgetSync();
                }
            })
            .catch((error) => reportError('Data load failed', error));

        const unsubscribeExternalSync = SyncService.subscribeExternalSyncChange(setExternalSyncChange);

        const handleUnload = () => {
            flushPendingSave().catch((error) => reportError('Save failed', error));
        };
        window.addEventListener('beforeunload', handleUnload);
        let unlistenClose: (() => void) | null = null;
        let closingPromise: Promise<void> | null = null;
        let isClosing = false;
        if (isTauriRuntime()) {
            import('@tauri-apps/api/window')
                .then(async ({ getCurrentWindow }) => {
                    const window = getCurrentWindow();
                    const unlisten = await window.onCloseRequested(async (event) => {
                        if (closingPromise || isClosing) return;
                        isClosing = true;
                        event.preventDefault();

                        const logStep = (step: string) => {
                            void logInfo(`Close trace: ${step}`, { scope: 'app', force: true });
                        };
                        const boundedCloseFlushPromise = beginCloseFlush({
                            flush: flushPendingSave,
                            timeoutMs: CLOSE_FLUSH_TIMEOUT_MS,
                            logStep,
                            reportError,
                        });
                        closingPromise = boundedCloseFlushPromise.then(() => undefined);
                        let timedOut = false;
                        try {
                            ({ timedOut } = await boundedCloseFlushPromise);
                        } finally {

                            closingPromise = null;
                            isClosing = false;
                        }
                        if (!timedOut) return;
                        const closeAnyway = await requestConfirmation({
                            title: translateOrFallbackRef.current('app.closeStillSavingTitle', 'Mindwtr is still saving'),
                            description: translateOrFallbackRef.current(
                                'app.closeStillSavingBody',
                                'Mindwtr has not finished saving your recent changes. '
                                + 'Close anyway? Unsaved changes will be lost.'
                            ),
                            confirmLabel: translateOrFallbackRef.current('common.close', 'Close'),
                            destructive: true,
                            cancelLabel: translateOrFallbackRef.current('common.cancel', 'Cancel'),
                        });
                        if (!closeAnyway) {
                            logStep('user kept the window open while save continues');

                            resetCloseFlushGate();
                            return;
                        }
                        logStep('user chose to close while save still pending');
                        await quitApp().catch((error) => reportError('Quit failed', error));
                    });
                    if (disposed) {
                        unlisten();
                    } else {
                        unlistenClose = unlisten;
                    }
                })
                .catch((error) => reportError('Window listener failed', error));
        }

        startDesktopNotifications().catch((error) => reportError('Notifications failed', error));

        if (isTauriRuntime()) {
            SyncService.startFileWatcher().catch((error) => reportError('File watcher failed', error));

            Promise.all([
                invokeNative<string>('get_data_path_cmd'),
                invokeNative<string>('get_db_path_cmd'),
            ])
                .then(([dataPath, dbPath]) => LocalDataWatcher.start(dataPath, dbPath))
                .catch((error) => reportError('Local data watcher failed', error));
        }

        isActiveRef.current = true;

        const performSync = async () => {
            return SyncService.performSync();
        };

        const handleSyncFailure = (message: string) => {
            const nowMs = Date.now();
            const isSameError = message === lastSyncErrorRef.current;

            const shouldAlert = !isSameError || nowMs - lastSyncErrorAtRef.current > 2 * 60 * 1000;
            if (shouldAlert) {
                lastSyncErrorRef.current = message;
                lastSyncErrorAtRef.current = nowMs;
                showSyncErrorToast(message, 6000);
            }
        };

        const traceAutoSync = (message: string, extra?: Record<string, string>, force?: boolean) => {
            logDesktopAutoSyncTrace(message, extra, document.visibilityState, logInfo, force);
        };
        traceAutoSync('Desktop auto sync lifecycle', { phase: 'start', runtimeActive: 'true' });
        const autoSyncController = createAutoSyncController({
            canSync: () => canDesktopAutoSync(SyncService),
            syncEncryptionSuspension: async () => {

                const { state } = await SyncService.getSyncEncryptionStatus();
                return state === 'remote-encrypted-no-key' || state === 'remote-plaintext' ? state : null;
            },
            performSync,
            flushPendingSave,
            reportError,
            onSyncFailure: handleSyncFailure,
            isRuntimeActive: () => isDesktopSyncRuntimeActive(isActiveRef.current),
            shouldPauseWindowSync: () => (
                useTaskStore.getState().editLockCount > 0
                || useUiStore.getState().editingTaskId !== null
            ),
            hasPendingLocalChanges: () => SyncService.hasPendingLocalChangesForAutoSync(),
            getPendingRemoteWriteRetryAt: () => useTaskStore.getState().settings.pendingRemoteWriteRetryAt,
            logInfo: traceAutoSync,
        });

        const focusListener = () => {
            LocalDataWatcher.rearmExhaustedWatchers();
            autoSyncController.handleFocus();
        };

        const blurListener = () => {
            autoSyncController.handleBlur();
        };

        const manualSyncShortcutListener = (event: KeyboardEvent) => {
            if (!shouldHandleDesktopManualSyncShortcut({
                isEditableTarget: isEditableManualSyncShortcutTarget(event.target),
                isShortcut: isManualSyncShortcut(event),
            })) return;
            event.preventDefault();
            void autoSyncController.requestSync(0).catch((error) => reportError('Sync failed', error));
        };

        const visibilityListener = () => {
            traceAutoSync('Desktop auto sync lifecycle', {
                phase: 'visibility',
                runtimeActive: String(isActiveRef.current),
            });
            const action = resolveVisibilitySyncAction(document.visibilityState);
            if (action === 'focus') {
                autoSyncController.handleFocus();
            } else if (action === 'blur') {
                autoSyncController.handleBlur();
            }
        };

        const storeUnsubscribe = useTaskStore.subscribe((state, prevState) => {
            if (state.settings.pendingRemoteWriteRetryAt !== prevState.settings.pendingRemoteWriteRetryAt) {
                autoSyncController.refreshRemoteWriteRetry();
            }
            if (state.lastDataChangeAt === prevState.lastDataChangeAt) return;
            autoSyncController.handleDataChange();
        });

        window.addEventListener('focus', focusListener);
        window.addEventListener('blur', blurListener);
        window.addEventListener('keydown', manualSyncShortcutListener);
        document.addEventListener('visibilitychange', visibilityListener);
        autoSyncController.scheduleInitialSync();

        return () => {
            cancelled = true;
            disposed = true;
            isActiveRef.current = false;
            window.removeEventListener('beforeunload', handleUnload);
            window.removeEventListener('focus', focusListener);
            window.removeEventListener('blur', blurListener);
            window.removeEventListener('keydown', manualSyncShortcutListener);
            document.removeEventListener('visibilitychange', visibilityListener);
            if (unlistenClose) {
                unlistenClose();
            }
            storeUnsubscribe();
            autoSyncController.dispose();
            traceAutoSync('Desktop auto sync lifecycle', { phase: 'dispose', runtimeActive: 'false' });
            stopCalendarPush?.();
            stopDesktopCalendarPushSync();
            stopDesktopWidgetSync();
            stopDesktopNotifications();
            LocalDataWatcher.stop();
            SyncService.stopFileWatcher().catch((error) => reportError('File watcher failed', error));
            unsubscribeExternalSync();
        };
    }, [fetchData, quitApp, requestConfirmation, setError, showToast]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        const reportQuickAddRefreshError = (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            setError(`Quick add refresh failed: ${message}`);
            void logError(error, { scope: 'quick-add', step: 'refreshAfterStandaloneSave' });
        };

        const setup = async () => {
            const { listen } = await import('@tauri-apps/api/event');
            const nextUnlisten = await listen<QuickAddSavedEvent>(QUICK_ADD_SAVED_EVENT, async ({ payload }) => {
                try {
                    await LocalDataWatcher.refreshFromDiskNow();
                    if (!disposed && payload?.linkCapture) enrichDesktopCapturedLinkTitle(payload.linkCapture);
                } catch (error) {
                    reportQuickAddRefreshError(error);
                }
            });
            if (disposed) {
                nextUnlisten();
                return;
            }
            unlisten = nextUnlisten;
        };

        setup().catch(reportQuickAddRefreshError);

        return () => {
            disposed = true;
            if (unlisten) unlisten();
        };
    }, [setError]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        return installKeyringFallbackWarningListener({
            onWarning: (message) => showToast(message, 'error', 8000),
            onError: (error) => {
                void logError(error, { scope: 'app', step: 'keyringFallbackWarningListener' });
            },
        });
    }, [showToast]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        const reportCloseError = (label: string, error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            setError(`${label}: ${message}`);
            void logError(error, { scope: 'app', step: label });
        };

        const setup = async () => {
            const { listen } = await import('@tauri-apps/api/event');
            const nextUnlisten = await listen('close-requested', async () => {
                void logInfo('Close trace: close-requested event received', { scope: 'app', force: true });
                await invokeNative('acknowledge_close_request').catch((error) => {
                    void logError(error, { scope: 'app', step: 'acknowledgeCloseRequest' });
                });
                void logInfo('Close trace: close request acknowledged', { scope: 'app', force: true });
                
                await handleDesktopCloseRequest({
                    logStep: (step) => {
                        void logInfo(`Close trace: ${step}`, { scope: 'app', force: true });
                    },
                    getWindowSettings: () => useTaskStore.getState().settings?.window,
                    hideToTray,
                    promptOpenRef: closePromptOpenRef,
                    quitApp,
                    reportCloseError,
                    setPromptOpen: setClosePromptOpenValue,
                    setPromptRemember: setClosePromptRememberValue,
                });
            });
            if (disposed) {
                nextUnlisten();
                return;
            }
            unlisten = nextUnlisten;
        };

        setup().catch((error) => reportCloseError('Close listener failed', error));

        return () => {
            disposed = true;
            if (unlisten) unlisten();
        };
    }, [hideToTray, quitApp, setClosePromptOpenValue, setClosePromptRememberValue, setError]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        return watchThemeBackgroundColor((color) => {
            invokeNative('plugin:window|set_background_color', { value: color })
                .catch((error) => void logError(error, { scope: 'window', step: 'setBackgroundColor' }));
        });
    }, []);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        if (windowDecorations === undefined) return;
        
        invokeNative('set_window_decorations', { enabled: windowDecorations })
            .catch((error) => void logError(error, { scope: 'window', step: 'setDecorations' }));
    }, [windowDecorations]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        let cancelled = false;
        let unlistenResize: (() => void) | undefined;

        const syncFullscreenState = async () => {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            const isFullscreen = await getCurrentWindow().isFullscreen();
            if (!cancelled) {
                saveStoredFullscreen(isFullscreen, localStorage);
            }
        };

        const setup = async () => {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            const current = getCurrentWindow();
            await syncFullscreenState();
            const nextUnlisten = await current.onResized(() => {
                void syncFullscreenState().catch((error) => {
                    void logError(error, { scope: 'window', step: 'syncFullscreenState' });
                });
            });
            if (cancelled) {
                nextUnlisten();
                return;
            }
            unlistenResize = nextUnlisten;
        };

        setup().catch((error) => void logError(error, { scope: 'window', step: 'setupFullscreenSync' }));

        return () => {
            cancelled = true;
            if (unlistenResize) unlistenResize();
        };
    }, []);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        return installWebviewZoomShortcuts({
            storage: localStorage,
            onError: (error) => void logError(error, { scope: 'window', step: 'setWebviewZoom' }),
        });
    }, []);

    useDesktopShellSync({
        enabled: true, showTray, trayTooltip, closeBehavior,
        trayLabels: {
            quickAdd: t('tray.quickAdd'),
            show: qaDesktop ? t('tray.show').replace('Mindwtr', t('app.qaName')) : t('tray.show'),
            quit: t('tray.quit'),
        },
    });

    useEffect(() => {
        if ((import.meta.env.MODE === 'test') || import.meta.env.VITEST || process.env.NODE_ENV === 'test') return;

        void import('./components/views/SettingsView');
        const idleCallback =
            (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
            ?? ((cb: () => void) => window.setTimeout(cb, 200));
        const idleCancel =
            (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
            ?? ((id: number) => window.clearTimeout(id));
        const id = idleCallback(() => {
            void import('./components/views/BoardView');
            void import('./components/views/TimelineView');
            if (!import.meta.env.DEV) {
                void import('./components/views/ProjectsView');
            }
            void import('./components/views/ReviewView');
        });
        return () => idleCancel(id);
    }, []);

    const fallbackView = resolveDesktopStartupView(null, undefined, hiddenSidebarViews);
    const renderedView = activeView === 'timeline' && !timelineEnabled ? fallbackView : activeView;

    const selectedThingsProject = useUiStore(state => thingsDesktop ? state.projectView.selectedProjectId : null);
    const [emptyTrashRequested, setEmptyTrashRequested] = useState(false);
    const pendingEmptyTrash = useRef(false);
    const renderView = () => {
        if (thingsDesktop && (['inbox','agenda','calendar','next','someday','history','projects','waiting','reference'].includes(renderedView) || renderedView.startsWith('area:'))) {
            return <ThingsLists key={renderedView === 'projects' ? 'project-' + selectedThingsProject : renderedView} view={renderedView} onNavigate={handleViewChange}/>;
        }
        if (renderedView.startsWith('savedSearch:')) {
            const savedSearchId = renderedView.replace('savedSearch:', '');
            return <SearchView savedSearchId={savedSearchId} />;
        }

        switch (renderedView) {
            case 'processInbox':
            case 'inbox':
                return <ListView title={t('list.inbox')} statusFilter="inbox" />;
            case 'focus':
            case 'agenda':
                return <AgendaView />;
            case 'nextActions':
            case 'next':
                return <ListView title={t('list.next')} statusFilter="next" />;
            case 'someday':
                return <ListView title={t('list.someday')} statusFilter="someday" />;
            case 'reference':
                return <ListView title={t('list.reference')} statusFilter="reference" />;
            case 'waiting':
                return <ListView title={t('list.waiting')} statusFilter="waiting" />;
            case 'history':
            case 'done':
            case 'archived':
                return (
                    <HistoryView
                        selectedTab={renderedView === 'archived' ? 'archived' : 'done'}
                        onSelectTab={handleViewChange}
                    />
                );
            case 'calendarGrid':
            case 'calendar':
                return <CalendarView />;
            case 'board':
                return <BoardView />;
            case 'timeline':
                return <TimelineView />;
            case 'projectWorkspace':
            case 'projects':
                return <ProjectsView />;
            case 'contexts':
                return <ContextsView onSelectionChange={recordContextSelection} />;
            case 'review':
                return <ReviewView />;
            case 'settings':
                return (
                    <SettingsView
                        initialPage={settingsInitialPage}
                    />
                );
            case 'trash':
                return <TrashView onReadyToEmpty={() => {
                    if (!emptyTrashRequested || !pendingEmptyTrash.current) return false;
                    pendingEmptyTrash.current = false;
                    setEmptyTrashRequested(false);
                    return true;
                }} />;
            default:
                return <ListView title={t('list.inbox')} statusFilter="inbox" />;
        }
    };

    const applyViewChange = useCallback((nextView: string) => {
        const trace = beginRendererNavigation(nextView);
        if (nextView !== 'settings') {
            setSettingsInitialPage(undefined);
        }
        persistLastView(nextView, useUiStore.getState().projectView.selectedProjectId);
        writeViewToUrl(nextView);
        setCurrentView(nextView);
        if (nextView === 'settings') {
            beginSettingsOpenTrace('handleViewChange');
        }

        const activate = () => {
            setActiveView(nextView);
            setNavigationTrace(trace);
        };
        if (thingsDesktop && (nextView === 'projects' || desktopList(nextView))) activate();
        else startTransition(activate);
    }, [startTransition]);

    const handleViewChange = useCallback((nextView: string) => {
        const changeView = () => {
            if (nextView !== 'contexts' || navigationHistory.current.view !== 'contexts') {
                navigationHistory.record(readDestination(nextView));
            }
            applyViewChange(nextView);
        };
        if (nextView === navigationHistory.current.view) changeView();
        else runAfterTaskEditExit(changeView);
    }, [applyViewChange, navigationHistory]);

    useEffect(() => {
        if (!thingsDesktop) return;
        return listenThingsCommands(command => {
            if (command !== 'emptyTrash' || document.querySelector('[aria-modal="true"]')) return;
            runAfterTaskEditExit(() => {
                pendingEmptyTrash.current = true;
                setEmptyTrashRequested(true);
                handleViewChange('trash');
            });
        });
    }, [handleViewChange]);

    const recordContextSelection = useCallback((selection: ContextsViewSelection) => {
        if (navigationHistory.current.view === 'contexts') {
            navigationHistory.record({ kind: 'contexts', view: 'contexts', selection });
        }
    }, [navigationHistory]);

    const handleNavigateHistory = useCallback((direction: NavigationDirection, input: NavigationInput) => {
        runAfterTaskEditExit(() => {
            const destination = navigationHistory.move(direction);
            if (!destination) return;
            if (destination.kind === 'project') {
                useUiStore.getState().setProjectView({ selectedProjectId: destination.projectId });
            } else if (destination.kind === 'contexts') {
                dispatchContextsViewSelection(destination.selection);
            }
            applyViewChange(destination.view);
            void logInfo('Desktop navigation history replayed', {
                scope: 'navigation',
                force: true,
                extra: {
                    releaseCheck: 'v1.3.10/desktop-navigation-history',
                    direction: direction === -1 ? 'back' : 'forward',
                    source: input,
                },
            });
        });
    }, [applyViewChange, navigationHistory]);

    useEffect(() => {
        if (!isTauriRuntime()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;

        const setup = async () => {
            const { listen } = await import('@tauri-apps/api/event');
            const stop = await listen('open-settings', () => {
                if (!disposed) handleViewChange('settings');
            }, { target: 'main' });
            if (disposed) stop();
            else unlisten = stop;
        };

        setup().catch((error) => {
            void logError(error, { scope: 'navigation', step: 'listenForOpenSettings' });
        });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [handleViewChange]);

    const pendingSearchHighlightRef = useRef<{ view: string; taskId: string } | null>(null);
    const handleSearchNavigate = useCallback((view: string, _id?: string, options?: { highlightTaskId?: string }) => {
        const taskId = options?.highlightTaskId;
        if (taskId && view === activeView) {
            pendingSearchHighlightRef.current = null;
            useTaskStore.getState().setHighlightTask(taskId);
        } else {
            pendingSearchHighlightRef.current = taskId ? { view, taskId } : null;
        }
        handleViewChange(view);
    }, [activeView, handleViewChange]);
    useEffect(() => {
        const pending = pendingSearchHighlightRef.current;
        if (!pending || pending.view !== activeView) return;
        pendingSearchHighlightRef.current = null;
        useTaskStore.getState().setHighlightTask(pending.taskId);
    }, [activeView]);

    useEffect(() => {
        if (!viewSettingsHydrated || isLoading || timelineEnabled) return;
        if (currentView !== 'timeline' && activeView !== 'timeline') return;

        handleViewChange(fallbackView);
    }, [activeView, currentView, fallbackView, handleViewChange, isLoading, timelineEnabled, viewSettingsHydrated]);

    useEffect(() => {
        if (restoredLastView?.view !== 'projects' || !restoredLastView.projectId) return;
        useUiStore.getState().setProjectView({ selectedProjectId: restoredLastView.projectId });
    }, []);

    useEffect(() => useUiStore.subscribe((state, previous) => {
        if (navigationHistory.current.view !== 'projects') return;
        const { selectedProjectId } = state.projectView;
        if (selectedProjectId !== previous.projectView.selectedProjectId) {
            navigationHistory.record({ kind: 'project', view: 'projects', projectId: selectedProjectId });
        }
    }), [navigationHistory]);

    useEffect(() => {
        
        const refreshLastView = () => {
            persistLastView(currentView, useUiStore.getState().projectView.selectedProjectId);
        };
        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') refreshLastView();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('beforeunload', refreshLastView);
        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('beforeunload', refreshLastView);
        };
    }, [currentView]);

    const openSyncSettings = useCallback(() => {
        setSettingsInitialPage('sync');
        handleViewChange('settings');
    }, [handleViewChange]);

    const closeLabel = (label: string, key: string, fallback: string) =>
        thingsDesktop
            ? t('desktop.' + label).replace('{app}', t(qaDesktop ? 'app.qaName' : 'app.name'))
            : translateOrFallback(key, fallback);

    const LoadingFallback = ({ view }: { view: string }) => {
        useEffect(() => {
            if (view !== 'settings') return;
            markSettingsOpenTrace('app-suspense-fallback-mounted');
        }, [view]);

        if (thingsDesktop) return <div className="things-loading" role="status">{t('common.loading')}</div>;
        return (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                <div className="w-full max-w-md space-y-3">
                    <div className="h-4 w-2/3 rounded bg-muted/60 animate-pulse" />
                    <div className="h-4 w-5/6 rounded bg-muted/50 animate-pulse" />
                    <div className="h-4 w-1/2 rounded bg-muted/40 animate-pulse" />
                </div>
            </div>
        );
    };

    useEffect(() => {
        return subscribeNavigateEvent(({ view }) => {
            handleViewChange(view);
        });
    }, [handleViewChange]);

    return (
        <ErrorBoundary>
            <KeybindingProvider currentView={currentView} onNavigate={handleViewChange} onNavigateHistory={handleNavigateHistory}>
                <Layout
                    currentView={currentView}
                    contentView={renderedView}
                    onViewChange={handleViewChange}
                    onOpenSyncSettings={openSyncSettings}
                >
                    <PersistenceFailureBanner />
                    <Suspense
                        fallback={(
                            <LoadingFallback view={activeView} />
                        )}
                    >
                        {isLoading ? (
                            <LoadingFallback view={activeView} />
                        ) : (
                            <>
                                {renderView()}
                                <RendererNavigationProbe view={renderedView} trace={navigationTrace} />
                                <StartupReadyProbe ready={startupDataReady} />
                            </>
                        )}
                    </Suspense>
                    {thingsDesktop && <ThingsFind onNavigate={handleSearchNavigate} />}
                    <GlobalSearch
                        onNavigate={handleSearchNavigate}
                        defaultIncludeCompleted={currentView === 'history' || currentView === 'done' || currentView === 'archived'}
                    />
                    <QuickAddModal />
                    {confirmModal}
                    <CloseBehaviorModal
                        isOpen={closePromptOpen}
                        title={closeLabel('closeTitle', 'settings.closeBehaviorPromptTitle', 'Close Mindwtr?')}
                        description={closeLabel('closeDetail',
                            'settings.closeBehaviorPromptBody',
                            'Do you want Mindwtr to stay running in the tray or quit completely?'
                        )}
                        rememberLabel={translateOrFallback('settings.closeBehaviorRemember', "Don't ask again")}
                        stayLabel={closeLabel('hide', 'settings.closeBehaviorTray', 'Keep running in tray')}
                        quitLabel={closeLabel('quit', 'settings.closeBehaviorQuit', 'Quit the app')}
                        cancelLabel={translateOrFallback('common.cancel', 'Cancel')}
                        remember={closePromptRemember}
                        onRememberChange={setClosePromptRememberValue}
                        onCancel={() => {
                            setClosePromptOpenValue(false);

                            resetCloseFlushGate();
                        }}
                        onStay={() => {
                            const apply = async () => {
                                if (closePromptRememberRef.current) {
                                    await persistCloseBehavior('tray');
                                }
                                setClosePromptOpenValue(false);

                                await hideToTray();
                            };
                            apply().catch((error) => {
                                setClosePromptOpenValue(false);
                                void logError(error, { scope: 'app', step: 'close-tray' });
                            });
                        }}
                        onQuit={() => {
                            const apply = async () => {
                                if (closePromptRememberRef.current) {
                                    await persistCloseBehavior('quit');
                                }
                                setClosePromptOpenValue(false);
                                await quitApp();
                            };
                            apply().catch((error) => {
                                setClosePromptOpenValue(false);
                                void logError(error, { scope: 'app', step: 'close-quit' });
                            });
                        }}
                    />
                    <CalendarOpenTaskModal controller={taskLinkController} readOnly={taskLinkController.openTask?.status === 'archived'} />
                    {externalSyncChange && (
                        <Dialog
                            onClose={() => !resolvingExternalSync && setExternalSyncChange(null)}
                            labelledBy="external-sync-change-title"
                            placement="top"
                            overlayClassName="pt-[20vh]"
                            panelClassName="max-w-lg max-h-[70vh]"
                        >
                            <DialogBody className="px-4 py-3 border-b">
                                <h3 id="external-sync-change-title" className="font-semibold">
                                    {translateOrFallback('settings.externalSyncChangeTitle', 'External sync change detected')}
                                </h3>
                                <p className="text-xs text-muted-foreground mt-1">
                                    {translateOrFallback(
                                        'settings.externalSyncChangeBody',
                                        'The sync file changed while local edits were pending. Choose how to continue.'
                                    )}
                                </p>
                                <p className="text-xs text-muted-foreground mt-2">
                                    {translateOrFallback('settings.lastSync', 'Last sync')}: {externalSyncChange.lastSyncAt || translateOrFallback('settings.lastSyncNever', 'Never')}
                                </p>
                            </DialogBody>
                            <DialogFooter className="p-4 flex flex-wrap justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setExternalSyncChange(null)}
                                    disabled={resolvingExternalSync}
                                    className="px-3 py-1.5 rounded-md text-sm bg-muted hover:bg-muted/80 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {translateOrFallback('common.reviewLater', 'Review later')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => resolveExternalSync('use-external')}
                                    disabled={resolvingExternalSync}
                                    className="px-3 py-1.5 rounded-md text-sm bg-muted hover:bg-muted/80 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {translateOrFallback('settings.useExternal', 'Use external')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => resolveExternalSync('merge')}
                                    disabled={resolvingExternalSync}
                                    className="px-3 py-1.5 rounded-md text-sm bg-secondary text-secondary-foreground hover:bg-secondary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {translateOrFallback('settings.mergeChanges', 'Merge')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => resolveExternalSync('keep-local')}
                                    disabled={resolvingExternalSync}
                                    className="px-3 py-1.5 rounded-md text-sm bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {translateOrFallback('settings.keepLocal', 'Keep local')}
                                </button>
                            </DialogFooter>
                        </Dialog>
                    )}
                </Layout>
            </KeybindingProvider>
        </ErrorBoundary>
    );
}

export default App;
