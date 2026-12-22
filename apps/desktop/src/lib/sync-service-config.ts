import { clearAttachmentUploadGiveUps, generateUUID } from '@mindwtr/core';

import type { CloudConfig } from './sync-attachment-backends';
import { normalizeSyncBackend, type SyncBackend } from './sync-service-utils';

export const SYNC_BACKEND_KEY = 'mindwtr-sync-backend';
export const CLOUD_URL_KEY = 'mindwtr-cloud-url';
export const CLOUD_TOKEN_KEY = 'mindwtr-cloud-token';
export const CLOUD_ALLOW_INSECURE_HTTP_KEY = 'mindwtr-cloud-allow-insecure-http';
export const CLOUD_REMEMBER_TOKEN_KEY = 'mindwtr-cloud-remember-token';
const BROWSER_CONFIGURATION_GENERATION = 'mindwtr-browser-sync-configuration-generation';
export const getBrowserSyncConfigurationGeneration = (): string => localStorage.getItem(BROWSER_CONFIGURATION_GENERATION) || '';
const invalidateBrowserConfiguration = () => localStorage.setItem(BROWSER_CONFIGURATION_GENERATION, generateUUID());

type ConfigDeps = {
    isTauriRuntimeEnv: () => boolean;
    maybeMigrateLegacyLocalStorageToConfig: () => Promise<void>;
    reportError: (message: string, error: unknown) => void;
    invokeNative: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
};

type ConfigWriteDeps = ConfigDeps & {
    startFileWatcher: () => Promise<void>;
};

export const getSyncBackendLocal = (): SyncBackend => {
    return normalizeSyncBackend(localStorage.getItem(SYNC_BACKEND_KEY));
};

const setSyncBackendLocal = (backend: SyncBackend) => {
    invalidateBrowserConfiguration();
    localStorage.setItem(SYNC_BACKEND_KEY, backend);
};

export const getCloudConfigLocal = (): CloudConfig => {
    const rememberToken = localStorage.getItem(CLOUD_REMEMBER_TOKEN_KEY) === 'true';
    const sessionToken = sessionStorage.getItem(CLOUD_TOKEN_KEY) || '';
    const legacyLocalToken = localStorage.getItem(CLOUD_TOKEN_KEY) || '';
    const token = rememberToken ? (legacyLocalToken || sessionToken) : (sessionToken || legacyLocalToken);
    if (!rememberToken && !sessionToken && legacyLocalToken) {
        sessionStorage.setItem(CLOUD_TOKEN_KEY, legacyLocalToken);
        localStorage.removeItem(CLOUD_TOKEN_KEY);
    }
    return {
        url: localStorage.getItem(CLOUD_URL_KEY) || '',
        token,
        allowInsecureHttp: localStorage.getItem(CLOUD_ALLOW_INSECURE_HTTP_KEY) === 'true',
        rememberToken,
    };
};

const setCloudConfigLocal = (config: { url: string; token?: string; allowInsecureHttp?: boolean; rememberToken?: boolean }) => {
    invalidateBrowserConfiguration();
    const rememberToken = config.rememberToken === true;
    localStorage.setItem(CLOUD_URL_KEY, config.url);
    localStorage.setItem(CLOUD_ALLOW_INSECURE_HTTP_KEY, config.allowInsecureHttp === true ? 'true' : 'false');
    if (rememberToken) {
        localStorage.setItem(CLOUD_REMEMBER_TOKEN_KEY, 'true');
    } else {
        localStorage.removeItem(CLOUD_REMEMBER_TOKEN_KEY);
    }
    if (config.token) {
        if (rememberToken) {
            localStorage.setItem(CLOUD_TOKEN_KEY, config.token);
            sessionStorage.removeItem(CLOUD_TOKEN_KEY);
        } else {
            sessionStorage.setItem(CLOUD_TOKEN_KEY, config.token);
            localStorage.removeItem(CLOUD_TOKEN_KEY);
        }
    } else {
        sessionStorage.removeItem(CLOUD_TOKEN_KEY);
        localStorage.removeItem(CLOUD_TOKEN_KEY);
    }
};

