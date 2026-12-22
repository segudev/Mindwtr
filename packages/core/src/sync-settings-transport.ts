import { CLOCK_SKEW_THRESHOLD_MS as CORE_CLOCK_SKEW_THRESHOLD_MS, type MergeStats } from './sync-types';
import { runSerializedSyncDocumentOperation } from './data-transfer-transaction';
import { cloudGetJson, isValidCloudSyncToken } from './cloud';
import type { SyncConfigurationPort } from './sync-configuration-transaction';
import type { I18nTemplateValues } from './i18n';
import {
    commitProvenMobileSyncConfiguration,
    MobileSyncConfigurationTransactionError,
    type MobileSyncConfigurationTransactionDependencies,
} from './mobile-sync-configuration-transaction';
import type {  MobileSyncConfigOverride } from './mobile-sync-service';
import { NativeAttachmentCleanupUnconfirmedError } from './native-attachment-cleanup';
import {
    getMobileCloudRequestOptions,
    getSyncConflictCount,
    getSyncMaxClockSkewMs,
    getSyncTimestampAdjustments,
    hasSameUserFacingSyncConflictSummary,
} from './mobile-sync-utils';
import { isConnectionAllowed, SYNC_LOCAL_INSECURE_URL_OPTIONS } from './http-utils';
import { addBreadcrumb } from './log-breadcrumbs';
import { SyncEncryptionRemoteVersionUnavailableError, SyncEncryptionTransitionIncompleteError, isSyncEncryptionRemoteVersionUnavailableError, type SyncEncryptionTransitionKind } from './sync-encryption';
import { normalizeCloudUrl,  } from './sync-helpers';
import type { ActivationMissingAttachment, SyncRunResult } from './sync-run-ports';
import { isLikelyOfflineSyncError } from './sync-service-utils';
import { formatSyncClockSkew, isValidSyncHttpUrl, redactSyncText,  type SyncSettingsBackend, type SyncSettingsCloudProvider } from './sync-settings-model';
import {
    CLOUD_ALLOW_INSECURE_HTTP_KEY,
    CLOUD_PROVIDER_KEY,
    CLOUD_TOKEN_KEY,
    CLOUD_URL_KEY,
    SYNC_BACKEND_KEY,
    SYNC_PATH_BOOKMARK_KEY,
    SYNC_PATH_KEY,
} from './sync-storage-keys';
import type { AppSettings } from './types';

export type SyncSettingsSelfHostedFields = {
    allowInsecureHttp: boolean;
    token: string;
    url: string;
};

export type SyncSettingsActionOptions = {
    backend?: 'file' | 'cloud';
    cloud?: SyncSettingsSelfHostedFields;
    cloudProvider?: SyncSettingsCloudProvider;

    syncPath?: string | null;
    syncPathBookmark?: string | null;
};

export type SyncSettingsToastTone = 'warning' | 'error' | 'success' | 'info';
export type SyncSettingsToast = { durationMs?: number; message: string; title: string; tone: SyncSettingsToastTone };

export type SyncSettingsTransportParams = {
    getSyncFailureToastMessage: (error: unknown) => string;
    lastSyncStats: AppSettings['lastSyncStats'] | null | undefined;
    lastSyncStatus: AppSettings['lastSyncStatus'] | undefined;
    tr: (key: string, values?: I18nTemplateValues) => string;
    resetSyncStatusForBackendSwitch: () => void;
    showSettingsErrorToast: (title: string, message: string, durationMs?: number) => void;
    showSettingsWarning: (title: string, message: string, durationMs?: number) => void;
    showToast: (toast: SyncSettingsToast) => void;
    t: (key: string) => string;

    confirmActivationWithoutFiles?: (files: ActivationMissingAttachment[]) => Promise<boolean>;
};

export type SyncSettingsSyncResult = SyncRunResult & {
    offlineCause?: 'network' | 'request';
    activationProof?: 'remote-encrypted-no-key' | 'remote-plaintext';
};

type StorageEntry = readonly [string, string];

export class SyncSettingsWriteError extends Error {

    constructor(message: string) {
        super(message);
        this.name = 'SyncSettingsWriteError';
    }
}

export type SyncSettingsCancel = (() => void) & { done: Promise<void> };

export type SyncSettingsTransportCoreFunctions = {
    addBreadcrumb: (message: string) => void;
    CLOCK_SKEW_THRESHOLD_MS: number;
    cloudGetJson: typeof cloudGetJson;
    isConnectionAllowed: typeof isConnectionAllowed;
    isSyncEncryptionRemoteVersionUnavailableError: (error: unknown) => boolean;
    isValidCloudSyncToken: (token: string) => boolean;
    normalizeCloudUrl: (url: string) => string;
    SyncEncryptionRemoteVersionUnavailableError: new (target: string) => Error;
    SYNC_LOCAL_INSECURE_URL_OPTIONS: typeof SYNC_LOCAL_INSECURE_URL_OPTIONS;
    getSyncConflictCount: (stats?: MergeStats | null) => number;
    getSyncMaxClockSkewMs: (stats?: MergeStats | null) => number;
    getSyncTimestampAdjustments: (stats?: MergeStats | null) => number;
    hasSameUserFacingSyncConflictSummary: (current?: MergeStats | null, previous?: MergeStats | null) => boolean;
    isLikelyOfflineSyncError: (errorOrMessage: unknown) => boolean;
    formatClockSkew: (ms: number) => string;
    formatError: (error: unknown) => string;
};

