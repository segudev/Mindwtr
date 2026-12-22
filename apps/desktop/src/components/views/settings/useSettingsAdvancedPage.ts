import { useCallback, useEffect, useState } from 'react';
import { useTaskStore, type AppData } from '@mindwtr/core';

import { reportError } from '../../../lib/report-error';
import {
    isSupportedProxyUrl,
    normalizeProxyUrl,
    syncNativeProxyUrl,
} from '../../../lib/tauri-http';
import {
    DEFAULT_LOCAL_API_PORT,
    getLocalApiServerStatus,
    normalizeLocalApiPortInput,
    setLocalApiServerConfig,
    type LocalApiServerStatus,
} from '../../../lib/local-api-server';
import { useUiStore } from '../../../store/ui-store';
import type { SettingsLabels } from './labels';
import type { SettingsAdvancedPageProps } from './SettingsAdvancedPage';
import type { SettingsKeyboardWindowProps } from './SettingsMainPage';

type UseSettingsAdvancedPageOptions = {
    loadEnabled?: boolean;
    isTauri: boolean;
    showSaved: () => void;
    t: Pick<SettingsLabels, 'localApiPortInvalid' | 'networkProxyInvalid'>;
};

export function useSettingsAdvancedPage({
    loadEnabled = true,
    isTauri,
    showSaved,
    t,
}: UseSettingsAdvancedPageOptions): Omit<
    SettingsAdvancedPageProps,
    't' | keyof SettingsKeyboardWindowProps
> {
    const settings =
        useTaskStore((state) => state.settings) ?? ({} as AppData['settings']);
    const updateSettings = useTaskStore((state) => state.updateSettings);
    const showToast = useUiStore((state) => state.showToast);

    const [localApiStatus, setLocalApiStatus] = useState<LocalApiServerStatus>({
        enabled: false,
        running: false,
        port: DEFAULT_LOCAL_API_PORT,
        url: null,
        error: null,
    });
    const [localApiPortInput, setLocalApiPortInput] = useState(
        String(DEFAULT_LOCAL_API_PORT),
    );
    const [localApiBusy, setLocalApiBusy] = useState(false);
    const [localApiPortError, setLocalApiPortError] = useState('');
    const [networkProxyUrl, setNetworkProxyUrl] = useState(() =>
        normalizeProxyUrl(settings?.network?.proxyUrl),
    );
    useEffect(() => {
        setNetworkProxyUrl(normalizeProxyUrl(settings?.network?.proxyUrl));
    }, [settings?.network?.proxyUrl]);

    const applyLocalApiStatus = useCallback((status: LocalApiServerStatus) => {
        setLocalApiStatus(status);
        setLocalApiPortInput(String(status.port || DEFAULT_LOCAL_API_PORT));
        setLocalApiPortError('');
    }, []);

    useEffect(() => {
        if (!loadEnabled || !isTauri) return;
        let cancelled = false;
        getLocalApiServerStatus()
            .then((status) => {
                if (!cancelled) applyLocalApiStatus(status);
            })
            .catch((error) => {
                if (!cancelled) {
                    setLocalApiPortError(error instanceof Error ? error.message : String(error));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [loadEnabled, applyLocalApiStatus, isTauri]);

    const onSaveNetworkProxy = useCallback(async () => {
        const trimmedProxyUrl = normalizeProxyUrl(networkProxyUrl);
        if (!isSupportedProxyUrl(trimmedProxyUrl)) {
            showToast(t.networkProxyInvalid, 'error');
            return;
        }
        try {

            await syncNativeProxyUrl(trimmedProxyUrl);
        } catch (error) {
            reportError('Failed to apply proxy to native sync', error);
            showToast(error instanceof Error ? error.message : String(error), 'error');
            return;
        }
        await updateSettings({
            network: {

                proxyUrl: trimmedProxyUrl,
            },
        });
        setNetworkProxyUrl(trimmedProxyUrl);
        showSaved();
    }, [networkProxyUrl, showSaved, showToast, t.networkProxyInvalid, updateSettings]);

    const onLocalApiToggle = useCallback(
        async (enabled: boolean) => {
            if (!isTauri || localApiBusy) return;
            const port = normalizeLocalApiPortInput(localApiPortInput);
            if (!port) {
                setLocalApiPortError(t.localApiPortInvalid);
                return;
            }
            setLocalApiBusy(true);
            try {
                const status = await setLocalApiServerConfig({ enabled, port });
                applyLocalApiStatus(status);
                if (enabled && !status.running && status.error) {
                    setLocalApiPortError(status.error);
                    return;
                }
                showSaved();
            } catch (error) {
                setLocalApiPortError(error instanceof Error ? error.message : String(error));
                reportError('Failed to update local API server', error);
            } finally {
                setLocalApiBusy(false);
            }
        },
        [
            applyLocalApiStatus,
            isTauri,
            localApiBusy,
            localApiPortInput,
            showSaved,
            t.localApiPortInvalid,
        ],
    );

    const onLocalApiPortCommit = useCallback(async () => {
        if (!isTauri || localApiBusy) return;
        const port = normalizeLocalApiPortInput(localApiPortInput);
        if (!port) {
            setLocalApiPortError(t.localApiPortInvalid);
            return;
        }
        if (port === localApiStatus.port) {
            setLocalApiPortError('');
            return;
        }
        setLocalApiBusy(true);
        try {
            const status = await setLocalApiServerConfig({
                enabled: localApiStatus.enabled,
                port,
            });
            applyLocalApiStatus(status);
            if (localApiStatus.enabled && !status.running && status.error) {
                setLocalApiPortError(status.error);
                return;
            }
            showSaved();
        } catch (error) {
            setLocalApiPortError(error instanceof Error ? error.message : String(error));
            reportError('Failed to update local API server port', error);
        } finally {
            setLocalApiBusy(false);
        }
    }, [
        applyLocalApiStatus,
        isTauri,
        localApiBusy,
        localApiPortInput,
        localApiStatus.enabled,
        localApiStatus.port,
        showSaved,
        t.localApiPortInvalid,
    ]);

    return {
        isTauri,
        localApiStatus,
        localApiPortInput,
        localApiBusy,
        localApiPortError,
        networkProxyUrl,
        onLocalApiToggle,
        onLocalApiPortInputChange: setLocalApiPortInput,
        onLocalApiPortCommit,
        onNetworkProxyUrlChange: setNetworkProxyUrl,
        onSaveNetworkProxy,
    };
}
