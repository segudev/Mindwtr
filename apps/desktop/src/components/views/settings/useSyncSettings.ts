import { useCallback, useEffect, useRef, useState } from 'react';
import {
    SyncService,
    type DesktopSyncConfigOverride,
} from '../../../lib/sync-service';
import { classifySyncEncryptionFailure } from '../../../lib/sync-encryption-service';
import { useUiStore } from '../../../store/ui-store';
import { showSyncErrorToast } from '../../../lib/sync-error-toast';
import { logError, logInfo } from '../../../lib/app-log';


const ACTIVATION_PROBE_ATTEMPTS = 3;
import { markSettingsOpenTrace, measureSettingsOpenStep } from '../../../lib/settings-open-diagnostics';
import { useLanguage } from '../../../contexts/language-context';
import { reportSettingsFailure, resolveSettingsFeedback } from './settings-feedback';
import {
    addBreadcrumb,
    CLOCK_SKEW_THRESHOLD_MS,
    formatActivationMissingAttachments,
    getBackupSourceFileDiagnostic,
    getInMemoryAppDataSnapshot,
    isConnectionAllowed,
    isSyncFileLockUnavailableError,
    isSyncEncryptionRemoteVersionUnavailableError,
    isValidCloudSyncToken,
    safeFormatDate,
    SYNC_LOCAL_INSECURE_URL_OPTIONS,
    summarizeMergeStats,
    updateSettingsFromLatest,
    useTaskStore,
    type AppData,
    type SyncBackend,
} from '@mindwtr/core';
import { formatImportDiagnostic, type ImportDiagnostic } from '@mindwtr/core/import-diagnostics';
import { summarizeBackupMerge } from '@mindwtr/core/import-runner';
import {
    exportDesktopBackup,
    exportDesktopCsv,
    inspectDesktopBackup,
    mergeDesktopBackup,
    restoreDesktopBackup,
} from '../../../lib/data-transfer';
import { getWebDefaultCloudUrl } from '../../../lib/web-runtime-config';
import { isValidHttpUrl } from './sync/sync-page-utils';
import { useSyncEncryptionSettings } from './sync/useSyncEncryptionSettings';
import type {
    SettingsDataTransferProps,
    SettingsSyncPageProps,
    SyncPreferences,
    TransferAction,
} from './sync/types';

export type { SyncBackend };
export type CloudTestState = 'idle' | 'success' | 'error';

class SyncPathConfigurationError extends Error {}

const IMPORT_DIAGNOSTIC_FALLBACKS: Record<string, string> = {
    'settings.backupDiagnostics.newerVersion': 'This backup was created by a newer Mindwtr version ({{version}}).',
    'settings.backupDiagnostics.noActiveRecords': 'This backup does not contain any active tasks or projects.',
    'settings.backupDiagnostics.olderVersion': 'This backup was created by an older Mindwtr version ({{version}}).',
    'settings.backupDiagnostics.tooLarge': 'The selected backup file is too large. Choose a backup no larger than {{maxSizeMb}} MB.',
    'settings.backupDiagnostics.unknownSize': 'Mindwtr could not verify the selected backup file size. Copy it locally and try again.',
    'settings.importDiagnostics.cannotRead': 'Mindwtr could not safely read this export.',
};


const buildBackupConfirmation = (
    validation: NonNullable<Awaited<ReturnType<typeof inspectDesktopBackup>>>,
    effect: string,
    formatText: (key: string, fallback: string, replacements: Record<string, string | number>) => string,
    formatDiagnostic: (diagnostic: ImportDiagnostic) => string,
): string => [
    validation.metadata?.backupAt
        ? formatText('settings.backupMobile.backupDateLabel', 'Backup date: {{backupDate}}', {
            backupDate: new Date(validation.metadata.backupAt).toLocaleString(),
        })
        : validation.metadata?.fileName
            ? formatText('settings.backupMobile.fileLabel', 'File: {{fileName}}', {
                fileName: validation.metadata.fileName,
            })
            : null,
    formatText('settings.backupMobile.backupPreviewCounts', 'Contains {{taskCount}} tasks and {{projectCount}} projects.', {
        taskCount: validation.metadata?.taskCount ?? 0,
        projectCount: validation.metadata?.projectCount ?? 0,
    }),
    effect,
    ...(() => {
        const warnings = validation.diagnostics
            .filter((diagnostic) => diagnostic.severity === 'warning')
            .map(formatDiagnostic);
        return warnings.length > 0 ? ['', ...warnings] : [];
    })(),
].filter(Boolean).join('\n');

const formatClockSkew = (ms: number): string => {
    if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    const seconds = ms / 1000;
    if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
    const minutes = seconds / 60;
    return `${minutes.toFixed(1)} min`;
};