const CORE_FUNCTIONS: SyncSettingsTransportCoreFunctions = {
    addBreadcrumb,
    CLOCK_SKEW_THRESHOLD_MS: CORE_CLOCK_SKEW_THRESHOLD_MS,
    cloudGetJson,
    isConnectionAllowed,
    isSyncEncryptionRemoteVersionUnavailableError,
    isValidCloudSyncToken,
    normalizeCloudUrl,
    SyncEncryptionRemoteVersionUnavailableError,
    SYNC_LOCAL_INSECURE_URL_OPTIONS,
    getSyncConflictCount,
    getSyncMaxClockSkewMs,
    getSyncTimestampAdjustments,
    hasSameUserFacingSyncConflictSummary,
    isLikelyOfflineSyncError,
    formatClockSkew: formatSyncClockSkew,
    formatError: (error) => (error instanceof Error ? error.message : String(error)),
};

export type SyncSettingsTransportHost = {
    beforeActivation?: SyncConfigurationPort['beforeActivation'];
    params(): SyncSettingsTransportParams;

    storage: {
        multiGet(keys: string[]): Promise<readonly (readonly [string, string | null])[]>;
        setItem(key: string, value: string): Promise<void>;
        multiSet(entries: StorageEntry[]): Promise<void>;
        removeItem(key: string): Promise<void>;
    };

    secrets: {
        get(key: string): Promise<string | null>;
        set(key: string, value: string): Promise<void>;
        delete(key: string): Promise<void>;
    };
    platform: { os(): string };
    logInfo(message: string, context: { scope: string; force?: boolean; extra: Record<string, string> }): unknown;
    logSettingsError(error: unknown): void;
    performSync(syncPathOverride: string | undefined, options: {
        manual?: boolean;
        activationProbe?: boolean;
        acceptMissingAttachmentIds?: readonly string[];
        ignorePendingRemoteWriteBackoff?: boolean;
        configOverride?: MobileSyncConfigOverride;
        background?: boolean;
    }): Promise<SyncSettingsSyncResult>;
    clearSyncConfigCache(): void;
    reconcileBackgroundSync(): Promise<unknown>;

    pickSyncFolder(): Promise<unknown>;
    encryption: {
        getStatus(): Promise<{ state: string; incompleteTransition?: unknown }>;
        getIncompleteTransition(): Promise<SyncEncryptionTransitionKind | null>;
    };
    core?: Partial<SyncSettingsTransportCoreFunctions>;
};

export type SyncSettingsTransportState = {
    cloudAllowInsecureHttp: boolean;
    cloudProvider: SyncSettingsCloudProvider;
    cloudToken: string;
    cloudUrl: string;
    isSyncing: boolean;
    isTestingConnection: boolean;
    syncBackend: SyncSettingsBackend;
    syncPath: string | null;
    syncPathBookmark: string | null;
};

const INITIAL_STATE: SyncSettingsTransportState = {
    cloudAllowInsecureHttp: false,
    cloudProvider: 'selfhosted',
    cloudToken: '',
    cloudUrl: '',
    isSyncing: false,
    isTestingConnection: false,
    syncBackend: 'off',
    syncPath: null,
    syncPathBookmark: null,
};