export async function readSyncBackend(deps: ConfigDeps): Promise<SyncBackend> {
    if (!deps.isTauriRuntimeEnv()) return getSyncBackendLocal();
    await deps.maybeMigrateLegacyLocalStorageToConfig();
    try {
        const backend = await deps.invokeNative<string>('get_sync_backend');
        return normalizeSyncBackend(backend);
    } catch (error) {
        deps.reportError('Failed to get sync backend', error);
        return 'off';
    }
}

export async function writeSyncBackend(backend: SyncBackend, deps: ConfigWriteDeps): Promise<void> {
    if (!deps.isTauriRuntimeEnv()) {
        setSyncBackendLocal(backend);
        clearAttachmentUploadGiveUps();
        return;
    }
    try {
        await deps.invokeNative('set_sync_backend', { backend });
        clearAttachmentUploadGiveUps();
        await deps.startFileWatcher();
    } catch (error) {
        deps.reportError('Failed to set sync backend', error);
        throw error;
    }
}

export async function readCloudConfig(
    deps: ConfigDeps,
    options?: { silent?: boolean },
): Promise<CloudConfig> {
    if (!deps.isTauriRuntimeEnv()) return getCloudConfigLocal();
    await deps.maybeMigrateLegacyLocalStorageToConfig();
    try {
        return await deps.invokeNative<CloudConfig>('get_cloud_config');
    } catch (error) {
        if (!options?.silent) {
            deps.reportError('Failed to get Self-Hosted config', error);
        }
        return { url: '', token: '', allowInsecureHttp: false };
    }
}

export async function writeCloudConfig(
    config: { url: string; token?: string; allowInsecureHttp?: boolean; rememberToken?: boolean },
    deps: ConfigDeps,
): Promise<void> {
    if (!deps.isTauriRuntimeEnv()) {
        setCloudConfigLocal(config);
        clearAttachmentUploadGiveUps();
        return;
    }
    try {
        await deps.invokeNative('set_cloud_config', {
            url: config.url,
            token: config.token || '',
            allowInsecureHttp: config.allowInsecureHttp === true,
        });
        clearAttachmentUploadGiveUps();
    } catch (error) {
        deps.reportError('Failed to set Self-Hosted config', error);
        throw error;
    }
}

export async function readSyncPath(deps: ConfigDeps): Promise<string> {
    if (!deps.isTauriRuntimeEnv()) return '';
    try {
        return await deps.invokeNative<string>('get_sync_path');
    } catch (error) {
        deps.reportError('Failed to get sync path', error);
        return '';
    }
}

export async function writeSyncPath(
    path: string,
    deps: ConfigWriteDeps,
): Promise<{ success: boolean; path: string; error?: string }> {
    if (!deps.isTauriRuntimeEnv()) {
        return { success: false, path: '', error: 'Desktop runtime is required for file sync.' };
    }
    try {
        const result = await deps.invokeNative<{ success: boolean; path: string }>('set_sync_path', { syncPath: path });
        if (result?.success) {
            clearAttachmentUploadGiveUps();
            await deps.startFileWatcher();
        }
        return result;
    } catch (error) {
        deps.reportError('Failed to set sync path', error);
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, path: '', error: message };
    }
}

export async function testSyncPath(path: string, deps: ConfigDeps): Promise<void> {
    if (!deps.isTauriRuntimeEnv()) {
        throw new Error('Desktop runtime is required to test a file sync folder.');
    }
    try {
        await deps.invokeNative('test_sync_path', { syncPath: path });
    } catch (error) {
        deps.reportError('Failed to test sync path', error);
        throw error;
    }
}

export async function clearSyncPath(deps: ConfigWriteDeps): Promise<void> {
    if (!deps.isTauriRuntimeEnv()) return;
    try {
        await deps.invokeNative('clear_sync_path');
        clearAttachmentUploadGiveUps();
        await deps.startFileWatcher();
    } catch (error) {
        deps.reportError('Failed to clear sync path', error);
        throw error;
    }
}
