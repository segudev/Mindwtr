import React from 'react';
import { markDesktopStartup } from './lib/startup-profiler';
import ReactDOM from 'react-dom/client';
import './index.css';

import {
    consoleLogger,
    getPersistenceStatus,
    setLogger,
    setStorageAdapter,
} from '@mindwtr/core';
import { LanguageProvider } from './contexts/language-context';
import { isTauriRuntime } from './lib/runtime';
import { syncDesktopDateFormatting } from './lib/system-locale';
import { invokeNative, preloadNativeTransport } from './lib/tauri-invoke';
import { reportError } from './lib/report-error';
import { webStorage } from './lib/storage-adapter-web';
import { isDiagnosticsEnabled, logError, logInfo, logWarn, setupGlobalErrorLogging } from './lib/app-log';
import {
    THEME_STORAGE_KEY,
    applyNativeTheme,
    applyThemeMode,
    coerceDesktopThemeMode,
    resolveNativeTheme,
} from './lib/theme';
import { TEXT_SIZE_STORAGE_KEY, applyDesktopTextSize, coerceDesktopTextSize } from './lib/text-size';
import { FONT_FAMILY_STORAGE_KEY, applyDesktopFontFamily, coerceDesktopFontFamily } from './lib/font-family';
import { loadStoredFullscreen } from './lib/window-state';
import { restoreStoredWebviewZoom } from './lib/webview-zoom';
import { isQuickAddWindowLocation } from './lib/quick-add-window';

let coreLoggerBridgeInstalled = false;

const buildCoreLogExtra = (payload: {
    category?: string;
    context?: Record<string, unknown>;
    error?: unknown;
}): Record<string, unknown> | undefined => {
    const extra: Record<string, unknown> = {
        ...(payload.context ?? {}),
    };
    if (payload.category) {
        extra.category = payload.category;
    }
    if (payload.error) {
        extra.error = payload.error instanceof Error ? payload.error.message : String(payload.error);
        if (payload.error instanceof Error && payload.error.name) {
            extra.errorName = payload.error.name;
        }
        if (payload.error instanceof Error && payload.error.stack) {
            extra.errorStack = payload.error.stack;
        }
    }
    return Object.keys(extra).length > 0 ? extra : undefined;
};

const installCoreLoggerBridge = () => {
    if (coreLoggerBridgeInstalled) return;
    coreLoggerBridgeInstalled = true;
    setLogger((payload) => {
        consoleLogger(payload);
        const scope = payload.scope ?? 'core';
        const extra = buildCoreLogExtra(payload);
        if (payload.level === 'error') {
            void logError(payload.error ?? payload.message, {
                scope,
                extra,
                message: payload.message,
                force: payload.force,
            });
            return;
        }
        if (payload.level === 'warn') {
            void logWarn(payload.message, { scope, extra, force: payload.force });
            return;
        }
        void logInfo(payload.message, { scope, extra, force: payload.force });
    });
};

installCoreLoggerBridge();
const isQuickAddWindow = isQuickAddWindowLocation();
if (isQuickAddWindow) {
    document.documentElement.dataset.quickAddWindow = 'true';
}

async function initStorage() {
    if (isTauriRuntime()) {
        const { tauriStorage, getDesktopSaveStatus } = await import('./lib/storage-adapter');
        setStorageAdapter(tauriStorage);

        if (import.meta.env.VITE_STARTUP_PROFILING === '1') {
            Object.defineProperty(window, '__mindwtrSaveStatus', {
                value: () => ({ core: getPersistenceStatus(), desktop: getDesktopSaveStatus() }),
                configurable: true,
            });
        }
        return;
    }

    setStorageAdapter(webStorage);
}

async function restoreFullscreenState() {
    if (!isTauriRuntime()) return;
    if (!loadStoredFullscreen(localStorage)) return;
    try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const current = getCurrentWindow();
        if (await current.isFullscreen()) return;
        await current.setFullscreen(true);
    } catch (error) {
        void logWarn('Failed to restore fullscreen state', {
            scope: 'window',
            extra: {
                step: 'restoreFullscreen',
                error: error instanceof Error ? error.message : String(error),
            },
        });
    }
}

async function restoreWebviewZoomState() {
    if (!isTauriRuntime()) return;
    try {
        await restoreStoredWebviewZoom({ storage: localStorage });
    } catch (error) {
        void logWarn('Failed to restore webview zoom', {
            scope: 'window',
            extra: {
                step: 'restoreWebviewZoom',
                error: error instanceof Error ? error.message : String(error),
            },
        });
    }
}

function installFileDropNavigationGuard() {
    const isFileDrag = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    document.addEventListener('dragover', (event) => {
        if (isFileDrag(event)) event.preventDefault();
    });
    document.addEventListener('drop', (event) => {
        if (isFileDrag(event)) event.preventDefault();
    });
}

async function signalUiReady() {
    if (!isTauriRuntime()) return;
    try {

        await preloadNativeTransport();
        await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        await invokeNative('notify_ui_ready');
    } catch (error) {
        void logWarn('Failed to signal UI ready', {
            scope: 'window',
            extra: { error: error instanceof Error ? error.message : String(error) },
        });
    }
}

async function bootstrap() {
    markDesktopStartup('bootstrap');
    installFileDropNavigationGuard();

    await initStorage();
    markDesktopStartup('storage_adapter_ready');

    const initialTheme = coerceDesktopThemeMode(
        localStorage.getItem(THEME_STORAGE_KEY),
    );
    applyThemeMode(initialTheme);
    applyDesktopTextSize(coerceDesktopTextSize(
        localStorage.getItem(TEXT_SIZE_STORAGE_KEY),
    ));
    applyDesktopFontFamily(coerceDesktopFontFamily(
        localStorage.getItem(FONT_FAMILY_STORAGE_KEY),
    ));
    if (isTauriRuntime()) {
        void applyNativeTheme(
            resolveNativeTheme(initialTheme),
            () => import('@tauri-apps/api/app'),
            () => import('@tauri-apps/api/window'),
        );
    }

    if (isDiagnosticsEnabled()) setupGlobalErrorLogging();
    if (!isQuickAddWindow) {
        await restoreFullscreenState();
        await restoreWebviewZoomState();
    }

    const RootApp = isQuickAddWindow
        ? (await import('./QuickAddWindowApp.tsx')).QuickAddWindowApp
        : (await import('./App.tsx')).default;

    syncDesktopDateFormatting({ language: 'en' });
    if (!isQuickAddWindow && isTauriRuntime()) void logInfo('Desktop regional date formatting initialized', {
        scope: 'settings', force: true,
        extra: { releaseCheck: 'v1.3.10/desktop-regional-date', outcome: 'configured' },
    });
    ReactDOM.createRoot(document.getElementById('root')!).render(
        <React.StrictMode>
            <LanguageProvider>
                <RootApp />
            </LanguageProvider>
        </React.StrictMode>,
    );

    if (!isQuickAddWindow) {
        requestAnimationFrame(() => markDesktopStartup('shell_ready'));
        void signalUiReady();
    }
}

bootstrap().catch((error) => reportError('Failed to start app', error));