type UseSyncSettingsOptions = {
    loadEnabled?: boolean;
    appVersion: string;
    isTauri: boolean;
    showSaved: () => void;
    selectSyncFolderTitle: string;
    lastSyncNeverLabel: string;
    requestConfirmation: (options: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
};

export const useSyncSettings = ({
    loadEnabled = true,
    appVersion,
    isTauri,
    showSaved,
    selectSyncFolderTitle,
    lastSyncNeverLabel,
    requestConfirmation,
}: UseSyncSettingsOptions) => {


    const [lastKnownSelection] = useState(() => SyncService.getLastKnownSyncSelection());
    const seed = lastKnownSelection.configuration;
    const [syncPath, setSyncPath] = useState(seed?.syncPath ?? '');
    const [syncStatus, setSyncStatus] = useState(() => SyncService.getSyncStatus());
    const [syncError, setSyncError] = useState<string | null>(null);
    const [syncBackend, setSyncBackend] = useState<SyncBackend>(lastKnownSelection.backend ?? 'off');
    const [persistedSyncBackend, setPersistedSyncBackend] = useState<SyncBackend>(lastKnownSelection.backend ?? 'off');
    const [isTestingSyncPath, setIsTestingSyncPath] = useState(false);
    const [isTestingCloud, setIsTestingCloud] = useState(false);
    const [cloudTestState, setCloudTestState] = useState<CloudTestState>('idle');
    const [cloudUrl, setCloudUrl] = useState(seed?.cloud.url ?? '');
    const [cloudToken, setCloudToken] = useState(seed?.cloud.token ?? '');
    const [cloudRememberToken, setCloudRememberToken] = useState(seed?.cloud.rememberToken === true);
    const [cloudAllowInsecureHttp, setCloudAllowInsecureHttp] = useState(seed?.cloud.allowInsecureHttp === true);
    const hasPendingSyncConfiguration = useRef(false);


    const activateSelectedBackend = useRef<SyncBackend | null>(null);


    const handleSyncRef = useRef<() => Promise<void>>(async () => undefined);
    const syncConfigurationGeneration = useRef(0);
    const [calendarFeedUrl, setCalendarFeedUrl] = useState<string | null>(null);
    const [calendarFeedBusy, setCalendarFeedBusy] = useState(false);
    const [calendarFeedReloadToken, setCalendarFeedReloadToken] = useState(0);
    const [snapshots, setSnapshots] = useState<string[]>([]);
    const [isLoadingSnapshots, setIsLoadingSnapshots] = useState(false);
    const [isRestoringSnapshot, setIsRestoringSnapshot] = useState(false);
    const [transferAction, setTransferAction] = useState<TransferAction>(null);
    const showToast = useUiStore((state) => state.showToast);
    const settings = useTaskStore((state) => state.settings) ?? ({} as AppData['settings']);
    const { t } = useLanguage();

    const advanceSyncConfigurationGeneration = useCallback((): number => {
        syncConfigurationGeneration.current += 1;
        return syncConfigurationGeneration.current;
    }, []);

    const resolveText = useCallback((key: string, fallback: string): string => {
        return resolveSettingsFeedback(t, key, fallback);
    }, [t]);
    const formatSyncPathError = useCallback((message?: string): string => {
        const normalized = (message || '').toLowerCase();
        if ([
            'could not create a file in this folder',
            'could not finish writing a file in this folder',
            'could not finalize a file in this folder',
            'wrote a file but could not read it back',
            'could not remove the test file',
        ].some((stage) => normalized.includes(stage))) {
            return message || resolveText('settings.syncMobile.failedToSetSyncPath', 'Failed to set sync path');
        }
        if (normalized.includes('must be a directory')) {
            return resolveText(
                'settings.sync.folderRequired',
                'Select a folder for sync, not a backup JSON file.',
            );
        }
        if (normalized.includes('permission denied') || normalized.includes('operation not permitted')) {
            return resolveText(
                'settings.sync.folderPermissionDenied',
                'Mindwtr cannot access this folder. Choose a folder you own, then try again.',
            );
        }
        return resolveText('settings.syncMobile.failedToSetSyncPath', 'Failed to set sync path');
    }, [resolveText]);

    const toErrorMessage = useCallback((error: unknown, fallback: string): string => {
        if (error instanceof Error && error.message.trim()) return error.message.trim();
        const text = String(error || '').trim();
        return text || fallback;
    }, []);

    const isManualInsecureOverride = useCallback((url: string, allowInsecureHttp: boolean): boolean => {
        if (!allowInsecureHttp) return false;
        try {
            if (new URL(url).protocol !== 'http:') return false;
        } catch {
            return false;
        }
        return !isConnectionAllowed(url, SYNC_LOCAL_INSECURE_URL_OPTIONS);
    }, []);

    const validateSyncHttpUrl = useCallback((url: string, allowInsecureHttp: boolean): boolean => {
        if (!isValidHttpUrl(url)) {
            const message = resolveText(
                'settings.sync.validHttpUrl',
                'Enter a valid http(s) URL.',
            );
            setSyncError(message);
            showToast(message, 'error');
            return false;
        }
        if (!isConnectionAllowed(url, {
            ...SYNC_LOCAL_INSECURE_URL_OPTIONS,
            allowInsecureHttp,
        })) {
            const message = resolveText(
                'settings.syncMobile.publicHttpSyncUrlsAreBlockedUseHttpsOrEnable',
                'Public HTTP sync URLs are blocked. Use HTTPS, or enable insecure HTTP only for a trusted private network.',
            );
            setSyncError(message);
            showToast(message, 'error');
            return false;
        }
        if (isManualInsecureOverride(url, allowInsecureHttp)) {
            showToast(resolveText(
                'settings.syncMobile.onlyUseThisOnTrustedNetworksSyncDataWillBe',
                'Only use insecure HTTP on trusted networks. Sync data will be sent unencrypted.',
            ), 'info');
        }
        return true;
    }, [isManualInsecureOverride, resolveText, showToast]);


    const validateCloudToken = useCallback((token: string): boolean => {
        if (!token) return true;
        if (!isValidCloudSyncToken(token)) {
            const message = resolveText(
                'settings.sync.invalidToken',
                'Sync token must be 20-512 characters using letters, numbers, or . _ ~ + / = -',
            );
            setSyncError(message);
            showToast(message, 'error');
            return false;
        }
        return true;
    }, [resolveText, showToast]);

    const formatText = useCallback((
        key: string,
        fallback: string,
        replacements: Record<string, string | number>,
    ): string => {
        return resolveSettingsFeedback(t, key, fallback, replacements);
    }, [t]);

    const formatImportDiagnosticText = useCallback((diagnostic: ImportDiagnostic): string => (
        formatImportDiagnostic(diagnostic, (key, values = {}) => formatText(
            key,
            IMPORT_DIAGNOSTIC_FALLBACKS[key] ?? IMPORT_DIAGNOSTIC_FALLBACKS['settings.importDiagnostics.cannotRead'],
            values,
        ))
    ), [formatText]);
    const formatImportError = useCallback((diagnostics: readonly ImportDiagnostic[], fallback: string): string => {
        const diagnostic = diagnostics.find((item) => item.severity === 'error');
        return diagnostic ? formatImportDiagnosticText(diagnostic) : fallback;
    }, [formatImportDiagnosticText]);
    const formatThrownBackupError = useCallback((error: unknown, fallback: string): string => {
        const diagnostic = getBackupSourceFileDiagnostic(error);
        return diagnostic ? formatImportDiagnosticText(diagnostic) : toErrorMessage(error, fallback);
    }, [formatImportDiagnosticText, toErrorMessage]);

    useEffect(() => {
        if (!loadEnabled) return;
        markSettingsOpenTrace('sync-settings-effect');
        const unsubscribe = SyncService.subscribeSyncStatus(setSyncStatus);
        const loadSnapshots = async () => {
            if (!isTauri) return;
            setIsLoadingSnapshots(true);
            try {
                setSnapshots(await measureSettingsOpenStep('sync-load-snapshots', () => SyncService.listDataSnapshots()));
            } finally {
                setIsLoadingSnapshots(false);
            }
        };
        const configurationLoadGeneration = syncConfigurationGeneration.current;
        measureSettingsOpenStep(
            'sync-load-configuration',
            () => SyncService.getPersistedSyncConfigurationSnapshot(),
        )
            .then((configuration) => {


                setPersistedSyncBackend(configuration.backend);
                if (syncConfigurationGeneration.current !== configurationLoadGeneration) return;
                setSyncPath(configuration.syncPath);
                setSyncBackend(configuration.backend);
                setCloudUrl(configuration.cloud.url);
                setCloudToken(configuration.cloud.token ?? '');
                setCloudRememberToken(configuration.cloud.rememberToken === true);
                setCloudAllowInsecureHttp(configuration.cloud.allowInsecureHttp === true);


                if (!isTauri && !configuration.cloud.url && !(configuration.cloud.token ?? '')) {
                    void getWebDefaultCloudUrl().then((defaultUrl) => {
                        if (!defaultUrl) return;
                        if (syncConfigurationGeneration.current !== configurationLoadGeneration) return;
                        setCloudUrl((current) => (current ? current : defaultUrl));
                    });
                }
            })
            .catch((error) => {
                void logError(error, { scope: 'sync', step: 'loadConfiguration' });
                setSyncError(resolveText('settings.feedback.loadFailed', "Couldn't load this setting. Try again."));
            });
        loadSnapshots().catch((error) => {
            void logError(error, { scope: 'sync', step: 'loadSnapshots' });
        });
        return unsubscribe;
    }, [loadEnabled, isTauri, resolveText]);

    useEffect(() => {
        if (!loadEnabled) return;
        if (
            syncBackend !== 'cloud'
            || persistedSyncBackend !== 'cloud'
        ) {
            setCalendarFeedUrl(null);
            return;
        }
        let cancelled = false;
        void SyncService.requestCalendarFeed('read')
            .then((result) => {
                if (!cancelled) setCalendarFeedUrl(result.url);
            })
            .catch((error) => {


                if (!cancelled) setCalendarFeedUrl(null);
                void logError(error, { scope: 'sync', step: 'loadCalendarFeed' });
            });
        return () => {
            cancelled = true;
        };
    }, [loadEnabled, persistedSyncBackend, syncBackend, calendarFeedReloadToken]);

    const handleCalendarFeedAction = useCallback(async (action: 'rotate' | 'revoke') => {
        setCalendarFeedBusy(true);
        try {
            const result = await SyncService.requestCalendarFeed(action);
            setCalendarFeedUrl(result.url);
            setSyncError(null);
            showToast(
                action === 'rotate'
                    ? resolveText('settings.sync.calendarFeedGenerated', 'Calendar feed URL generated.')
                    : resolveText('settings.sync.calendarFeedRevoked', 'Calendar feed revoked.'),
                'success',
            );
        } catch (error) {
            const message = resolveText('settings.feedback.actionFailed', "Couldn't complete this action. Try again.");
            void logError(error, { scope: 'sync', step: `calendarFeed:${action}` });
            setSyncError(message);
            showToast(message, 'error');
        } finally {
            setCalendarFeedBusy(false);
        }
    }, [resolveText, showToast]);

    const handleCopyCalendarFeedUrl = useCallback(async () => {
        if (!calendarFeedUrl) return;
        try {
            await navigator.clipboard.writeText(calendarFeedUrl);
            showToast(resolveText('settings.sync.calendarFeedCopied', 'Subscription URL copied.'), 'success');
        } catch (error) {
            void logError(error, { scope: 'sync', step: 'copyCalendarFeedUrl' });
            showToast(resolveText('settings.sync.calendarFeedCopyFailed', 'Could not copy the subscription URL.'), 'error');
        }
    }, [calendarFeedUrl, resolveText, showToast]);

    const handleSaveSyncPath = useCallback(async () => {
        if (!syncPath.trim()) return;
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setSyncPath(syncPath.trim());
        setSyncError(null);

        void logInfo('File Sync folder saved; running the verification sync to activate it', { scope: 'sync' });
        await handleSyncRef.current();
    }, [advanceSyncConfigurationGeneration, syncPath]);

    const handleTestSyncPath = useCallback(async () => {
        const path = syncPath.trim();
        if (!path || !isTauri) return;
        const testGeneration = syncConfigurationGeneration.current;
        setIsTestingSyncPath(true);
        setSyncError(null);
        try {
            await SyncService.testSyncPath(path);
            if (syncConfigurationGeneration.current !== testGeneration) return;
            showToast(resolveText('settings.folderTestSucceeded', 'Folder test passed.'), 'success');
        } catch (error) {
            void logError(error, { scope: 'sync', step: 'testSyncPath' });
            if (syncConfigurationGeneration.current !== testGeneration) return;
            const message = toErrorMessage(
                error,
                resolveText('settings.feedback.actionFailed', "Couldn't complete this action. Try again."),
            );
            setSyncError(message);
            showToast(message, 'error');
        } finally {
            setIsTestingSyncPath(false);
        }
    }, [isTauri, resolveText, showToast, syncPath, toErrorMessage]);

    const handleChangeSyncLocation = useCallback(async () => {
        try {
            if (!isTauri) return;

            const { open } = await import('../../../lib/native-dialog');
            const selected = await open({
                directory: true,
                multiple: false,
                title: selectSyncFolderTitle,
            });

            if (selected && typeof selected === 'string') {
                advanceSyncConfigurationGeneration();
                hasPendingSyncConfiguration.current = true;


                activateSelectedBackend.current = 'file';
                setSyncPath(selected);
                setSyncError(null);
            }
        } catch (error) {
            setSyncError(resolveText('settings.feedback.actionFailed', "Couldn't complete this action. Try again."));
            void logError(error, { scope: 'sync', step: 'changeLocation' });
        }
    }, [advanceSyncConfigurationGeneration, isTauri, resolveText, selectSyncFolderTitle, showToast]);

    const handleSetSyncBackend = useCallback(async (backend: SyncBackend) => {
        addBreadcrumb(`settings:syncBackend:${backend}`);
        const mutationGeneration = advanceSyncConfigurationGeneration();
        if (backend !== 'off') {
            if (backend !== persistedSyncBackend) {
                hasPendingSyncConfiguration.current = true;
                activateSelectedBackend.current = backend;
            }
            setSyncBackend(backend);
            setSyncError(null);
            return;
        }
        hasPendingSyncConfiguration.current = true;
        try {
            await SyncService.setSyncBackend(backend);
            setPersistedSyncBackend(backend);
            if (syncConfigurationGeneration.current === mutationGeneration) {
                hasPendingSyncConfiguration.current = false;
                setSyncBackend(backend);
                setSyncError(null);
                showSaved();
            }
        } catch (error) {
            void logError(error, { scope: 'sync', step: 'saveBackend' });
            setSyncError(resolveText('settings.feedback.saveFailed', "Couldn't save this setting. Try again."));
        }
    }, [
        advanceSyncConfigurationGeneration,
        persistedSyncBackend,
        resolveText,
        showSaved,
    ]);

    const handleTestCloudConnection = useCallback(async () => {
        const trimmedUrl = cloudUrl.trim();
        if (!trimmedUrl) {
            const message = resolveText('settings.sync.readyToVerify', 'Settings ready. Sync now to verify and save them.');
            setCloudTestState('error');
            showToast(message, 'info');
            return;
        }
        if (!validateSyncHttpUrl(trimmedUrl, cloudAllowInsecureHttp)) return;

        setIsTestingCloud(true);
        try {
            await SyncService.testCloudConnection({
                url: trimmedUrl,
                token: cloudToken.trim(),
                allowInsecureHttp: cloudAllowInsecureHttp,
            });
            setCloudTestState('success');
            setSyncError(null);
            showToast(resolveText('settings.syncMobile.selfHostedEndpointIsReachable', 'Self-hosted endpoint is reachable.'), 'success');
        } catch (error) {
            const message = resolveText('settings.syncMobile.connectionFailed', 'Connection failed');
            void logError(error, { scope: 'sync', step: 'testCloudConnection' });
            setCloudTestState('error');
            setSyncError(message);
            showToast(message, 'error');
        } finally {
            setIsTestingCloud(false);
        }
    }, [cloudAllowInsecureHttp, cloudToken, cloudUrl, resolveText, showToast, validateSyncHttpUrl]);

    const handleSaveCloud = useCallback(async () => {
        const trimmedUrl = cloudUrl.trim();
        const trimmedToken = cloudToken.trim();
        if (trimmedUrl && !validateSyncHttpUrl(trimmedUrl, cloudAllowInsecureHttp)) return;
        if (!validateCloudToken(trimmedToken)) return;
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setCloudUrl(trimmedUrl);
        setCloudToken(trimmedToken);
        setSyncError(null);
        if (!trimmedUrl) {
            showToast(resolveText('settings.sync.readyToVerify', 'Settings ready. Sync now to verify and save them.'), 'info');
            return;
        }

        void logInfo('Self-hosted cloud settings saved; running the verification sync to activate them', { scope: 'sync' });
        await handleSyncRef.current();
    }, [
        advanceSyncConfigurationGeneration,
        cloudAllowInsecureHttp,
        cloudUrl,
        cloudToken,
        resolveText,
        showToast,
        validateCloudToken,
        validateSyncHttpUrl,
    ]);

    const commitProvenSyncConfiguration = useCallback(async (
        config: DesktopSyncConfigOverride,
        activationGeneration: number,
    ): Promise<boolean> => {
        try {
            await SyncService.commitProvenSyncConfiguration(config);
        } catch (error) {
            if (config.backend === 'file') {
                const message = error instanceof Error ? error.message : String(error);
                throw new SyncPathConfigurationError(formatSyncPathError(message));
            }
            throw error;
        }
        setPersistedSyncBackend(config.backend);
        if (syncConfigurationGeneration.current !== activationGeneration) {
            hasPendingSyncConfiguration.current = true;
            return false;
        }
        hasPendingSyncConfiguration.current = false;
        showSaved();
        if (config.backend === 'cloud') {
            setCalendarFeedReloadToken((token) => token + 1);
        }
        return true;
    }, [formatSyncPathError, showSaved]);

    const handleSync = useCallback(async () => {
        const activationGeneration = syncConfigurationGeneration.current;
        let activationCleanupDeferred = false;


        let committedNewSyncConfiguration = false;
        const showFileSyncLockFeedback = (
            outcome: 'busy' | 'cleanup' | 'unavailable',
            activationBusy = false,
        ) => {
            const message = outcome === 'busy'
                ? resolveText(
                    activationBusy ? 'settings.syncFileLockActivationBusy' : 'settings.syncFileLockBusy',
                    activationBusy
                        ? 'Another Mindwtr operation is using File Sync. Wait for it to finish, then try Sync Now again.'
                        : 'Another Mindwtr operation is using File Sync. Wait for it to finish; Mindwtr will retry automatically.',
                )
                : outcome === 'cleanup'
                    ? resolveText(
                        'settings.syncFileLockCleanupDeferred',
                        'Sync completed, but Mindwtr could not release the File Sync lock. Restart Mindwtr before syncing again. No retry is needed.',
                    )
                    : resolveText(
                        'settings.syncFileLockUnavailable',
                        'Mindwtr cannot safely lock this File Sync location. Re-select the folder, or restart Mindwtr.',
                    );
            showToast(message, outcome === 'unavailable' ? 'error' : 'info', 6000);
        };
        addBreadcrumb('sync:manual');
        try {
            setSyncError(null);

            if (syncBackend === 'off') {
                return;
            }
            const configOverride: DesktopSyncConfigOverride = { backend: syncBackend };
            if (syncBackend === 'cloud') {
                const url = cloudUrl.trim();
                const token = cloudToken.trim();
                if (!url || !validateSyncHttpUrl(url, cloudAllowInsecureHttp)) return;
                if (!validateCloudToken(token)) return;
                configOverride.cloud = {
                    url,
                    token,
                    rememberToken: !isTauri && cloudRememberToken,
                    allowInsecureHttp: cloudAllowInsecureHttp,
                };
            }
            if (syncBackend === 'file') {
                const path = syncPath.trim();
                if (!path) return;
                configOverride.syncPath = path;
            }

            if (syncConfigurationGeneration.current !== activationGeneration) {
                return;
            }

            const needsActivationProbe = hasPendingSyncConfiguration.current
                || configOverride.backend !== persistedSyncBackend;
            if (needsActivationProbe) {
                let acceptMissingAttachmentIds: string[] | undefined;
                const runActivationProbe = () => SyncService.performSync({
                    activationProbe: true,
                    configOverride,
                    manual: true,
                    ...(acceptMissingAttachmentIds ? { acceptMissingAttachmentIds } : {}),
                });
                const runActivationProbeWithRetries = async () => {
                    let result = await runActivationProbe();
                    for (let attempt = 1; result.skipped === 'requeued' && attempt < ACTIVATION_PROBE_ATTEMPTS; attempt += 1) {
                        void logInfo('Sync activation probe requeued; retrying', {
                            scope: 'sync',
                            extra: { attempt: String(attempt + 1), backend: configOverride.backend },
                        });
                        result = await runActivationProbe();
                    }
                    return result;
                };
                const encryptionStateBeforeProbe = (await SyncService.getSyncEncryptionStatus().catch(() => null))?.state;
                let probeResult = await runActivationProbeWithRetries();
                const missingAttachments = probeResult.success ? undefined : probeResult.activationMissingAttachments;
                if (missingAttachments?.length) {


                    const confirmed = await requestConfirmation({
                        title: resolveText('settings.syncMissingFilesTitle', 'Some attachment files are missing'),
                        message: formatText(
                            'settings.syncMissingFilesBody',
                            'These attachment files are not on this device and not at the new sync location:\n\n{files}\n\nYou can continue without them. The attachments stay in your tasks and projects and show as missing. The files stay where they were and are not deleted.',
                            {
                                files: formatActivationMissingAttachments(missingAttachments, (count) => formatText(
                                    'settings.syncMissingFilesMore',
                                    'and {count} more',
                                    { count },
                                )),
                            },
                        ),
                        confirmLabel: resolveText('settings.syncMissingFilesContinue', 'Continue without these files'),
                    });
                    if (!confirmed || syncConfigurationGeneration.current !== activationGeneration) {
                        return;
                    }
                    acceptMissingAttachmentIds = missingAttachments.map((attachment) => attachment.id);
                    probeResult = await runActivationProbeWithRetries();
                }
                if (probeResult.skipped === 'requeued') {
                    showToast(resolveText(
                        'settings.syncActivationRequeuedBody',
                        'Mindwtr found new changes while testing this sync setup. Run Sync Now again.',
                    ), 'info');
                    return;
                }
                if (probeResult.success && probeResult.fileSyncLockDeferred === 'busy') {
                    showFileSyncLockFeedback('busy', true);
                    return;
                }
                if (probeResult.fileSyncLockUnavailable) {
                    showFileSyncLockFeedback('unavailable');
                    return;
                }
                if (probeResult.fileAttachmentUploadBlocked === 'too-large') {
                    showToast(resolveText(
                        'settings.syncFileAttachmentTooLarge',
                        'Mindwtr kept the local attachment. File Sync can only sync attachments under 100 MB. Replace it with a smaller file or remove the attachment, then sync again.',
                    ), 'error', 6000);
                    return;
                }
                activationCleanupDeferred = probeResult.success
                    && probeResult.fileSyncLockDeferred === 'cleanup';
                if (
                    !probeResult.success
                    && classifySyncEncryptionFailure(probeResult.error) === 'remote-encrypted-no-key'
                    && (await SyncService.getSyncEncryptionStatus()).state === 'remote-encrypted-no-key'
                ) {


                    if (syncConfigurationGeneration.current !== activationGeneration) {
                        return;
                    }
                    const committedEncryptedConfiguration = await commitProvenSyncConfiguration(
                        configOverride,
                        activationGeneration,
                    );
                    if (committedEncryptedConfiguration) {
                        showToast(resolveText(
                            'settings.syncEncryptionRemoteEncrypted',
                            'This sync location is encrypted. Enter its sync passphrase to continue syncing.',
                        ), 'info', 6000);
                    }
                    return;
                }
                if (
                    !probeResult.success
                    && (encryptionStateBeforeProbe === 'enabled' || encryptionStateBeforeProbe === 'remote-plaintext')
                    && classifySyncEncryptionFailure(probeResult.error) === 'remote-plaintext'
                    && (await SyncService.getSyncEncryptionStatus()).state === 'remote-plaintext'
                ) {
                    if (syncConfigurationGeneration.current !== activationGeneration) {
                        return;
                    }
                    const committedPlaintextConfiguration = await commitProvenSyncConfiguration(
                        configOverride,
                        activationGeneration,
                    );
                    if (committedPlaintextConfiguration) {
                        void logInfo('Sync location is plaintext while this device encrypts; asking how to continue', {
                            scope: 'sync', force: true,
                            extra: { releaseCheck: 'v1.4.0/sync-switch-encryption-choice', outcome: 'asked', backend: configOverride.backend },
                        });
                        showToast(resolveText(
                            'settings.syncEncryptionRemotePlaintextDesc',
                            'The data at this sync location is not encrypted, but this device encrypts its sync data. Mindwtr has not changed anything there. Encrypt this sync location with your passphrase, or turn off encryption on this device to sync in plain form.',
                        ), 'info', 8000);
                    }
                    return;
                }
                if (
                    !probeResult.success
                    || probeResult.remoteWriteDeferred
                    || (probeResult.fileSyncLockDeferred && !activationCleanupDeferred)
                    || probeResult.skipped === 'offline'
                    || probeResult.skipped === 'pendingRemoteWriteBackoff'
                ) {
                    if (probeResult.error && !probeResult.activationMissingAttachments) {
                        void logError(new Error(probeResult.error), { scope: 'sync', step: 'activationProbe' });
                    }
                    const verificationMessage = resolveText(
                        'settings.sync.verificationFailed',
                        'Sync setup could not be verified. Your previous sync settings are still active.',
                    );


                    const probeReason = probeResult.error?.trim().slice(0, 200);
                    const verificationToast = probeReason
                        ? [verificationMessage, probeReason].join('\n')
                        : verificationMessage;
                    showToast(verificationToast, 'error', 6000);
                    return;
                }
                if (syncConfigurationGeneration.current !== activationGeneration) {
                    return;
                }
                const committedCurrentConfiguration = await commitProvenSyncConfiguration(
                    configOverride,
                    activationGeneration,
                );
                if (!committedCurrentConfiguration) return;
                committedNewSyncConfiguration = true;
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
            }

            const result = await SyncService.performSync({
                manual: true,
                ignorePendingRemoteWriteBackoff: needsActivationProbe,
            });
            if (result.skipped === 'requeued') {
                showToast(resolveText(
                    'settings.syncQueuedBody',
                    'Local changes arrived during sync. A retry was queued automatically.',
                ), 'info');
            } else if (result.success && result.fileSyncLockDeferred) {
                showFileSyncLockFeedback(
                    activationCleanupDeferred ? 'cleanup' : result.fileSyncLockDeferred,
                );
            } else if (result.fileSyncLockUnavailable) {
                showFileSyncLockFeedback('unavailable');
            } else if (
                result.success
                && !result.remoteWriteDeferred
                && result.fileAttachmentUploadBlocked === 'too-large'
            ) {
                showToast(resolveText(
                    'settings.syncFileAttachmentTooLarge',
                    'Mindwtr kept the local attachment. File Sync can only sync attachments under 100 MB. Replace it with a smaller file or remove the attachment, then sync again.',
                ), 'info', 6000);
            } else if (
                result.success
                && result.attachmentWriteDeferred
                && !result.remoteWriteDeferred
            ) {
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
                showToast(resolveText(
                    'settings.syncAttachmentWriteDeferred',
                    'Some attachment changes could not finish. Restore any missing local files or remove the affected attachments, then sync again.',
                ), 'info', 6000);
            } else if (
                result.success
                && !result.remoteWriteDeferred
                && result.skipped !== 'offline'
                && result.skipped !== 'pendingRemoteWriteBackoff'
            ) {
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
                const mergeSummary = summarizeMergeStats(result.stats);
                const maxClockSkewMs = mergeSummary.maxClockSkewMs;
                const timestampAdjustments = mergeSummary.timestampAdjustments;
                showToast(resolveText('settings.lastSyncSuccess', 'Sync completed'), 'success');
                if (maxClockSkewMs > CLOCK_SKEW_THRESHOLD_MS) {
                    showToast(
                        formatText(
                            'settings.syncClockSkewWarning',
                            'Large device clock skew detected ({skew}). Check time settings on each device.',
                            { skew: formatClockSkew(maxClockSkewMs) },
                        ),
                        'info',
                        7000
                    );
                } else if (timestampAdjustments > 0) {
                    showToast(
                        formatText(
                            'settings.syncAdjustedTimestamps',
                            'Adjusted {count} future-dated timestamps during sync.',
                            { count: timestampAdjustments },
                        ),
                        'info',
                        7000
                    );
                }
                if (isTauri) {
                    setSnapshots(await SyncService.listDataSnapshots());
                }
            } else if (
                result.success
                && (result.remoteWriteDeferred || result.skipped === 'pendingRemoteWriteBackoff')
            ) {


                showToast(committedNewSyncConfiguration
                    ? resolveText(
                        'settings.sync.incompleteAfterSwitch',
                        'The new sync settings are active, but this sync did not finish. Mindwtr will retry on its own.',
                    )
                    : resolveText(
                        'settings.sync.remoteWriteDeferred',
                        'Your changes are saved on this device. Another device is writing to the sync location right now; Mindwtr will upload them on its own shortly.',
                    ), 'info');
            } else {
                if (result.error) {
                    void logError(new Error(result.error), { scope: 'sync', step: 'performResult' });
                }
                const message = isSyncEncryptionRemoteVersionUnavailableError(result.error)
                    ? resolveText(
                        'settings.syncEncryptionErrorBackendIncompatible',
                        'This sync location does not enforce safe version checks, so Mindwtr cannot safely sync or change encryption. Use File Sync or your self-hosted server.',
                    )
                    : committedNewSyncConfiguration
                      ? resolveText(
                        'settings.sync.incompleteAfterSwitch',
                        'The new sync settings are active, but this sync did not finish. Mindwtr will retry on its own.',
                    )
                      : resolveText(
                        'settings.sync.incomplete',
                        'Sync did not complete. Your previous sync settings are still active.',
                    );
                showSyncErrorToast(message);
            }
        } catch (error) {
            void logError(error, { scope: 'sync', step: 'perform' });
            const fallback = resolveText('settings.lastSyncError', 'Sync failed');
            const message = error instanceof SyncPathConfigurationError
                ? error.message
                : isSyncEncryptionRemoteVersionUnavailableError(error)
                  ? resolveText(
                        'settings.syncEncryptionErrorBackendIncompatible',
                        'This sync location does not enforce safe version checks, so Mindwtr cannot safely sync or change encryption. Use File Sync or your self-hosted server.',
                    )
                  : fallback;
            setSyncError(message);
            showSyncErrorToast(message);
        }
    }, [
        cloudAllowInsecureHttp,
        cloudRememberToken,
        cloudToken,
        cloudUrl,
        commitProvenSyncConfiguration,
        formatText,
        isTauri,
        persistedSyncBackend,
        requestConfirmation,
        resolveText,
        showToast,
        syncBackend,
        syncPath,
        validateCloudToken,
        validateSyncHttpUrl,
    ]);
    handleSyncRef.current = handleSync;

    const handleSyncPathChange = useCallback((value: string) => {
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setSyncPath(value);
    }, [advanceSyncConfigurationGeneration]);
    const handleCloudUrlChange = useCallback((value: string) => {
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setCloudUrl(value);
    }, [advanceSyncConfigurationGeneration]);
    const handleCloudTokenChange = useCallback((value: string) => {
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setCloudToken(value);
    }, [advanceSyncConfigurationGeneration]);
    const handleCloudRememberTokenChange = useCallback((value: boolean) => {
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setCloudRememberToken(value);
    }, [advanceSyncConfigurationGeneration]);
    const handleCloudAllowInsecureHttpChange = useCallback((value: boolean) => {
        advanceSyncConfigurationGeneration();
        hasPendingSyncConfiguration.current = true;
        setCloudAllowInsecureHttp(value);
    }, [advanceSyncConfigurationGeneration]);

    const handleRestoreSnapshot = useCallback(async (snapshotFileName: string) => {
        if (!snapshotFileName) return false;
        addBreadcrumb('transfer:restore');
        setIsRestoringSnapshot(true);
        try {
            const result = await SyncService.restoreDataSnapshot(snapshotFileName);
            if (!result.success) {
                showToast(result.error || resolveText('settings.backupMobile.restoreFailed', 'Restore failed'), 'error');
                return false;
            }
            showToast(resolveText('settings.backupMobile.recoverySnapshotRestored', 'Recovery snapshot restored.'), 'success');
            setSnapshots(await SyncService.listDataSnapshots());
            return true;
        } finally {
            setIsRestoringSnapshot(false);
        }
    }, [resolveText, showToast]);


    const buildUndoAction = useCallback((snapshotName?: string | null) => {
        if (!snapshotName) return undefined;
        return {
            label: resolveText('settings.undoImport', 'Undo'),
            onClick: () => void (async () => {
                const confirmed = await requestConfirmation({
                    title: resolveText('settings.undoImportConfirmTitle', 'Undo this change?'),
                    message: formatText(
                        'settings.undoImportConfirm',
                        'Restore the snapshot taken just before this change ({{snapshotName}})? Anything you changed since is rolled back too.',
                        { snapshotName },
                    ),
                });
                if (!confirmed) return;
                await handleRestoreSnapshot(snapshotName);
            })(),
        };
    }, [formatText, handleRestoreSnapshot, requestConfirmation, resolveText]);

    const handleExportBackup = useCallback(async () => {
        addBreadcrumb('transfer:export');
        setTransferAction('export');
        try {
            await exportDesktopBackup(getInMemoryAppDataSnapshot());
            showToast(resolveText('settings.exportSuccess', 'Data exported successfully!'), 'success');
        } catch (error) {
            showToast(toErrorMessage(error, resolveText('settings.backupMobile.failedToExportBackup', 'Failed to export backup')), 'error');
        } finally {
            setTransferAction(null);
        }
    }, [resolveText, showToast, toErrorMessage]);

    const handleExportCsv = useCallback(async () => {
        addBreadcrumb('transfer:export');
        setTransferAction('export:csv');
        try {
            const completed = await exportDesktopCsv(getInMemoryAppDataSnapshot());
            if (completed) {
                showToast(resolveText('settings.exportCsvSuccess', 'CSV exported successfully!'), 'success');
            }
        } catch (error) {
            showToast(toErrorMessage(error, resolveText('settings.exportCsvFailed', 'Failed to export CSV')), 'error');
        } finally {
            setTransferAction(null);
        }
    }, [resolveText, showToast, toErrorMessage]);

    const handleRestoreBackup = useCallback(async () => {
        addBreadcrumb('transfer:restore');
        setTransferAction('restore');
        try {
            const validation = await inspectDesktopBackup(appVersion);
            if (!validation) return;
            if (!validation.valid || !validation.data) {
                showToast(formatImportError(validation.diagnostics, resolveText('settings.backupMobile.thisFileIsNotAValidMindwtrBackup', 'This file is not a valid Mindwtr backup.')), 'error');
                return;
            }

            const confirmed = await requestConfirmation({
                title: resolveText('settings.backupMobile.restoreBackup', 'Restore backup?'),
                message: buildBackupConfirmation(
                    validation,
                    resolveText('settings.backupMobile.thisWillReplaceAllCurrentLocalDataARecoverySnapshot', 'This will replace all current local data. A recovery snapshot will be saved first.'),
                    formatText,
                    formatImportDiagnosticText,
                ),
            });
            if (!confirmed) return;

            const { snapshotName } = await restoreDesktopBackup(validation.data);
            if (isTauri) {
                setSnapshots(await SyncService.listDataSnapshots());
            }
            showToast(snapshotName
                ? formatText('settings.backupMobile.backupRestoredWithSnapshot', 'Backup restored successfully. Recovery snapshot saved as {{snapshotName}}.', { snapshotName })
                : resolveText('settings.backupMobile.restoreComplete', 'Restore complete'), 'success', 6000, buildUndoAction(snapshotName));
        } catch (error) {
            showToast(formatThrownBackupError(error, resolveText('settings.backupMobile.restoreFailed', 'Restore failed')), 'error');
        } finally {
            setTransferAction(null);
        }
    }, [buildUndoAction, appVersion, formatImportDiagnosticText, formatImportError, formatText, formatThrownBackupError, isTauri, requestConfirmation, resolveText, showToast]);

    const handleMergeBackup = useCallback(async () => {
        addBreadcrumb('transfer:restore');
        setTransferAction('merge');
        try {
            const validation = await inspectDesktopBackup(appVersion);
            if (!validation) return;
            if (!validation.valid || !validation.data) {
                showToast(formatImportError(validation.diagnostics, resolveText('settings.backupMobile.thisFileIsNotAValidMindwtrBackup', 'This file is not a valid Mindwtr backup.')), 'error');
                return;
            }

            const confirmed = await requestConfirmation({
                title: resolveText('settings.mergeBackup', 'Merge Backup'),
                message: buildBackupConfirmation(
                    validation,
                    resolveText(
                        'settings.mergeBackupConfirm',
                        'Newer items from the backup are combined with your current data. Nothing local is removed, and items you deleted here stay deleted. A recovery snapshot is saved first when available.',
                    ),
                    formatText,
                    formatImportDiagnosticText,
                ),
            });
            if (!confirmed) return;

            const { snapshotName, result } = await mergeDesktopBackup(validation.data);
            if (isTauri) {
                setSnapshots(await SyncService.listDataSnapshots());
            }
            const merged = summarizeBackupMerge(result);
            const details = [
                formatText(
                    'settings.mergeBackupSummary',
                    '{{addedCount}} task(s) added, {{updatedCount}} updated.',
                    { addedCount: merged.added, updatedCount: merged.updated },
                ),
                snapshotName ? formatText('settings.backupMobile.recoverySnapshotSaved', 'Recovery snapshot saved as {{snapshotName}}.', { snapshotName }) : null,
            ].filter(Boolean).join('\n');
            showToast(details, 'success', 6000, buildUndoAction(snapshotName));
        } catch (error) {
            showToast(formatThrownBackupError(error, resolveText('settings.mergeBackupFailed', 'Merge failed')), 'error');
        } finally {
            setTransferAction(null);
        }
    }, [buildUndoAction, appVersion, formatImportDiagnosticText, formatImportError, formatText, formatThrownBackupError, isTauri, requestConfirmation, resolveText, showToast]);

    const syncPreferences = settings?.syncPreferences ?? {};
    const handleUpdateSyncPreferences = useCallback(
        (updates: Partial<SyncPreferences>) => {

            updateSettingsFromLatest((latest) => ({ syncPreferences: { ...(latest.syncPreferences ?? {}), ...updates } }))
                .then(showSaved)
                .catch((error) => reportSettingsFailure(
                    'Failed to update sync preferences',
                    error,
                    resolveText('settings.feedback.saveFailed', "Couldn't save this setting. Try again."),
                ));
        },
        [resolveText, showSaved],
    );

    const lastSyncAt = settings?.lastSyncAt;
    const lastSyncStats = settings?.lastSyncStats ?? null;
    const lastSyncDisplay = lastSyncAt
        ? safeFormatDate(lastSyncAt, 'PPpp', lastSyncAt)
        : lastSyncNeverLabel;


    const cloudUrlError = cloudUrl.trim() ? !isValidHttpUrl(cloudUrl.trim()) : false;
    const cloudConnectionAllowed = !cloudUrlError && cloudUrl.trim()
        ? isConnectionAllowed(cloudUrl.trim(), {
            ...SYNC_LOCAL_INSECURE_URL_OPTIONS,
            allowInsecureHttp: cloudAllowInsecureHttp,
        })
        : !cloudUrl.trim();
    const encryption = useSyncEncryptionSettings(
        syncBackend,
        persistedSyncBackend,
        syncStatus.inFlight || isTestingSyncPath || isTestingCloud,
    );
    const isSyncTargetValid =
        syncBackend === 'file'
            ? !!syncPath.trim()
            : syncBackend === 'cloud'
                ? !!cloudUrl.trim() && !cloudUrlError && cloudConnectionAllowed
                : false;


    useEffect(() => {
        if (activateSelectedBackend.current !== syncBackend) return;
        activateSelectedBackend.current = null;
        if (syncBackend === 'off' || !isSyncTargetValid) return;
        void logInfo('Sync backend selected; running the verification sync to activate it', {
            scope: 'sync',
            extra: { backend: syncBackend },
        });
        void handleSync();
    }, [handleSync, isSyncTargetValid, syncBackend]);

    return {
        syncPageProps: {
            isTauri,
            syncBackend,
            onSetSyncBackend: handleSetSyncBackend,
            syncPath,
            onSyncPathChange: handleSyncPathChange,
            onSaveSyncPath: handleSaveSyncPath,
            onBrowseSyncPath: handleChangeSyncLocation,
            isTestingSyncPath,
            onTestSyncPath: handleTestSyncPath,
            cloudUrl,
            cloudUrlError,
            cloudToken,
            cloudRememberToken,
            cloudAllowInsecureHttp,
            onCloudUrlChange: handleCloudUrlChange,
            onCloudTokenChange: handleCloudTokenChange,
            onCloudRememberTokenChange: handleCloudRememberTokenChange,
            onCloudAllowInsecureHttpChange: handleCloudAllowInsecureHttpChange,
            onSaveCloud: handleSaveCloud,
            isTestingCloud,
            cloudTestState,
            onTestCloudConnection: handleTestCloudConnection,
            calendarFeedUrl,
            calendarFeedBusy,
            onCopyCalendarFeedUrl: handleCopyCalendarFeedUrl,
            onGenerateCalendarFeed: () => handleCalendarFeedAction('rotate'),
            onRevokeCalendarFeed: () => handleCalendarFeedAction('revoke'),
            encryption,
            isSyncTargetValid,
            syncPreferences,
            onUpdateSyncPreferences: handleUpdateSyncPreferences,
            onSyncNow: handleSync,
            isSyncing: syncStatus.inFlight,
            syncQueued: syncStatus.queued,
            syncLastResult: syncStatus.lastResult,
            syncLastResultAt: syncStatus.lastResultAt,
            syncError,
            lastSyncDisplay,
            lastSyncStatus: settings?.lastSyncStatus,
            lastSyncStats,
            lastSyncHistory: settings?.lastSyncHistory ?? [],
            conflictCount: summarizeMergeStats(lastSyncStats).conflicts,
            lastSyncError: isSyncFileLockUnavailableError(settings?.lastSyncError)
                ? resolveText(
                    'settings.syncFileLockUnavailable',
                    'Mindwtr cannot safely lock this File Sync location. Re-select the folder, or restart Mindwtr.',
                )
                : settings?.lastSyncError,
            snapshots,
            isLoadingSnapshots,
            isRestoringSnapshot,
            onRestoreSnapshot: handleRestoreSnapshot,
        } satisfies Omit<SettingsSyncPageProps, 't'>,
        dataTransferProps: {
            transferAction,
            onExportBackup: handleExportBackup,
            onExportCsv: handleExportCsv,
            onRestoreBackup: handleRestoreBackup,
            onMergeBackup: handleMergeBackup,
        } satisfies SettingsDataTransferProps,
    };
};
