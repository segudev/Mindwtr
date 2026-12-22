import { SQLITE_SCHEMA_VERSION } from '@mindwtr/core';
import { isDiagnosticsEnabled, logInfo } from './app-log';
import { isTauriRuntime } from './runtime';

let startupContextLogged = false;

const getLoggingReason = (loggingEnabled: boolean): string => {
    if (isDiagnosticsEnabled()) return 'diagnostics-build';
    return loggingEnabled ? 'user-enabled' : 'startup-force';
};


export async function logDesktopStartupContext(loggingEnabled: boolean): Promise<void> {
    if (startupContextLogged) return;
    startupContextLogged = true;

    const [version, syncBackend] = await Promise.all([
        isTauriRuntime()
            ? import('@tauri-apps/api/app')
                .then(({ getVersion }) => getVersion())
                .catch(() => 'unknown')
            : Promise.resolve('web'),
        isTauriRuntime()
            ? import('./sync-service')
                .then(({ SyncService }) => SyncService.getSyncBackend())
                .catch(() => 'off')
            : Promise.resolve('off'),
    ]);

    void logInfo('App started', {
        scope: 'startup',
        force: true,
        extra: {
            version,
            locale: navigator.language,
            syncBackend,
            schemaVersion: String(SQLITE_SCHEMA_VERSION),
            loggingReason: getLoggingReason(loggingEnabled),
        },
    });
}
