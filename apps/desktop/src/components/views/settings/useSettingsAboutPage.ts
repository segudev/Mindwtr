import { useCallback, useEffect, useState } from 'react';

import { version as pkgVersion } from '../../../../package.json';
import { getLogPath } from '../../../lib/app-log';
import { reportError } from '../../../lib/report-error';
import { isTauriRuntime } from '../../../lib/runtime';
import { measureSettingsOpenStep } from '../../../lib/settings-open-diagnostics';

export function useSettingsAboutPage() {
    const isTauri = isTauriRuntime();
    const [appVersion, setAppVersion] = useState(pkgVersion);
    const [logPath, setLogPath] = useState('');

    useEffect(() => {
        if (!isTauri) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            measureSettingsOpenStep('app-version', async () => {
                const { getVersion } = await import('@tauri-apps/api/app');
                return getVersion();
            })
                .then((version) => {
                    if (!cancelled) setAppVersion(version);
                })
                .catch((error) => reportError('Failed to read app version', error));

            measureSettingsOpenStep('log-path', () => getLogPath())
                .then((path) => {
                    if (path && !cancelled) setLogPath(path);
                })
                .catch((error) => reportError('Failed to read log path', error));
        }, 0);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [isTauri]);

    const onOpenLink = useCallback((url: string) => {
        if (!isTauri) {
            window.open(url, '_blank', 'noopener,noreferrer');
            return;
        }
        import('@tauri-apps/plugin-shell')
            .then(({ open }) => open(url))
            .catch((error) => reportError('Failed to open external link', error));
    }, [isTauri]);

    return { aboutPageProps: { appVersion, onOpenLink }, logPath };
}