export function createSyncSettingsTransport(host: SyncSettingsTransportHost) {
    const core: SyncSettingsTransportCoreFunctions = { ...CORE_FUNCTIONS, ...host.core };
    let state = INITIAL_STATE;

    let backendWrites = 0;
    let offWriteStarted = 0;
    const listeners = new Set<() => void>();
    const set = (patch: Partial<SyncSettingsTransportState>) => {
        if ('syncBackend' in patch || 'cloudProvider' in patch) backendWrites += 1;
        state = { ...state, ...patch };
        for (const listener of listeners) listener();
    };

    let provenSyncBackend: SyncSettingsBackend = 'off';
    let provenCloudProvider: SyncSettingsCloudProvider = 'selfhosted';
    let hasPendingSyncConfiguration = false;

    const reconcileBackgroundSyncRegistration = () => {
        void host.reconcileBackgroundSync().catch((error) => {
            if (!(error instanceof NativeAttachmentCleanupUnconfirmedError)) logError(error);
        });
    };

    const isManualInsecureOverride = (url: string, allowInsecureHttp: boolean): boolean => {
        if (!allowInsecureHttp) return false;
        try {
            if (new URL(url).protocol !== 'http:') return false;
        } catch {
            return false;
        }
        return !core.isConnectionAllowed(url, core.SYNC_LOCAL_INSECURE_URL_OPTIONS);
    };

    const urlPassword = (url: string): string | null => {
        try {
            return decodeURIComponent(new URL(url).password) || null;
        } catch {
            return null;
        }
    };

    const known = new Set<string>();
    const remember = (...secrets: (string | null | undefined)[]) => {
        for (const secret of secrets) if (secret) known.add(secret);
    };
    const rememberUrl = (url: string | null | undefined) => remember(url ? urlPassword(url) : null);

    const redact = (text: string) => redactSyncText(text, [
        state.cloudToken,
        urlPassword(state.cloudUrl),
        ...known,
    ]);

    const redactError = (error: unknown): Error => {
        const redacted = new Error(redact(error instanceof Error ? error.message : String(error)));
        redacted.name = error instanceof Error ? redact(error.name) : 'Error';
        return redacted;
    };
    const logError = (error: unknown) => host.logSettingsError(redactError(error));
    const logInfo = (message: string, context: { scope: string; force?: boolean; extra: Record<string, string> }) => host.logInfo(redact(message), {
        scope: context.scope,
        ...(context.force ? { force: true } : {}),
        extra: Object.fromEntries(Object.entries(context.extra).map(([key, entry]) => [key, redact(entry)])),
    });

    const formatText = (p: SyncSettingsTransportParams, key: string, replacements: Record<string, string | number>) => {
        let text = p.t(key);
        Object.entries(replacements).forEach(([name, value]) => {
            text = text.split(`{${name}}`).join(String(value));
        });
        return text;
    };

    const validateSyncHttpUrl = (
        p: SyncSettingsTransportParams,
        url: string,
        allowInsecureHttp: boolean,
        warnInsecure = true,
    ): boolean => {
        if (!url || !isValidSyncHttpUrl(url)) {
            p.showSettingsWarning(
                p.tr('settings.syncMobile.invalidUrl'),
                p.tr('settings.syncMobile.pleaseEnterAValidSelfHostedUrlHttpHttps')
            );
            return false;
        }
        if (!core.isConnectionAllowed(url, {
            ...core.SYNC_LOCAL_INSECURE_URL_OPTIONS,
            allowInsecureHttp,
        })) {
            p.showSettingsWarning(
                p.tr('settings.syncMobile.httpsRequired'),
                p.tr('settings.syncMobile.publicHttpSyncUrlsAreBlockedUseHttpsOrEnable'),
                6500
            );
            return false;
        }
        if (warnInsecure && isManualInsecureOverride(url, allowInsecureHttp)) {
            p.showSettingsWarning(
                p.tr('settings.syncMobile.insecureHttpEnabled'),
                p.tr('settings.syncMobile.onlyUseThisOnTrustedNetworksSyncDataWillBe'),
                6500
            );
        }
        return true;
    };

    const validateCloudToken = (p: SyncSettingsTransportParams, token: string): boolean => {
        if (!token || core.isValidCloudSyncToken(token)) return true;
        p.showSettingsWarning(
            p.tr('settings.syncMobile.error'),
            p.tr('settings.cloudTokenInvalid')
        );
        return false;
    };

    const load = (): SyncSettingsCancel => {
        let cancelled = false;
        const done = Promise.all([
            host.storage.multiGet([
                SYNC_PATH_KEY,
                SYNC_PATH_BOOKMARK_KEY,
                SYNC_BACKEND_KEY,
                CLOUD_URL_KEY,
                CLOUD_ALLOW_INSECURE_HTTP_KEY,
                CLOUD_PROVIDER_KEY,
            ]),
            host.secrets.get(CLOUD_TOKEN_KEY),
        ]).then(([entries, storedCloudToken]) => {
            if (cancelled) return;

            const entryMap = new Map(entries);
            const path = entryMap.get(SYNC_PATH_KEY);
            const pathBookmark = entryMap.get(SYNC_PATH_BOOKMARK_KEY);
            const storedBackend = entryMap.get(SYNC_BACKEND_KEY);
            const storedCloudUrl = entryMap.get(CLOUD_URL_KEY);
            const storedCloudAllowInsecureHttp = entryMap.get(CLOUD_ALLOW_INSECURE_HTTP_KEY);

            const resolvedBackend = ((storedBackend === 'cloud')
                || storedBackend === 'off'
                || storedBackend === 'file')
                ? storedBackend
                : 'off';

            provenSyncBackend = resolvedBackend;

            const resolvedCloudProvider: SyncSettingsCloudProvider = 'selfhosted';
            provenCloudProvider = resolvedCloudProvider;

            set({
                syncPath: path || null,
                syncPathBookmark: pathBookmark || null,
                cloudUrl: storedCloudUrl || '',
                cloudToken: storedCloudToken || '',
                cloudAllowInsecureHttp: storedCloudAllowInsecureHttp === 'true',
                syncBackend: resolvedBackend,
                cloudProvider: resolvedCloudProvider,
            });

            reconcileBackgroundSyncRegistration();
        }).catch(logError);

        return Object.assign(() => {
            cancelled = true;
        }, { done });
    };

    const isSyncTargetComplete = (backend: SyncSettingsBackend): boolean => {
        if (backend === 'off') return false;

        if (backend === 'file') return Boolean(state.syncPath);
        
        return state.cloudUrl.trim().length > 0 && state.cloudToken.trim().length > 0;
    };

    const currentSyncTargetOptions = (): Omit<SyncSettingsActionOptions, 'backend'> => ({
        cloud: { allowInsecureHttp: state.cloudAllowInsecureHttp, token: state.cloudToken, url: state.cloudUrl },
    });

    const handleSelectSyncBackend = (backend: 'off' | 'file' | 'cloud'): Promise<void> | undefined => {
        const p = host.params();
        const { cloudProvider } = state;
        const nextBackend = backend;
        core.addBreadcrumb(`settings:syncBackend:${nextBackend}`);
        if (nextBackend === 'off') {
            const sequence = ++backendWrites;
            const superseded = () => new Error('A newer sync backend selection replaced this Off request');
            const write = runSerializedSyncDocumentOperation(async () => {
                if (sequence !== backendWrites) throw superseded();
                let incomplete: SyncEncryptionTransitionKind | null;
                try {
                    const status = await host.encryption.getStatus();
                    incomplete = await host.encryption.getIncompleteTransition();
                    if (Boolean(status.incompleteTransition) !== Boolean(incomplete)) {
                        throw new Error('Sync encryption transition state is inconsistent');
                    }
                } catch (error) {
                    if (error instanceof NativeAttachmentCleanupUnconfirmedError) throw error;
                    logError(error);
                    p.showSettingsErrorToast(p.tr('settings.syncMobile.error'), p.tr('settings.syncEncryptionErrorTransitionIncomplete'));
                    throw new SyncSettingsWriteError(redact(error instanceof Error ? error.message : String(error)));
                }
                if (sequence !== backendWrites) throw superseded();
                if (incomplete) {
                    p.showSettingsWarning(p.tr('common.notice'), p.tr('settings.syncEncryptionErrorTransitionIncomplete'));
                    try {
                        await Promise.resolve(logInfo('Sync Off refused during incomplete encryption transition', {
                            scope: 'sync-settings', force: true, extra: {
                                releaseCheck: 'v1.3.5/sync-encryption-off-guard', operation: 'select-off', outcome: 'refused',
                            },
                        }));
                    } catch {

                    }
                    throw new SyncEncryptionTransitionIncompleteError(incomplete);
                }
                offWriteStarted += 1;
                try {
                    await host.storage.setItem(SYNC_BACKEND_KEY, nextBackend);
                } catch (error) {
                    if (error instanceof NativeAttachmentCleanupUnconfirmedError) throw error;
                    logError(error);
                    throw new SyncSettingsWriteError(redact(error instanceof Error ? error.message : String(error)));
                } finally {
                    offWriteStarted -= 1;
                }
                const stillSelected = sequence === backendWrites;
                provenSyncBackend = 'off';
                hasPendingSyncConfiguration = !stillSelected && state.syncBackend !== 'off';
                if (stillSelected) {
                    p.resetSyncStatusForBackendSwitch();
                    set({ syncBackend: 'off' });
                }
                host.clearSyncConfigCache();
                reconcileBackgroundSyncRegistration();
                if (!stillSelected) throw superseded();
            });

            write.catch(() => undefined);
            return write;
        }
        set({ syncBackend: nextBackend });
        if (nextBackend !== provenSyncBackend || offWriteStarted > 0) {
            hasPendingSyncConfiguration = true;
            if (isSyncTargetComplete(nextBackend)) {
                return handleSync({
                    ...currentSyncTargetOptions(),
                    backend: nextBackend,
                    cloudProvider,
                });
            }
        }
        return undefined;
    };

    const handleSelectCloudProvider = (provider: SyncSettingsCloudProvider): Promise<void> | undefined => {

        const nextBackend: SyncSettingsBackend = 'cloud';
        const isNewSelection = (
            provider !== provenCloudProvider
            || nextBackend !== provenSyncBackend
            || offWriteStarted > 0
        );
        if (isNewSelection) {
            hasPendingSyncConfiguration = true;
        }
        set({ cloudProvider: provider, syncBackend: nextBackend });
        if (isNewSelection && isSyncTargetComplete(nextBackend)) {
            return handleSync({
                ...currentSyncTargetOptions(),
                backend: nextBackend,
                cloudProvider: provider,
            });
        }
        return undefined;
    };

    const handleSetSyncPath = async () => {
        const p = host.params();
        try {
            const result = await host.pickSyncFolder();
            if (!result) return;
            const fileUri = (result as { __fileUri: string }).__fileUri;
            const fileBookmark = (result as { __fileBookmark?: string }).__fileBookmark?.trim() ?? null;
            if (!fileUri) return;

            hasPendingSyncConfiguration = true;
            core.addBreadcrumb('settings:syncBackend:file');
            set({ syncPath: fileUri, syncPathBookmark: fileBookmark, syncBackend: 'file' });

            await handleSync({
                backend: 'file',
                syncPath: fileUri,
                syncPathBookmark: fileBookmark,
            });
        } catch (error) {
            const message = String(error);
            if (/Selected JSON file is not a Mindwtr backup/i.test(message)) {
                p.showSettingsWarning(
                    p.tr('settings.syncMobile.invalidSyncFile'),
                    p.tr('settings.syncMobile.pleaseChooseAMindwtrBackupJsonFileInTheTarget'),
                    5200
                );
                return;
            }
            if (/temporary Inbox location|re-select a folder in Settings -> (?:Data & Sync|Sync)/i.test(message)) {
                p.showSettingsWarning(
                    p.tr('settings.syncMobile.unsupportedCloudProviderOnIos'),
                    p.tr('settings.syncMobile.theSelectedFileCameFromATemporaryIosFilesCopy'),
                    5600
                );
                return;
            }
            if (/read-only|read only|not writable|isn't writable|permission denied|EACCES/i.test(message)) {
                p.showSettingsWarning(
                    p.tr('settings.syncMobile.syncFolderIsReadOnly'),
                    host.platform.os() === 'ios'
                        ? p.tr('settings.syncMobile.theSelectedFolderIsReadOnlyChooseAWritableLocation')
                        : p.tr('settings.syncMobile.theSelectedFolderIsReadOnlyPleaseChooseAWritable'),
                    5600
                );
                return;
            }
            p.showSettingsErrorToast(p.tr('settings.syncMobile.error'), p.tr('settings.syncMobile.failedToSetSyncPath'));
        }
    };

    const handleSaveSelfHostedSettings = async (nextSettings: SyncSettingsSelfHostedFields) => {
        const p = host.params();
        const trimmedUrl = nextSettings.url.trim();
        if (!validateSyncHttpUrl(p, trimmedUrl, nextSettings.allowInsecureHttp)) {
            return;
        }
        if (!validateCloudToken(p, nextSettings.token.trim())) {
            return;
        }
        set({
            cloudUrl: trimmedUrl,
            cloudToken: nextSettings.token,
            cloudAllowInsecureHttp: nextSettings.allowInsecureHttp,
            cloudProvider: 'selfhosted',
            syncBackend: 'cloud',
        });
        hasPendingSyncConfiguration = true;

        if (!nextSettings.token.trim()) {
            p.showToast({
                title: p.tr('common.notice'),
                message: p.tr('settings.sync.readyToVerify'),
                tone: 'info',
            });
            return;
        }
        await runSync(p, {
            backend: 'cloud',
            cloudProvider: 'selfhosted',
            cloud: {
                allowInsecureHttp: nextSettings.allowInsecureHttp,
                token: nextSettings.token,
                url: trimmedUrl,
            },
        }, { insecureWarned: true });
    };

    const commitProvenSyncConfiguration = async (p: SyncSettingsTransportParams, config: MobileSyncConfigOverride) => {
        try {
            const dependencies: MobileSyncConfigurationTransactionDependencies = {
                ...(host.beforeActivation ? { beforeActivation: host.beforeActivation } : {}),
                clearConfigCache: () => host.clearSyncConfigCache(),
                deleteSecret: (key) => host.secrets.delete(key),
                getIncompleteSyncEncryptionTransition: () => host.encryption.getIncompleteTransition(),
                getSecret: (key) => host.secrets.get(key),
                multiGet: (keys) => host.storage.multiGet(keys),
                multiSet: (entries) => host.storage.multiSet(entries),
                removeItem: (key) => host.storage.removeItem(key),
                setItem: (key, value) => host.storage.setItem(key, value),
                setSecret: (key, value) => host.secrets.set(key, value),
            };
            backendWrites += 1;
            await commitProvenMobileSyncConfiguration(config, dependencies);
        } catch (error) {
            if (
                error instanceof MobileSyncConfigurationTransactionError
                && error.syncRemainsDisabled
            ) {
                provenSyncBackend = 'off';
                set({ syncBackend: 'off' });
                p.resetSyncStatusForBackendSwitch();
                reconcileBackgroundSyncRegistration();
            }
            throw error;
        }

        provenSyncBackend = config.backend;
        if (config.backend === 'cloud') {
            provenCloudProvider = config.cloudProvider ?? 'selfhosted';
        }
        
        hasPendingSyncConfiguration = false;
        reconcileBackgroundSyncRegistration();
    };

    const handleSync = (options?: SyncSettingsActionOptions): Promise<void> => runSync(host.params(), options);

    const handleContinueWithoutFiles = (acceptMissingAttachmentIds: readonly string[]): Promise<void> => (
        runSync(host.params(), undefined, { insecureWarned: true, acceptMissingAttachmentIds })
    );

    const discardSupersededActivationProof = (sequence: number): boolean => {
        if (sequence === backendWrites) return false;
        try {
            void Promise.resolve(logInfo('Sync activation proof superseded by a later backend selection', {
                scope: 'sync-settings', extra: {
                    releaseCheck: 'v1.3.5/sync-setup-stale-proof', outcome: 'superseded',
                },
            })).catch(() => undefined);
        } catch {                                                                  }
        return true;
    };

    const runSync = async (
        p: SyncSettingsTransportParams,
        options?: SyncSettingsActionOptions,
        flags: { insecureWarned?: boolean; acceptMissingAttachmentIds?: readonly string[] } = {},
    ) => {
        const { t, tr, showToast, showSettingsWarning, showSettingsErrorToast } = p;
        remember(options?.cloud?.token);
        rememberUrl(options?.cloud?.url);
        const {
            syncBackend, cloudAllowInsecureHttp, cloudToken, cloudUrl, cloudProvider, syncPath, syncPathBookmark,
               
        } = state;
        core.addBreadcrumb('sync:manual');
        set({ isSyncing: true });
        let cleanupUnconfirmed = false;
        let activationCleanupDeferred = false;
        const showFileSyncLockFeedback = (
            outcome: 'busy' | 'cleanup' | 'unavailable',
            activationBusy = false,
        ) => {
            showToast({
                title: outcome === 'unavailable' ? tr('settings.syncMobile.error') : tr('common.notice'),
                message: tr(outcome === 'busy'
                    ? activationBusy
                        ? 'settings.syncFileLockActivationBusy'
                        : 'settings.syncFileLockBusy'
                    : outcome === 'cleanup'
                        ? 'settings.syncFileLockCleanupDeferred'
                        : 'settings.syncFileLockUnavailable'),
                tone: outcome === 'unavailable' ? 'error' : 'warning',
                durationMs: 6000,
            });
        };
        try {
            const previousLastSyncStatus = p.lastSyncStatus;
            const previousLastSyncStats = p.lastSyncStats ?? null;
            const effectiveBackend = options?.backend ?? syncBackend;
            const configOverride: MobileSyncConfigOverride = { backend: effectiveBackend };
            const effectiveCloud = options?.cloud ?? {
                allowInsecureHttp: cloudAllowInsecureHttp,
                token: cloudToken,
                url: cloudUrl,
            };
            const effectiveCloudProvider = options?.cloudProvider ?? cloudProvider;
            const effectiveSyncPath = options?.syncPath ?? syncPath;
            const effectiveSyncPathBookmark = options?.syncPathBookmark ?? syncPathBookmark;

            if (effectiveBackend === 'off') return;
            if (effectiveBackend === 'cloud') {
                const trimmedCloudUrl = effectiveCloud.url.trim();
if (!trimmedCloudUrl) {
                        showSettingsWarning(tr('common.notice'), tr('settings.syncMobile.pleaseSetASelfHostedUrlFirst'));
                        return;
                    }
if (!validateSyncHttpUrl(p, trimmedCloudUrl, effectiveCloud.allowInsecureHttp, !flags.insecureWarned)) {
                        return;
                    }
if (!validateCloudToken(p, effectiveCloud.token.trim())) {
                        return;
                    }
configOverride.cloudProvider = 'selfhosted';
configOverride.cloud = {
                        allowInsecureHttp: effectiveCloud.allowInsecureHttp,
                        token: effectiveCloud.token,
                        url: trimmedCloudUrl,
                    };
set({
                        cloudUrl: trimmedCloudUrl,
                        cloudToken: effectiveCloud.token,
                        cloudAllowInsecureHttp: effectiveCloud.allowInsecureHttp,
                        cloudProvider: 'selfhosted',
                        syncBackend: 'cloud',
                    });
            } else {
                if (!effectiveSyncPath) {
                    showSettingsWarning(tr('common.notice'), tr('settings.syncMobile.pleaseSetASyncFolderFirst'));
                    return;
                }
                configOverride.syncPath = effectiveSyncPath;
                configOverride.syncPathBookmark = effectiveSyncPathBookmark;
                set({ syncPath: effectiveSyncPath, syncPathBookmark: effectiveSyncPathBookmark, syncBackend: 'file' });
            }

            const formChanged = configOverride.cloud
                    ? configOverride.cloud.url !== cloudUrl
                        || configOverride.cloud.token !== cloudToken
                        || configOverride.cloud.allowInsecureHttp !== cloudAllowInsecureHttp
                    : configOverride.syncPath !== undefined && (
                        configOverride.syncPath !== syncPath
                        || (configOverride.syncPathBookmark ?? null) !== syncPathBookmark
                    );
            if (formChanged) {
                hasPendingSyncConfiguration = true;
            }
            const needsActivationProbe = hasPendingSyncConfiguration
                || effectiveBackend !== provenSyncBackend
                || (
                    effectiveBackend === 'cloud'
                    && effectiveCloudProvider !== provenCloudProvider
                );
            if (needsActivationProbe) {
                const activationSequence = backendWrites;
                void logInfo('Sync backend selected; running the verification sync to activate it', {
                    scope: 'sync',
                    extra: {
                        releaseCheck: 'v1.2.7/sync-settings-activation-mobile',
                        backend: effectiveBackend,
                        cloudProvider: effectiveCloudProvider,
                    },
                });
                
                const probeSyncPath = effectiveBackend === 'file' ? effectiveSyncPath || undefined : undefined;
                let probeResult = await host.performSync(
                    probeSyncPath,
                    {
                        activationProbe: true, manual: true, configOverride,
                        ...(flags.acceptMissingAttachmentIds ? { acceptMissingAttachmentIds: flags.acceptMissingAttachmentIds } : {}),
                    }
                );
                if (discardSupersededActivationProof(activationSequence)) return;
                const missingAttachments = probeResult.success ? undefined : probeResult.activationMissingAttachments;
                if (missingAttachments?.length && p.confirmActivationWithoutFiles) {

                    if (!await p.confirmActivationWithoutFiles(missingAttachments)) return;
                    if (discardSupersededActivationProof(activationSequence)) return;
                    probeResult = await host.performSync(probeSyncPath, {
                        activationProbe: true,
                        manual: true,
                        configOverride,
                        acceptMissingAttachmentIds: missingAttachments.map((attachment) => attachment.id),
                    });
                    if (discardSupersededActivationProof(activationSequence)) return;
                }
                if (probeResult.skipped === 'offline' || core.isLikelyOfflineSyncError(probeResult.error)) {
                    const serverUnreachable = probeResult.skipped === 'offline' && probeResult.offlineCause === 'request';
                    showToast({
                        title: serverUnreachable ? t('common.notice') : t('common.offline'),
                        message: serverUnreachable ? t('settings.syncServerUnreachable') : t('settings.syncSkippedOffline'),
                        tone: 'warning',
                    });
                    return;
                }
                if (probeResult.skipped === 'requeued') {
                    showSettingsWarning(
                        tr('common.notice'),
                        tr('settings.syncActivationRequeuedBody'),
                        4200,
                    );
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
                if (probeResult.fileGenerationCorrupt) {
                    showSettingsErrorToast(
                        tr('settings.syncMobile.error'),
                        tr('settings.syncFileGenerationCorrupt'),
                    );
                    return;
                }
                if (probeResult.fileAttachmentUploadBlocked === 'too-large') {
                    showSettingsErrorToast(
                        tr('settings.syncMobile.error'),
                        tr('settings.syncFileAttachmentTooLarge'),
                    );
                    return;
                }
                const probeFileCleanupDeferred = probeResult.success
                    && probeResult.fileSyncLockDeferred === 'cleanup';
                activationCleanupDeferred = probeFileCleanupDeferred;
                if (
                    !probeResult.success
                    || probeResult.remoteWriteDeferred
                    || (probeResult.fileSyncLockDeferred && !probeFileCleanupDeferred)
                    || probeResult.skipped === 'pendingRemoteWriteBackoff'
                ) {

                    if (
                        !probeResult.success
                        && probeResult.activationProof === 'remote-encrypted-no-key'
                    ) {
                        await commitProvenSyncConfiguration(p, configOverride);
                        showSettingsWarning(
                            tr('common.notice'),
                            tr('settings.syncEncryptionRemoteEncrypted'),
                            6000,
                        );
                        return;
                    }
                    if (!probeResult.success && probeResult.activationProof === 'remote-plaintext') {
                        await commitProvenSyncConfiguration(p, configOverride);
                        void logInfo('Sync location is plaintext while this device encrypts; asking how to continue', {
                            scope: 'sync', force: true,
                            extra: { releaseCheck: 'v1.4.0/sync-switch-encryption-choice', outcome: 'asked', backend: effectiveBackend },
                        });
                        showSettingsWarning(
                            tr('common.notice'),
                            tr('settings.syncEncryptionRemotePlaintextDesc'),
                            8000,
                        );
                        return;
                    }
                    throw new Error(probeResult.error || 'Sync setup could not be verified');
                }
                await commitProvenSyncConfiguration(p, configOverride);

                if (discardSupersededActivationProof(activationSequence + 1)) return;
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
            }

            const result = await host.performSync(undefined, {
                manual: true,
                ignorePendingRemoteWriteBackoff: needsActivationProbe,
            });
            if (result.skipped === 'offline' || core.isLikelyOfflineSyncError(result.error)) {

                const serverUnreachable = result.skipped === 'offline' && result.offlineCause === 'request';
                showToast({
                    title: serverUnreachable ? t('common.notice') : t('common.offline'),
                    message: serverUnreachable ? t('settings.syncServerUnreachable') : t('settings.syncSkippedOffline'),
                    tone: 'warning',
                });
                return;
            }
            if (result.skipped === 'requeued') {
                showToast({
                    title: t('settings.syncQueued'),
                    message: t('settings.syncQueuedBody'),
                    tone: 'info',
                    durationMs: 4200,
                });
                return;
            }
            if (result.success && result.fileSyncLockDeferred) {
                showFileSyncLockFeedback(
                    activationCleanupDeferred ? 'cleanup' : result.fileSyncLockDeferred,
                );
                return;
            }
            if (result.fileSyncLockUnavailable) {
                showFileSyncLockFeedback('unavailable');
                return;
            }
            if (result.fileGenerationCorrupt) {
                showSettingsErrorToast(
                    tr('settings.syncMobile.error'),
                    tr('settings.syncFileGenerationCorrupt'),
                );
                return;
            }
            if (
                result.success
                && !result.remoteWriteDeferred
                && result.fileAttachmentUploadBlocked === 'too-large'
            ) {
                showSettingsWarning(
                    tr('common.notice'),
                    tr('settings.syncFileAttachmentTooLarge'),
                    6000,
                );
                return;
            }
            if (
                result.success
                && result.attachmentWriteDeferred
                && !result.remoteWriteDeferred
            ) {
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
                showSettingsWarning(
                    tr('common.notice'),
                    tr('settings.syncAttachmentWriteDeferred'),
                    6000,
                );
                return;
            }
            if (
                result.success
                && !result.remoteWriteDeferred
                && result.skipped !== 'pendingRemoteWriteBackoff'
            ) {
                if (activationCleanupDeferred) {
                    showFileSyncLockFeedback('cleanup');
                    return;
                }
                const conflictCount = core.getSyncConflictCount(result.stats);
                const maxResultClockSkewMs = core.getSyncMaxClockSkewMs(result.stats);
                const resultTimestampAdjustments = core.getSyncTimestampAdjustments(result.stats);
                const shouldSuppressDuplicateConflictNotice = (
                    (previousLastSyncStatus === 'success' || previousLastSyncStatus === 'conflict')
                    && core.hasSameUserFacingSyncConflictSummary(result.stats, previousLastSyncStats)
                );
                const warningDetails = [
                    maxResultClockSkewMs > core.CLOCK_SKEW_THRESHOLD_MS
                        ? formatText(p, 'settings.syncClockSkewWarning', {
                            skew: core.formatClockSkew(maxResultClockSkewMs),
                        })
                        : null,
                    resultTimestampAdjustments > 0
                        ? formatText(p, 'settings.syncAdjustedTimestamps', {
                            count: resultTimestampAdjustments,
                        })
                        : null,
                ].filter(Boolean);
                showToast({
                    title: t('common.success'),
                    message: [
                        conflictCount > 0 && !shouldSuppressDuplicateConflictNotice
                            ? formatText(p, 'settings.syncCompletedWithConflicts', { count: conflictCount })
                            : t('settings.syncCompleted'),
                        ...warningDetails,
                    ].join('\n\n'),
                    tone: conflictCount > 0 || warningDetails.length > 0 ? 'warning' : 'success',
                    durationMs: warningDetails.length > 0 || conflictCount > 0 ? 5200 : 3600,
                });
            } else if (
                result.success
                && (result.remoteWriteDeferred || result.skipped === 'pendingRemoteWriteBackoff')
            ) {
                showToast({
                    title: tr('common.notice'),
                    message: tr('settings.sync.remoteWriteDeferred'),
                    tone: 'info',
                });
            } else {
                throw new Error(result.error || 'Unknown error');
            }
        } catch (error) {
            if (error instanceof NativeAttachmentCleanupUnconfirmedError) {
                cleanupUnconfirmed = true;
                throw error;
            }
            const message = String(error);
            if (/temporary Inbox location|re-select a folder in Settings -> (?:Data & Sync|Sync)|Cannot access the selected sync file/i.test(message)) {
                showSettingsWarning(
                    tr('settings.syncMobile.unsupportedCloudProviderOnIos'),
                    tr('settings.syncMobile.theSelectedFileCameFromATemporaryIosFilesCopy2'),
                    5600
                );
                return;
            }
            
            showSettingsErrorToast(
                tr('settings.syncMobile.error'),
                core.isSyncEncryptionRemoteVersionUnavailableError(error)
                    ? tr('settings.syncEncryptionErrorBackendIncompatible')
                    : redact(p.getSyncFailureToastMessage(error)),
            );
        } finally {
            if (!cleanupUnconfirmed) set({ isSyncing: false });
        }
    };

    const handleTestConnection = async (options?: Omit<SyncSettingsActionOptions, 'backend'>) => {
        const p = host.params();
        set({ isTestingConnection: true });
        const effectiveCloud = options?.cloud ?? {
            allowInsecureHttp: state.cloudAllowInsecureHttp,
            token: state.cloudToken,
            url: state.cloudUrl,
        };
        remember(effectiveCloud.token);
        rememberUrl(effectiveCloud.url);
        try {

            const trimmedCloudUrl = effectiveCloud.url.trim();
            if (!validateSyncHttpUrl(p, trimmedCloudUrl, effectiveCloud.allowInsecureHttp)) {
                return;
            }
            await core.cloudGetJson<unknown>(core.normalizeCloudUrl(trimmedCloudUrl), {
                ...getMobileCloudRequestOptions(effectiveCloud.allowInsecureHttp),
                token: effectiveCloud.token,
                timeoutMs: 10_000,
            });
            p.showToast({
                title: p.tr('settings.syncMobile.connectionOk'),
                message: p.tr('settings.syncMobile.selfHostedEndpointIsReachable'),
                tone: 'success',
            });
        } catch (error) {

            p.showSettingsErrorToast(
                p.tr('settings.syncMobile.connectionFailed'),
                redact(core.formatError(error)),
                5200
            );
        } finally {
            set({ isTestingConnection: false });
        }
    };

    return {
        getState: (): SyncSettingsTransportState => state,
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        load,
        handleSaveSelfHostedSettings,
        handleSelectCloudProvider,
        handleSelectSyncBackend,
        handleSetSyncPath,
        handleSync,
        handleContinueWithoutFiles,
        handleTestConnection,

        redactText: (text: string): string => redact(text),
        redactError,

        getProven: () => ({ backend: provenSyncBackend, cloudProvider: provenCloudProvider, pending: hasPendingSyncConfiguration }),
    };
}

export type SyncSettingsTransport = ReturnType<typeof createSyncSettingsTransport>;
