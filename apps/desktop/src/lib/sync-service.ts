import { isFileContentChange } from './file-change-event';

import {
    AppData,
    AppSettings,
    Attachment,
    useTaskStore,
    MergeStats,
    type SyncEncryptionStatus,
    type SyncEncryptionTransitionProgress,
    type SyncEncryptionUpgradeOptions,
    SYNC_ENCRYPTION_LOG_EVENTS,
    buildSyncEncryptionActivationExtra,
    buildSyncEncryptionErrorExtra,
    buildSyncEncryptionStateExtra,
    formatSyncEncryptionDiagnostics,
    syncEncryptionLogMessage,
    syncEncryptionScopeLabel,
    type SyncEncryptionStateDecision,
    SyncEncryptionTransitionIncompleteError,
    buildCloudCalendarFeedUrl,
    cloudGetJson,
    cloudHeadJson,
    cloudPutJson,
    cloudRequestJson,
    getCloudCalendarFeedEndpoint,
    flushPendingSave,
    performSyncCycle,
    normalizeAppData,
    normalizeCloudUrl,
    runDataTransferTransaction,
    prepareRestoredBackupDataForSync,
    validateBackupJson,
    runSerializedSyncDocumentOperation,
    runSerializedSyncDocumentWriteOperation,
    createSyncDocumentWriteAdmission,
    createSyncBackendIO,
    runSharedSyncCycle,
    SyncRemoteWriteConflict,
    sanitizeAppDataForRemote,
    computeSyncPayloadFingerprint,
    buildSyncPayloadDiffTraceExtra,
    buildSyncPayloadTraceExtra,
    isSyncPayloadTraceEnabled,
    SYNC_TRACE_EVENT_MESSAGES,
    computeCoveredSettingsFingerprint,
    areSyncPayloadsEqual,
    collectAttachmentsById,
    findDeletedAttachmentsForFileCleanup,
    findOrphanedAttachments,
    injectExternalCalendars as injectExternalCalendarsForSync,
    persistExternalCalendars as persistExternalCalendarsForSync,
    summarizeMergeStats,
    UNREACHABLE_ATTACHMENTS_KEY,
    appendSyncHistory,
    createSyncOrchestrator,
    createSerializedAsyncQueue,
    formatSyncErrorMessage,
    normalizeSyncFileLockError,
    getInMemoryAppDataSnapshot,
    createAbortableFetch,
    ensureFreshLocalSyncSnapshot,
    translate,
    resolveI18nText,
    LEGACY_SYNC_FILE_NAME,
    SYNC_ENCRYPTION_KEYED_STATES,
    SYNC_FILE_NAME,
    type CloudCalendarFeed,
    type CloudJsonWriteResult,
    type CloudProvider,
    type FileSyncReadResult,
    type SyncBackendContext,
    type SyncBackendIO,
    type SyncRunCycleSetup,
    type SyncRunResult,
    type SyncTransport,
    runSyncStoreSave,
} from '@mindwtr/core';
import { isTauriRuntime } from './runtime';
import { getTauriHttpFetch } from './tauri-http';
import { invokeNative } from './tauri-invoke';
import { reportError } from './report-error';
import { showSyncErrorToast } from './sync-error-toast';
import { logInfo, logSyncError, logWarn, sanitizeLogMessage } from './app-log';
import { useUiStore } from '../store/ui-store';
import { markLocalSqliteWrite, markLocalWrite } from './local-data-watcher';
import { ExternalCalendarService } from './external-calendar-service';
import { webStorage } from './storage-adapter-web';
import { buildChangedEntityBaseline } from './storage-save-baseline';
import {
    cleanupAttachmentTempFiles,
    cleanupOrphanedAttachments,
    type AttachmentCleanupDeps,
} from './sync-attachment-cleanup';
import {
    clearAttachmentSyncState,
    isAttachmentDownloadBackedOff,
    type AttachmentBackendDeps,
    type CloudConfig,
    syncCloudAttachments,
    syncFileAttachments,
} from './sync-attachment-backends';
import {
    getCloudBaseUrl,
} from './sync-attachments';
import {
    classifySyncEncryptionFailure,
    createDesktopSyncEncryptionService,
    getSyncEncryptionPosture,
    getSyncEncryptionStatus as readSyncEncryptionStatus,
    isSyncEncryptionFailure,
    logSyncEncryptionEvent,
} from './sync-encryption-service';
import {
    getFileSyncDir,
    hashString,
    isSyncFilePath,
    normalizeSyncBackend,
    toStableJson,
    yieldToRenderer,
} from './sync-service-utils';
import type { SyncBackend } from './sync-service-utils';
import {
    CLOUD_ALLOW_INSECURE_HTTP_KEY,
    CLOUD_REMEMBER_TOKEN_KEY,
    CLOUD_TOKEN_KEY,
    CLOUD_URL_KEY,
    SYNC_BACKEND_KEY,
    clearSyncPath,
    readCloudConfig,
    readSyncBackend,
    readSyncPath,
    testSyncPath,
    writeCloudConfig,
    writeSyncBackend,
    writeSyncPath,
} from './sync-service-config';
import {
    commitProvenSyncConfiguration as commitProvenSyncConfigurationTransaction,
    SyncConfigurationDisabledError,
    type SyncConfigurationCandidate as DesktopSyncConfigOverride,
    type PersistedSyncConfiguration as PersistedDesktopSyncConfiguration,
    type SyncConfigurationSecretRequirements,
    buildSyncLocationScope,
    runSyncEncryptionTransitionWithDiagnostics,
    type SyncEncryptionService,
} from '@mindwtr/core';
import {
    buildFastSyncScope,
    clearLocalSyncStatus,
    clearFastSyncState,
    readLocalSyncStatus,
    readFastSyncState,
    writeLocalSyncStatus,
    writeFastSyncState,
} from './sync-service-fast-sync';
import {
    clearAttachmentPresenceStamp,
    hasCompletedAttachmentPresenceReconciliation,
    isAttachmentPresenceReconciliationDue,
} from './attachment-presence-scope';
import { isExternalFileReference, loadManagedAttachmentsDirPrefix } from './attachment-reference';

export type ExternalSyncChangeResolution = 'keep-local' | 'use-external' | 'merge';
export type { CloudProvider };

export type ExternalSyncChange = {
    at: string;
    incomingHash: string;
    syncPath: string;
    hasLocalChanges: boolean;
    localChangeAt: number;
    lastSyncAt?: string;
};

const ATTACHMENT_WARNING_TOAST_THRESHOLD = 2;
const ATTACHMENT_WARNING_TOAST_COOLDOWN_MS = 10 * 60 * 1000;
type SyncServiceDependencies = {
    isTauriRuntime: () => boolean;
    invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
    getTauriFetch: () => Promise<typeof fetch | undefined>;
    getStoreState: typeof useTaskStore.getState;
    applySyncedDataToStore: (data: AppData) => void;
    flushPendingSave: typeof flushPendingSave;
    performSyncCycle: typeof performSyncCycle;
    getInMemoryAppDataSnapshot: typeof getInMemoryAppDataSnapshot;
    markLocalWrite: typeof markLocalWrite;
    markLocalSqliteWrite: typeof markLocalSqliteWrite;
    reportError: typeof reportError;
    logInfo: typeof logInfo;
    logWarn: typeof logWarn;
    logSyncError: typeof logSyncError;
    sanitizeLogMessage: typeof sanitizeLogMessage;
    getExternalCalendars: typeof ExternalCalendarService.getCalendars;
    setExternalCalendars: typeof ExternalCalendarService.setCalendars;
};

const defaultGetTauriFetch = async (): Promise<typeof fetch | undefined> => {
    if (!syncServiceDependencies.isTauriRuntime()) return undefined;
    try {
        return await getTauriHttpFetch();
    } catch (error) {
        logSyncWarning('Failed to load tauri http fetch', error);
        return undefined;
    }
};

const applySyncedDataToStore = (data: AppData): void => {
    const normalized = normalizeAppData(data);
    const allTasks = Array.isArray(normalized.tasks) ? normalized.tasks : [];
    const allProjects = Array.isArray(normalized.projects) ? normalized.projects : [];
    const allSections = Array.isArray(normalized.sections) ? normalized.sections : [];
    const allAreas = Array.isArray(normalized.areas) ? normalized.areas : [];
    const allPeople = Array.isArray(normalized.people) ? normalized.people : [];

    useTaskStore.setState((state) => ({
        _allTasks: allTasks,
        _allProjects: allProjects,
        _allSections: allSections,
        _allAreas: allAreas,
        _allPeople: allPeople,
        settings: normalized.settings ?? state.settings,
    }));
};

const defaultSyncServiceDependencies: SyncServiceDependencies = {
    isTauriRuntime,
    invoke: invokeNative,
    getTauriFetch: defaultGetTauriFetch,
    getStoreState: useTaskStore.getState,
    applySyncedDataToStore,
    flushPendingSave,
    performSyncCycle,
    getInMemoryAppDataSnapshot,
    markLocalWrite,
    markLocalSqliteWrite,
    reportError,
    logInfo,
    logWarn,
    logSyncError,
    sanitizeLogMessage,
    getExternalCalendars: () => ExternalCalendarService.getCalendars(),
    setExternalCalendars: (calendars) => ExternalCalendarService.setCalendars(calendars),
};

let syncServiceDependencies: SyncServiceDependencies = {
    ...defaultSyncServiceDependencies,
};

const isTauriRuntimeEnv = () => syncServiceDependencies.isTauriRuntime();
const getStoreState = () => syncServiceDependencies.getStoreState();
const syncRestoreQueue = createSerializedAsyncQueue();
let pendingSyncServiceOperations = 0;
const syncServiceActivityListeners = new Set<() => void>();
const notifySyncServiceActivity = () => {
    syncServiceActivityListeners.forEach((listener) => listener());
};
const subscribeSyncServiceActivity = (listener: () => void): (() => void) => {
    syncServiceActivityListeners.add(listener);
    return () => syncServiceActivityListeners.delete(listener);
};
const runSyncRestoreExclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    pendingSyncServiceOperations += 1;
    notifySyncServiceActivity();
    return syncRestoreQueue.run(operation).finally(() => {
        pendingSyncServiceOperations = Math.max(0, pendingSyncServiceOperations - 1);
        notifySyncServiceActivity();
    });
};
const runSyncDocumentExclusive = <T>(operation: () => Promise<T>): Promise<T> => (
    runSyncRestoreExclusive(() => runSerializedSyncDocumentOperation(operation))
);
const runSyncDocumentWriteExclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    let admission: ReturnType<typeof createSyncDocumentWriteAdmission>;
    try {
        admission = createSyncDocumentWriteAdmission();
    } catch (error) {
        return Promise.reject(error);
    }
    return runSyncRestoreExclusive(() => runSerializedSyncDocumentWriteOperation(operation, admission));
};

const resolveSyncText = (key: string, fallback: string): string => resolveI18nText(
    translate,
    key,
    { fallback },
);

const resolveSyncFailureMessage = (rawError: string | undefined): string => {
    switch (classifySyncEncryptionFailure(rawError)) {
        case 'local-state-unavailable':
            return resolveSyncText(
                'settings.syncEncryptionStateUnavailable',
                'Sync is paused because this device could not read its local encryption state. Restart Mindwtr and try again. If the problem continues, keep sync paused and contact support before changing this sync setup.',
            );
        case 'transition-incomplete':
            return resolveSyncText(
                'settings.syncEncryptionErrorTransitionIncomplete',
                'This encryption change may be incomplete. Sync remains paused. Retry the same encryption action before changing or disconnecting this sync location.',
            );
        case 'remote-plaintext':
            return resolveSyncText(
                'settings.syncEncryptionRemotePlaintext',
                'Sync stopped: this sync location is no longer encrypted. Turn sync encryption off on this device, or turn it back on at the sync location.',
            );
        case 'remote-encrypted-no-key':
            return resolveSyncText(
                'settings.syncEncryptionRemoteEncrypted',
                'This sync location is encrypted. Enter its sync passphrase to continue syncing.',
            );
        case 'needs-passphrase':
            return resolveSyncText(
                'settings.syncEncryptionPassphraseNeeded',
                'Sync stopped: the sync passphrase for this location did not work. Enter it again to continue.',
            );
        default:
            return rawError || resolveSyncText('settings.queuedSyncFailed', 'Queued sync failed.');
    }
};

const logSyncWarning = (message: string, error?: unknown, safeExtra?: Record<string, string>) => {
    const sanitizedError = error
        ? syncServiceDependencies.sanitizeLogMessage(error instanceof Error ? error.message : String(error))
        : undefined;
    const extra = safeExtra || sanitizedError
        ? { ...safeExtra, ...(sanitizedError ? { error: sanitizedError } : {}) }
        : undefined;
    void syncServiceDependencies.logWarn(message, { scope: 'sync', extra });
};

const logSyncInfo = (message: string, extra?: Record<string, string>) => {
    void syncServiceDependencies.logInfo(message, { scope: 'sync', extra });
};

const logSyncEncryptionState = (
    input: Parameters<typeof buildSyncEncryptionStateExtra>[0],
    options?: { force?: boolean },
): void => {
    void syncServiceDependencies.logInfo(
        syncEncryptionLogMessage(SYNC_ENCRYPTION_LOG_EVENTS.state),
        { scope: 'sync', extra: buildSyncEncryptionStateExtra(input), force: options?.force },
    );
};

const logSyncEncryptionError = (error: unknown, backend: string, step: string): void => {
    if (!isSyncEncryptionFailure(error)) return;
    const message = error instanceof Error ? error.message : String(error ?? '');
    void syncServiceDependencies.logWarn(
        syncEncryptionLogMessage(SYNC_ENCRYPTION_LOG_EVENTS.error),
        {
            scope: 'sync',
            extra: buildSyncEncryptionErrorExtra({
                errorName: error instanceof Error ? error.name : 'unknown',
                errorMessage: message,
                backend,
                step,
                classification: classifySyncEncryptionFailure(error) ?? 'unknown',
            }),
            force: true,
        },
    );
};

const shouldDeferAttachmentPrepareUntilRead = (input: {
    backend: SyncBackend;
    encryptionState: SyncEncryptionStatus['state'] | 'unknown';
    discoveredScopeLabel: string | null | undefined;
    activeScopeLabel: string;
    hasCompletedCycleAgainstLocation: boolean;
}): boolean => {
    if (input.backend !== 'file') return false;
    if (input.encryptionState === 'off' || input.encryptionState === 'unknown') {
        return !input.hasCompletedCycleAgainstLocation;
    }
    if (SYNC_ENCRYPTION_KEYED_STATES.includes(input.encryptionState)) return false;
    return input.discoveredScopeLabel !== input.activeScopeLabel;
};

const hasCompletedCycleAgainstLocation = (input: {
    backend: SyncBackend;
    locationScope: string;
    fastSyncScope: string | null;
}): boolean => (
    hasCompletedAttachmentPresenceReconciliation(input.locationScope)
    || (
        input.backend !== 'file' && input.fastSyncScope
            ? readFastSyncState(input.fastSyncScope) !== null
            : false
    )
);

const logSyncPayloadTrace = (
    message: string,
    data: AppData | null | undefined,
    extra?: Record<string, string>,
): void => {
    if (!isSyncPayloadTraceEnabled(getStoreState().settings)) return;
    logSyncInfo(message, buildSyncPayloadTraceExtra(data, extra));
};

const externalCalendarProvider = {
    load: () => syncServiceDependencies.getExternalCalendars(),
    save: (calendars: AppSettings['externalCalendars'] | undefined) =>
        syncServiceDependencies.setExternalCalendars(calendars ?? []),
    onWarn: (message: string, error?: unknown) => logSyncWarning(message, error),
};

const injectExternalCalendars = async (data: AppData): Promise<AppData> =>
    injectExternalCalendarsForSync(data, externalCalendarProvider);

const persistExternalCalendars = async (data: AppData): Promise<void> =>
    persistExternalCalendarsForSync(data, externalCalendarProvider);

const mergeLocalSyncStatus = (data: AppData): AppData => {
    const localStatus = readLocalSyncStatus();
    if (!localStatus) return data;
    return normalizeAppData({
        ...data,
        settings: {
            ...(data.settings ?? {}),
            ...localStatus,
        },
    });
};

let lastObservedPersistedDataForSync: AppData | null = null;

const readLocalDataForSync = async (): Promise<AppData> => {
    if (isTauriRuntimeEnv()) {
        try {
            const persisted = await invokeSyncNative<AppData>('get_data');
            lastObservedPersistedDataForSync = persisted;
            return mergeLocalSyncStatus(normalizeAppData(persisted));
        } catch (error) {
            logSyncWarning('Failed to read persisted local data for sync; using in-memory snapshot', error);
        }
    } else {
        const persisted = await webStorage.getData();
        lastObservedPersistedDataForSync = null;
        return normalizeAppData(persisted);
    }

    lastObservedPersistedDataForSync = null;
    const state = getStoreState();
    return normalizeAppData({
        tasks: [...state._allTasks],
        projects: [...state._allProjects],
        sections: [...state._allSections],
        areas: [...state._allAreas],
        people: [...state._allPeople],
        settings: state.settings ?? {},
    });
};

async function invokeSyncNative<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    return syncServiceDependencies.invoke<T>(command, args);
}

const acquireFileSyncLease = async (path?: string): Promise<string> => {
    try {
        return await invokeSyncNative('acquire_file_sync_lease', path ? { path } : undefined);
    } catch (error) {
        throw normalizeSyncFileLockError(error);
    }
};

const releaseFileSyncLease = async (token: string): Promise<void> => {
    try {
        await invokeSyncNative('release_file_sync_lease', { token });
    } catch (error) {
        throw normalizeSyncFileLockError(error);
    }
};

type LocalDataSaveOptions =
    | { baseline?: AppData; mode?: undefined; expectedData?: undefined }
    | { baseline?: undefined; mode: 'exact'; expectedData: AppData };

async function persistLocalDataForSync(
    data: AppData,
    options: LocalDataSaveOptions = {},
): Promise<AppData> {
    syncServiceDependencies.markLocalWrite(data);
    syncServiceDependencies.markLocalSqliteWrite();
    const baseline = options.baseline ?? lastObservedPersistedDataForSync;
    const baselineEntities = options.mode
        ? undefined
        : baseline
            ? buildChangedEntityBaseline(baseline, data)
            : undefined;
    const args: Record<string, unknown> = { data };
    if (baselineEntities) args.baselineEntities = baselineEntities;
    if (options.mode) args.mode = options.mode;
    if (options.expectedData) args.expectedData = options.expectedData;
    const canonical = await invokeSyncNative<AppData>('save_data', args);

    lastObservedPersistedDataForSync = data;
    syncServiceDependencies.markLocalSqliteWrite();
    return canonical;
}

async function persistSyncSettings(updates: Partial<AppSettings>): Promise<void> {
    if (isTauriRuntimeEnv()) {
        writeLocalSyncStatus(updates, logSyncWarning);
        useTaskStore.setState((state) => ({
            settings: {
                ...(state.settings ?? {}),
                ...updates,
            },
        }));
        return;
    }
    await getStoreState().updateSettings(updates);
}

const getTauriFetch = (): Promise<typeof fetch | undefined> => syncServiceDependencies.getTauriFetch();

let desktopEncryptionFileLease: string | null = null;
let desktopEncryptionService: SyncEncryptionService | null = null;

const attachmentBackendDeps: AttachmentBackendDeps = {
    getTauriFetch,
    isTauriRuntimeEnv,
    logSyncInfo,
    logSyncWarning,
};

const getAttachmentCleanupDeps = (): AttachmentCleanupDeps => ({
    getCloudConfig: () => SyncService.getCloudConfig(),
    getTauriFetch,
    isTauriRuntimeEnv,
    logSyncInfo,
    logSyncWarning,
});

const hasAttachmentSyncWork = async (data: AppData, presenceScope: string | null): Promise<boolean> => {
    if ((data.settings.attachments?.pendingRemoteDeletes?.length ?? 0) > 0) return true;

    const settled: Attachment[] = [];
    for (const attachment of collectAttachmentsById(data).values()) {
        if (attachment.kind !== 'file') continue;
        if (attachment.deletedAt) continue;
        const uri = attachment.uri || '';
        const hasLocalUri = Boolean(uri) && !/^https?:\/\//i.test(uri);
        if (!attachment.cloudKey) {

            if (hasLocalUri && attachment.localStatus !== 'missing') return true;
            continue;
        }
        if (!hasLocalUri || attachment.localStatus !== 'available') {

            if (isAttachmentDownloadBackedOff(attachment.id)) continue;
            return true;
        }
        if (attachment.pendingContentUpload === true) return true;
        if (
            !Number.isFinite(attachment.contentMtimeMs ?? NaN)
            || !Number.isFinite(attachment.contentSize ?? NaN)
        ) return true;
        settled.push(attachment);
    }

    if (settled.length === 0) return false;
    const managedDirPrefix = await loadManagedAttachmentsDirPrefix();

    if (!managedDirPrefix) return true;
    if (settled.some((attachment) => isExternalFileReference(attachment, managedDirPrefix))) return true;

    const presenceDue = isAttachmentPresenceReconciliationDue(presenceScope);
    void logInfo('Attachment presence re-verification checked', {
        scope: 'sync',
        extra: {
            releaseCheck: 'v1.2.7/daily-attachment-presence',
            presenceDue: String(presenceDue),
            hasScope: String(Boolean(presenceScope)),
        },
    });
    return presenceDue;
};

const getSyncConfigDeps = () => ({
    isTauriRuntimeEnv,
    maybeMigrateLegacyLocalStorageToConfig: () => SyncService.maybeMigrateLegacyLocalStorageToConfig(),
    reportError: syncServiceDependencies.reportError,
    startFileWatcher: () => SyncService.startFileWatcher(),
    invokeNative: invokeSyncNative,
});

const writeSyncBackendDirect = (backend: SyncBackend): Promise<void> => (
    writeSyncBackend(backend, getSyncConfigDeps())
);
export type { DesktopSyncConfigOverride };

type SyncRunOptions = {
    backendOverride?: SyncBackend;

    configOverride?: DesktopSyncConfigOverride;

    manual?: boolean;

    activationProbe?: boolean;

    acceptMissingAttachmentIds?: readonly string[];

    fileSyncLockBusyRetryAttempt?: number;

    ignorePendingRemoteWriteBackoff?: boolean;
};

type DesktopSyncCycleContext = {
    backend: SyncBackend;
    usesConfigOverride: boolean;
    networkWentOffline: boolean;
    removeNetworkListener: (() => void) | null;
    requestAbortController: AbortController;
    cloudProvider: CloudProvider;
    cloudConfig: CloudConfig | null;
    syncPath: string;
    fileBaseDir: string;
    fileSyncLeaseToken: string | null;

    syncEncryptionOff: boolean;

    deferAttachmentPrepareUntilRead: boolean;
};

export async function getDesktopSyncEncryptionDiagnosticsLines(): Promise<string[]> {
    const posture = await getSyncEncryptionPosture().catch(() => null);
    const backend = await SyncService.getSyncBackend().catch(() => 'off' as SyncBackend);
    const activeScope = await readPersistedSyncLocationScope(backend);

    logSyncEncryptionState({
        backend,
        trigger: 'manual',
        state: posture?.state ?? 'off',
        hasMaterial: posture?.hasKey ?? null,
        salt: posture?.saltPrefix,
        kdf: posture?.kdfParams,
        incompleteTransition: posture?.incompleteTransition,
        discoveredScopeLabel: posture?.discoveredScopeLabel,
        activeScope,
        decision: posture?.incompleteTransition ? 'blocked-transition' : 'proceed',
    }, { force: true });
    return formatSyncEncryptionDiagnostics({
        state: posture?.state ?? 'off',
        hasMaterial: posture?.hasKey ?? null,
        salt: posture?.saltPrefix,
        kdf: posture?.kdfParams,
        incompleteTransition: posture?.incompleteTransition,
        activeScope,
    });
}

const readPersistedSyncLocationScope = async (backend: SyncBackend): Promise<string> => buildSyncLocationScope({
    backend,
    syncPath: backend === 'file' ? await SyncService.getSyncPath().catch(() => '') : '',
    cloudProvider: 'selfhosted',
    cloudUrl: backend === 'cloud' ? (await SyncService.getCloudConfig().catch(() => null))?.url : undefined,
});

const desktopSyncLocationScope = (context: DesktopSyncCycleContext): string => buildSyncLocationScope({
    backend: context.backend,
    syncPath: context.syncPath,
    cloudProvider: context.cloudProvider,
    cloudUrl: context.cloudConfig?.url,
});

const createDesktopSyncCycleContext = (): DesktopSyncCycleContext => ({
    backend: 'off',
    usesConfigOverride: false,
    networkWentOffline: false,
    removeNetworkListener: null,
    requestAbortController: new AbortController(),
    cloudProvider: 'selfhosted',
    cloudConfig: null,
    syncPath: '',
    fileBaseDir: '',
    fileSyncLeaseToken: null,
    syncEncryptionOff: false,
    deferAttachmentPrepareUntilRead: false,
});

const createFetchWithAbortForContext = async (context: DesktopSyncCycleContext): Promise<typeof fetch> => {
    const baseFetch = (await getTauriFetch()) ?? fetch;
    return createAbortableFetch(baseFetch, { baseSignal: context.requestAbortController.signal });
};

const ACTIVATION_PROBE_IDLE_WAIT_MS = 90_000;
const SYNC_BACKEND_HINT_KEY = 'mindwtr-last-known-sync-backend';
const SYNC_BACKEND_VALUES: readonly SyncBackend[] = ['off', 'file', 'cloud'];
const readSyncBackendHint = (): SyncBackend | null => {
    
    try {
        const value = window.localStorage.getItem(SYNC_BACKEND_HINT_KEY);
        return (SYNC_BACKEND_VALUES as readonly string[]).includes(value ?? '') ? value as SyncBackend : null;
    } catch {
        return null;
    }
};
const writeSyncBackendHint = (backend: SyncBackend): void => {
    
    try {
        window.localStorage.setItem(SYNC_BACKEND_HINT_KEY, backend);
    } catch {

    }
};

export class SyncService {
    private static didMigrate = false;
    private static legacyMigrationPromise: Promise<void> | null = null;
    private static queuedSyncOptions: SyncRunOptions | null = null;

    private static syncStatus: {
        inFlight: boolean;
        queued: boolean;
        step: string | null;
        lastResult: 'success' | 'error' | null;
        lastResultAt: string | null;

        backend: SyncBackend | null;
    } = {
        inFlight: false,
        queued: false,
        step: null,
        lastResult: null,
        lastResultAt: null,
        backend: readSyncBackendHint(),
    };
    private static readonly syncOrchestrator = createSyncOrchestrator<SyncRunOptions, SyncRunResult>({
        runCycle: async (options) => SyncService.runSyncCycle(options),
        onQueueStateChange: (queued) => {
            SyncService.updateSyncStatus({ queued });
        },
        onDrained: () => {
            SyncService.queuedSyncOptions = null;
        },
        onQueuedRunComplete: (queuedResult) => {
            if (!queuedResult.success) {
                logSyncWarning('Queued sync failed', queuedResult.error);
                try {
                    const message = resolveSyncFailureMessage(queuedResult.error);
                    showSyncErrorToast(message, 6000);
                } catch {

                }
            }
        },
        onQueuedRunError: (error) => {
            logSyncWarning('Queued sync crashed', error);
        },
    });
    private static syncListeners = new Set<(status: typeof SyncService.syncStatus) => void>();
    private static fileWatcherStop: (() => void) | null = null;
    private static fileWatcherPath: string | null = null;
    private static fileWatcherBackend: SyncBackend | null = null;
    private static lastWrittenHash: string | null = null;
    private static lastObservedHash: string | null = null;
    private static lastSuccessfulSyncLocalChangeAt = 0;
    private static ignoreFileEventsUntil = 0;
    private static fileWriteIgnoreActive = false;
    private static externalSyncTimer: ReturnType<typeof setTimeout> | null = null;
    private static pendingExternalSyncChange: ExternalSyncChange | null = null;
    private static externalSyncChangeListeners = new Set<(change: ExternalSyncChange | null) => void>();
    private static consecutiveAttachmentWarningRuns = 0;
    private static lastAttachmentWarningToastAt = 0;

    private static getMonotonicNow(): number {
        if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
            return performance.now();
        }
        return Date.now();
    }

    private static requestQueuedSyncRun(nextOptions?: SyncRunOptions, preferLatest = true) {
        if (nextOptions && (preferLatest || !SyncService.queuedSyncOptions)) {
            SyncService.queuedSyncOptions = nextOptions;
        }
        const queuedOptions = SyncService.queuedSyncOptions ?? nextOptions;
        logSyncInfo('Sync trace follow-up requested', {
            hasQueuedOptions: String(Boolean(queuedOptions)),
            preferLatest: String(preferLatest),
        });
        if (queuedOptions) {
            SyncService.syncOrchestrator.requestFollowUp(queuedOptions);
            return;
        }
        SyncService.syncOrchestrator.requestFollowUp();
    }

    private static requestQueuedSyncRunAfter(delayMs: number, nextOptions?: SyncRunOptions) {
        if (nextOptions) SyncService.queuedSyncOptions = nextOptions;
        const queuedOptions = SyncService.queuedSyncOptions ?? nextOptions;
        logSyncInfo('Sync trace deferred follow-up requested', {
            delayMs: String(Math.max(0, Math.ceil(delayMs))),
            hasQueuedOptions: String(Boolean(queuedOptions)),
        });
        SyncService.syncOrchestrator.requestFollowUpAfter(delayMs, queuedOptions);
    }

    private static areSyncRunOptionsEquivalent(left?: SyncRunOptions | null, right?: SyncRunOptions | null): boolean {
        return (left?.backendOverride ?? undefined) === (right?.backendOverride ?? undefined)
            && (left?.configOverride ?? undefined) === (right?.configOverride ?? undefined)
            && (left?.activationProbe ?? false) === (right?.activationProbe ?? false)
            && (left?.acceptMissingAttachmentIds ?? undefined) === (right?.acceptMissingAttachmentIds ?? undefined)
            && (left?.fileSyncLockBusyRetryAttempt ?? 0) === (right?.fileSyncLockBusyRetryAttempt ?? 0)
            && (left?.ignorePendingRemoteWriteBackoff ?? false)
                === (right?.ignorePendingRemoteWriteBackoff ?? false);
    }

    private static isCoveredLocalSnapshot(expectedData: AppData): boolean {
        const currentChangeAt = getStoreState().lastDataChangeAt;
        const currentData = normalizeAppData(syncServiceDependencies.getInMemoryAppDataSnapshot());
        const syncedData = normalizeAppData(expectedData);
        const currentFingerprint = computeSyncPayloadFingerprint(currentData);
        const syncedFingerprint = computeSyncPayloadFingerprint(syncedData);
        const rawPayloadsEqual = areSyncPayloadsEqual(currentData, syncedData);
        if (currentFingerprint !== syncedFingerprint) {
            logSyncInfo('Sync trace covered local snapshot differs', {
                currentChangeAt: String(currentChangeAt),
                currentFingerprint,
                syncedFingerprint,
                rawPayloadsEqual: String(rawPayloadsEqual),
                ...buildSyncPayloadDiffTraceExtra(currentData, syncedData),
            });
            return false;
        }

        const currentSettingsFingerprint = computeCoveredSettingsFingerprint(currentData.settings);
        const syncedSettingsFingerprint = computeCoveredSettingsFingerprint(syncedData.settings);
        if (currentSettingsFingerprint !== syncedSettingsFingerprint) {
            logSyncInfo('Sync trace covered local snapshot differs in device-local settings', {
                currentChangeAt: String(currentChangeAt),
                currentSettingsFingerprint,
                syncedSettingsFingerprint,
            });
            return false;
        }

        logSyncInfo('Sync trace covered local snapshot accepted', {
            currentChangeAt: String(currentChangeAt),
            currentFingerprint,
            rawPayloadsEqual: String(rawPayloadsEqual),
        });
        return true;
    }

    private static clearCoveredQueuedSyncRun(localSnapshotChangeAt: number, options: SyncRunOptions): void {
        if (!SyncService.syncOrchestrator.getState().queued) return;
        if (!SyncService.areSyncRunOptionsEquivalent(SyncService.queuedSyncOptions, options)) return;
        if (getStoreState().lastDataChangeAt > localSnapshotChangeAt) return;

        SyncService.queuedSyncOptions = null;
        SyncService.syncOrchestrator.clearFollowUp();
    }

    static getSyncStatus() {
        return SyncService.syncStatus;
    }

    static async refreshSyncBackendStatus(): Promise<void> {
        try {
            const backend = await SyncService.getSyncBackend();
            SyncService.updateSyncStatus({ backend });
        } catch (error) {
            logSyncWarning('Failed to read sync backend for status', error);
        }
    }

    static async noteSyncBackendPersisted(backend: SyncBackend): Promise<void> {
        if (SyncService.lastConfigurationSnapshot) {
            SyncService.lastConfigurationSnapshot = { ...SyncService.lastConfigurationSnapshot, backend };
        }

        SyncService.updateSyncStatus({ backend });
        if (backend !== 'off') return;

        try {
            await persistSyncSettings({
                lastSyncStatus: 'idle',
                lastSyncError: undefined,
                lastSyncStats: undefined,
            });
        } catch (error) {
            logSyncWarning('Failed to clear sync status after disabling sync', error);
        }
    }

    static subscribeSyncStatus(listener: (status: typeof SyncService.syncStatus) => void): () => void {
        SyncService.syncListeners.add(listener);
        listener(SyncService.syncStatus);
        return () => SyncService.syncListeners.delete(listener);
    }

    static getPendingExternalSyncChange(): ExternalSyncChange | null {
        return SyncService.pendingExternalSyncChange;
    }

    static subscribeExternalSyncChange(listener: (change: ExternalSyncChange | null) => void): () => void {
        SyncService.externalSyncChangeListeners.add(listener);
        listener(SyncService.pendingExternalSyncChange);
        return () => SyncService.externalSyncChangeListeners.delete(listener);
    }

    private static notifyExternalSyncChange() {
        SyncService.externalSyncChangeListeners.forEach((listener) => listener(SyncService.pendingExternalSyncChange));
    }

    private static setPendingExternalSyncChange(change: ExternalSyncChange | null) {
        SyncService.pendingExternalSyncChange = change;
        SyncService.notifyExternalSyncChange();
    }

    static async resetForTests(): Promise<void> {

        SyncService.syncOrchestrator.reset();
        await runSyncDocumentExclusive(async () => undefined);
        await SyncService.legacyMigrationPromise?.catch(() => undefined);
        await SyncService.stopFileWatcher();
        SyncService.didMigrate = false;
        SyncService.legacyMigrationPromise = null;
        SyncService.syncOrchestrator.reset();
        SyncService.queuedSyncOptions = null;
        SyncService.syncStatus = {
            inFlight: false,
            queued: false,
            step: null,
            lastResult: null,
            lastResultAt: null,
            backend: null,
        };
        SyncService.syncListeners.clear();
        SyncService.fileWatcherStop = null;
        SyncService.fileWatcherPath = null;
        SyncService.fileWatcherBackend = null;
        SyncService.lastWrittenHash = null;
        SyncService.lastObservedHash = null;
        SyncService.lastSuccessfulSyncLocalChangeAt = 0;
        SyncService.ignoreFileEventsUntil = 0;
        SyncService.fileWriteIgnoreActive = false;
        SyncService.externalSyncTimer = null;
        SyncService.pendingExternalSyncChange = null;
        SyncService.externalSyncChangeListeners.clear();
        SyncService.consecutiveAttachmentWarningRuns = 0;
        SyncService.lastAttachmentWarningToastAt = 0;
        clearFastSyncState();
        clearLocalSyncStatus();
        clearAttachmentSyncState();
    }

    private static finalizeAttachmentWarningState(context: { hadAttachmentWarning: boolean }, result: Pick<SyncRunResult, 'success'>) {
        if (context.hadAttachmentWarning) {
            SyncService.consecutiveAttachmentWarningRuns += 1;
            if (SyncService.consecutiveAttachmentWarningRuns < ATTACHMENT_WARNING_TOAST_THRESHOLD) {
                return;
            }
            const now = Date.now();
            if (now - SyncService.lastAttachmentWarningToastAt < ATTACHMENT_WARNING_TOAST_COOLDOWN_MS) {
                return;
            }
            SyncService.lastAttachmentWarningToastAt = now;
            try {
                useUiStore.getState().showToast(
                    resolveSyncText(
                        'settings.attachmentSyncRetryWarning',
                        'Attachment sync is still failing. Files will retry in the background.',
                    ),
                    'error',
                    6000,
                );
            } catch {

            }
            return;
        }
        if (result.success) {
            SyncService.consecutiveAttachmentWarningRuns = 0;
        }
    }

    private static updateSyncStatus(partial: Partial<typeof SyncService.syncStatus>) {
        SyncService.syncStatus = { ...SyncService.syncStatus, ...partial };
        if (partial.backend != null) writeSyncBackendHint(partial.backend);
        SyncService.syncListeners.forEach((listener) => listener(SyncService.syncStatus));
    }

    static async maybeMigrateLegacyLocalStorageToConfig() {
        if (!isTauriRuntimeEnv() || SyncService.didMigrate) return;
        if (SyncService.legacyMigrationPromise) {
            return SyncService.legacyMigrationPromise;
        }

        const migrationPromise = (async () => {

            const capturedLocalEntries = new Map<string, string | null>([
                [SYNC_BACKEND_KEY, localStorage.getItem(SYNC_BACKEND_KEY)],
                [CLOUD_URL_KEY, localStorage.getItem(CLOUD_URL_KEY)],
                [CLOUD_TOKEN_KEY, localStorage.getItem(CLOUD_TOKEN_KEY)],
                [CLOUD_ALLOW_INSECURE_HTTP_KEY, localStorage.getItem(CLOUD_ALLOW_INSECURE_HTTP_KEY)],
                [CLOUD_REMEMBER_TOKEN_KEY, localStorage.getItem(CLOUD_REMEMBER_TOKEN_KEY)],
            ]);
            const capturedSessionEntries = new Map<string, string | null>([
                [CLOUD_TOKEN_KEY, sessionStorage.getItem(CLOUD_TOKEN_KEY)],
            ]);
            const localValue = (key: string): string | null => capturedLocalEntries.get(key) ?? null;
            const sessionValue = (key: string): string | null => capturedSessionEntries.get(key) ?? null;
            const legacyBackend = normalizeSyncBackend(localValue(SYNC_BACKEND_KEY));
            const legacyCloudRememberToken = localValue(CLOUD_REMEMBER_TOKEN_KEY) === 'true';
            const legacyLocalCloudToken = localValue(CLOUD_TOKEN_KEY) ?? '';
            const legacySessionCloudToken = sessionValue(CLOUD_TOKEN_KEY) ?? '';
            const legacyCloud: CloudConfig = {
                url: localValue(CLOUD_URL_KEY) ?? '',
                token: legacyCloudRememberToken
                    ? (legacyLocalCloudToken || legacySessionCloudToken)
                    : (legacySessionCloudToken || legacyLocalCloudToken),
                allowInsecureHttp: localValue(CLOUD_ALLOW_INSECURE_HTTP_KEY) === 'true',
                rememberToken: legacyCloudRememberToken,
            };
            const hasLegacyBackend = legacyBackend === 'cloud';
            const hasLegacyCloud = Boolean(legacyCloud.url || legacyCloud.token);
            const hasLegacyRendererState = Array.from(capturedLocalEntries.values()).some((value) => value !== null)
                || Array.from(capturedSessionEntries.values()).some((value) => value !== null);
            if (!hasLegacyRendererState) {
                return;
            }

            const current = await invokeSyncNative<PersistedDesktopSyncConfiguration>('get_sync_configuration_snapshot', {
                requireCloudToken: false,
            });

            if (hasLegacyCloud && !current.cloud.url) {
                if (
                    current.cloud.tokenAuthority === 'opaque'
                    && !legacyCloud.token
                ) {
                    throw new Error('Self-hosted cloud token authority is unavailable for legacy migration');
                }
                const hasKnownNativeCloudToken = current.cloud.tokenAuthority === 'known'
                    && Boolean(current.cloud.token);
                const tokenToPersist = hasKnownNativeCloudToken
                    ? current.cloud.token ?? ''
                    : legacyCloud.token;
                await invokeSyncNative('set_cloud_config', {
                    url: legacyCloud.url,
                    token: tokenToPersist,
                    allowInsecureHttp: legacyCloud.allowInsecureHttp === true,
                });
                const persistedCloud = await invokeSyncNative<CloudConfig>('get_cloud_config');
                if (
                    persistedCloud.url !== legacyCloud.url
                    || persistedCloud.token !== tokenToPersist
                    || persistedCloud.allowInsecureHttp !== legacyCloud.allowInsecureHttp
                ) {
                    throw new Error('Legacy self-hosted sync configuration did not persist correctly');
                }
            }

            if (hasLegacyBackend && current.backend === 'file') {
                await invokeSyncNative('set_sync_backend', { backend: legacyBackend });
                const persistedBackend = normalizeSyncBackend(
                    await invokeSyncNative<string>('get_sync_backend'),
                );
                if (persistedBackend !== legacyBackend) {
                    throw new Error('Legacy sync backend did not persist correctly');
                }
            }

            capturedLocalEntries.forEach((value, key) => {
                if (value !== null && localStorage.getItem(key) === value) {
                    localStorage.removeItem(key);
                }
            });
            capturedSessionEntries.forEach((value, key) => {
                if (value !== null && sessionStorage.getItem(key) === value) {
                    sessionStorage.removeItem(key);
                }
            });
        })();
        SyncService.legacyMigrationPromise = migrationPromise;

        try {
            await migrationPromise;
            SyncService.didMigrate = true;
        } catch (error) {
            syncServiceDependencies.reportError('Failed to migrate legacy sync config', error);
            throw error;
        } finally {
            if (SyncService.legacyMigrationPromise === migrationPromise) {
                SyncService.legacyMigrationPromise = null;
            }
        }
    }

    static async getSyncBackend(): Promise<SyncBackend> {
        return readSyncBackend(getSyncConfigDeps());
    }

    private static async readPersistedSyncConfiguration(
        requirements: SyncConfigurationSecretRequirements = {},
    ): Promise<PersistedDesktopSyncConfiguration> {
        if (isTauriRuntimeEnv()) {
            await SyncService.maybeMigrateLegacyLocalStorageToConfig();
            const snapshot = await invokeSyncNative<Omit<PersistedDesktopSyncConfiguration, 'cloudProvider'>>(
                'get_sync_configuration_snapshot',
                {
                    requireCloudToken: requirements.requireCloudToken === true,
                },
            );
            return { ...snapshot, cloudProvider: 'selfhosted' };
        }

        const [backend, syncPath, cloud] = await Promise.all([
            SyncService.getSyncBackend(),
            SyncService.getSyncPath(),
            SyncService.getCloudConfig(),
        ]);
        return {
            backend,
            syncPath,
            cloud: {
                ...cloud,
                token: cloud.token ?? '',
                tokenAuthority: 'known',
                allowInsecureHttp: cloud.allowInsecureHttp === true,
                rememberToken: cloud.rememberToken === true,
            },
            cloudProvider: 'selfhosted',
        };
    }

    private static lastConfigurationSnapshot: PersistedDesktopSyncConfiguration | null = null;

    private static rememberConfigurationSnapshot(configuration: PersistedDesktopSyncConfiguration): void {
        SyncService.lastConfigurationSnapshot = configuration;
    }

    static async getPersistedSyncConfigurationSnapshot(): Promise<PersistedDesktopSyncConfiguration> {
        const configuration = await runSyncRestoreExclusive(() => SyncService.readPersistedSyncConfiguration());
        SyncService.rememberConfigurationSnapshot(configuration);
        return configuration;
    }

    static getLastKnownSyncSelection(): {
        backend: SyncBackend | null;
        configuration: PersistedDesktopSyncConfiguration | null;
    } {
        const configuration = SyncService.lastConfigurationSnapshot;
        return {
            backend: configuration?.backend ?? SyncService.syncStatus.backend ?? null,
            configuration,
        };
    }

    static async setSyncBackend(backend: SyncBackend): Promise<void> {
        return runSyncRestoreExclusive(async () => {
            await writeSyncBackendDirect(backend);
            await SyncService.noteSyncBackendPersisted(backend);
        });
    }

    private static encryptionService(): SyncEncryptionService {
        desktopEncryptionService ??= createDesktopSyncEncryptionService({
            location: {
                readTarget: async () => {
                    const backend = await SyncService.getSyncBackend();

                    if (backend === 'off') return { backend: 'off' };
                    if (backend === 'file') return { backend: 'file', syncPath: await SyncService.getSyncPath() };

                    return { backend: 'unsupported' };
                },
                readLocationScope: async () => readPersistedSyncLocationScope(await SyncService.getSyncBackend()),
                invalidateCycleProofs: async () => {
                    clearFastSyncState();
                    clearAttachmentPresenceStamp();
                },
            },
            readTrustedLocalData: async () => {
                await syncServiceDependencies.flushPendingSave();
                if (!isTauriRuntimeEnv()) throw new Error('SYNC_ENCRYPTION_TRUSTED_LOCAL_REQUIRED');
                return invokeSyncNative<AppData>('read_sync_encryption_trusted_local');
            },
            fileSync: {
                acquireLease: async (path) => {
                    const token = await acquireFileSyncLease(path);
                    desktopEncryptionFileLease = token;
                    return token;
                },
                revalidateLease: (token) => invokeSyncNative('file_sync_encryption_artifact', { token, request: { op: 'revalidate' } }),
                releaseLease: async (token) => {
                    try { await releaseFileSyncLease(token); }
                    finally { if (desktopEncryptionFileLease === token) desktopEncryptionFileLease = null; }
                },
                isLeaseIdentityLostError: (error) => /identity|authority|lease/i.test(String(error)),
                openRemotePort: async () => {
                    const token = desktopEncryptionFileLease;
                    if (!token) throw new Error('File Sync encryption upgrade requires a held lease');
                    const call = <T,>(request: Record<string, unknown>) =>
                        invokeSyncNative<T>('file_sync_encryption_artifact', { token, request });
                    const read = async (name: string) => {
                        const result = await call<{ bytes: number[] | null; version: string | null }>({ op: 'read', name });
                        return { bytes: result.bytes ? new Uint8Array(result.bytes) : null, version: result.version };
                    };
                    return {
                        list: () => call<{ name: string; kind: 'document' | 'attachment' }[]>({ op: 'list' }),
                        read,
                        write: async (name, bytes, expectedVersion) => {
                            await call({ op: 'write', name, bytes: Array.from(bytes), expectedVersion });
                            return read(name);
                        },
                        remove: (name, expectedVersion) => call<void>({ op: 'remove', name, expectedVersion }),
                    };
                },
            },
        });
        return desktopEncryptionService;
    }

    private static runNativeEncryptionTransition<T>(
        kind: 'enable' | 'disable' | 'change-passphrase' | 'unlock',
        onProgress: ((progress: SyncEncryptionTransitionProgress) => void) | undefined,
        run: () => Promise<T>,
        outcomeOf?: (value: T) => 'ok' | 'wrong-passphrase' | 'no-encrypted-remote',
    ): Promise<T> {
        return runSyncEncryptionTransitionWithDiagnostics(logSyncEncryptionEvent, kind, 'file', onProgress, run, outcomeOf);
    }

    static async getSyncEncryptionStatus(): Promise<SyncEncryptionStatus> {
        return readSyncEncryptionStatus();
    }

    static async enableSyncEncryption(
        passphrase: string,
        onProgress?: (progress: SyncEncryptionTransitionProgress) => void,
    ): Promise<void> {

        return runSyncRestoreExclusive(async () => {
            if (await SyncService.getSyncBackend() === 'file') {
                await SyncService.runNativeEncryptionTransition('enable', onProgress, () =>
                    invokeSyncNative('enable_sync_encryption', { passphrase }));
                return;
            }
            await SyncService.encryptionService().enableSyncEncryption(passphrase, { onProgress });
        });
    }

    static async upgradeSyncEncryption(
        passphrase: string,
        onProgress?: (progress: SyncEncryptionTransitionProgress) => void,
        options?: SyncEncryptionUpgradeOptions,
    ): Promise<void> {
        return runSyncRestoreExclusive(() => SyncService.encryptionService().upgradeSyncEncryption(passphrase, {
            onProgress,
            allowTrustedLocalPublish: options?.allowTrustedLocalPublish,
        }));
    }

    static async disableSyncEncryption(
        onProgress?: (progress: SyncEncryptionTransitionProgress) => void,
    ): Promise<void> {
        return runSyncRestoreExclusive(async () => {
            if (await SyncService.getSyncBackend() === 'file') {
                await SyncService.runNativeEncryptionTransition('disable', onProgress, () =>
                    invokeSyncNative('disable_sync_encryption'));
                return;
            }
            await SyncService.encryptionService().disableSyncEncryption({ onProgress });
        });
    }

    static async changeSyncEncryptionPassphrase(
        currentPassphrase: string,
        nextPassphrase: string,
        onProgress?: (progress: SyncEncryptionTransitionProgress) => void,
    ): Promise<void> {
        return runSyncRestoreExclusive(async () => {

            if ((await SyncService.provideSyncEncryptionPassphraseUnlocked(currentPassphrase)) !== 'ok') {
                throw new Error('SYNC_ENCRYPTION_WRONG_PASSPHRASE');
            }
            if (await SyncService.getSyncBackend() === 'file') {
                await SyncService.runNativeEncryptionTransition('change-passphrase', onProgress, () =>
                    invokeSyncNative('change_sync_encryption_passphrase', { nextPassphrase }));
                return;
            }
            await SyncService.encryptionService().changeSyncEncryptionPassphrase(
                currentPassphrase,
                nextPassphrase,
                { onProgress },
            );
        });
    }

    private static async provideSyncEncryptionPassphraseUnlocked(
        passphrase: string,
    ): Promise<'ok' | 'wrong-passphrase' | 'no-encrypted-remote'> {
        if (await SyncService.getSyncBackend() === 'file') {

            return SyncService.runNativeEncryptionTransition(
                'unlock',
                undefined,
                () => invokeSyncNative<'ok' | 'wrong-passphrase' | 'no-encrypted-remote'>(
                    'provide_sync_encryption_passphrase',
                    { passphrase },
                ),
                (result) => result,
            );
        }
        return SyncService.encryptionService().provideSyncEncryptionPassphrase(passphrase);
    }

    static async provideSyncEncryptionPassphrase(
        passphrase: string,
    ): Promise<'ok' | 'wrong-passphrase' | 'no-encrypted-remote'> {
        return runSyncRestoreExclusive(() =>
            SyncService.provideSyncEncryptionPassphraseUnlocked(passphrase),
        );
    }

    static async declineSyncEncryptionPassphrase(): Promise<void> {
        const status = await readSyncEncryptionStatus();
        if (status.state !== 'remote-encrypted-no-key') return;
        logSyncInfo('Sync encryption passphrase declined; automatic sync stays paused for this backend');
    }

    static async testCloudConnection(config: { url: string; token?: string; allowInsecureHttp?: boolean }): Promise<void> {
        const normalizedUrl = normalizeCloudUrl(config.url.trim());
        if (!normalizedUrl) throw new Error('Self-hosted server URL is not configured.');
        try {
            await cloudGetJson<unknown>(normalizedUrl, {
                allowInsecureHttp: config.allowInsecureHttp,
                token: config.token,
                fetcher: (await getTauriFetch()) ?? fetch,
            });
            if (!isTauriRuntimeEnv() && typeof window !== 'undefined' && window.location.protocol === 'http:') {
                const cloudUrl = new URL(normalizedUrl);
                if (cloudUrl.protocol === 'http:'
                    && cloudUrl.hostname === window.location.hostname
                    && cloudUrl.port !== window.location.port) {
                    void syncServiceDependencies.logInfo('Browser same-host HTTP cloud connection test succeeded', {
                        scope: 'sync',
                        force: true,
                        extra: { releaseCheck: 'v1.3.8/docker-lan-cloud-test' },
                    });
                }
            }
        } catch (error) {
            logSyncWarning('Self-hosted connection test failed', error);
            throw error;
        }
    }

    static async getCloudConfig(options?: { silent?: boolean }): Promise<CloudConfig> {
        return readCloudConfig(getSyncConfigDeps(), options);
    }

    static async setCloudConfig(config: { url: string; token?: string; allowInsecureHttp?: boolean; rememberToken?: boolean }): Promise<void> {
        return writeCloudConfig(config, getSyncConfigDeps());
    }

    static async requestCalendarFeed(action: 'read' | 'rotate' | 'revoke'): Promise<{ feed: CloudCalendarFeed | null; url: string | null }> {
        const config = await SyncService.getCloudConfig();
        const url = config.url?.trim();
        if (!url) throw new Error('Self-hosted server URL is not configured.');
        const endpoint = getCloudCalendarFeedEndpoint(url);
        const options = {
            allowInsecureHttp: config.allowInsecureHttp,
            token: config.token,
            fetcher: (await getTauriFetch()) ?? fetch,
        };
        const body = action === 'read'
            ? await cloudGetJson<{ feed: CloudCalendarFeed | null }>(endpoint, options)
            : await cloudRequestJson<{ feed: CloudCalendarFeed | null }>(
                action === 'rotate' ? 'POST' : 'DELETE',
                endpoint,
                undefined,
                options,
            );
        const feed = body?.feed ?? null;
        return { feed, url: feed ? buildCloudCalendarFeedUrl(url, feed.token) : null };
    }

    static async commitProvenSyncConfiguration(
        config: DesktopSyncConfigOverride,
    ): Promise<void> {
        try {
            await runSyncRestoreExclusive(async () => {
                const encryptionStatus = await readSyncEncryptionStatus();
                if (encryptionStatus.incompleteTransition) {
                    throw new SyncEncryptionTransitionIncompleteError(
                        encryptionStatus.incompleteTransition,
                    );
                }
                await commitProvenSyncConfigurationTransaction(config, {
                    readConfiguration: (requirements) => SyncService.readPersistedSyncConfiguration(requirements),
                    writeBackend: writeSyncBackendDirect,
                    writeSyncPath: (path) => SyncService.setSyncPath(path),
                    clearSyncPath: () => clearSyncPath(getSyncConfigDeps()),
                    writeCloud: (cloud) => SyncService.setCloudConfig(cloud),
                    writeCloudProvider: async () => undefined,
                });

                try {
                    SyncService.rememberConfigurationSnapshot(await SyncService.readPersistedSyncConfiguration());
                } catch (error) {
                    logSyncWarning('Failed to refresh the sync configuration seed after commit', error);
                }
            });
        } catch (error) {

            if (error instanceof SyncConfigurationDisabledError) {
                SyncService.updateSyncStatus({ backend: 'off' });
            }
            throw error;
        }

        await SyncService.refreshSyncBackendStatus();
    }

    static async getSyncPath(): Promise<string> {
        return readSyncPath(getSyncConfigDeps());
    }

    static async setSyncPath(path: string): Promise<{ success: boolean; path: string; error?: string }> {
        return writeSyncPath(path, getSyncConfigDeps());
    }

    static async testSyncPath(path: string): Promise<void> {
        return runSyncRestoreExclusive(() => testSyncPath(path, getSyncConfigDeps()));
    }

    private static async markSyncWrite(data: AppData) {
        const hash = await hashString(toStableJson(data));
        SyncService.lastWrittenHash = hash;
        SyncService.fileWriteIgnoreActive = true;
        SyncService.ignoreFileEventsUntil = Number.POSITIVE_INFINITY;
    }

    private static finalizeSyncWriteIgnoreWindow() {
        if (!SyncService.fileWriteIgnoreActive) return;
        SyncService.fileWriteIgnoreActive = false;
        SyncService.ignoreFileEventsUntil = SyncService.getMonotonicNow() + 2000;
    }

    private static async persistSuccessfulSyncStatus(
        syncStatus: NonNullable<AppSettings['lastSyncStatus']>,
        now: string,
        lastSyncHistory?: ReturnType<typeof appendSyncHistory>
    ): Promise<boolean> {
        const syncedChangeAt = getStoreState().lastDataChangeAt;
        try {
            await persistSyncSettings({
                lastSyncAt: now,
                lastSyncStatus: syncStatus,
                lastSyncError: undefined,
                ...(lastSyncHistory ? { lastSyncHistory } : {}),
            });
            SyncService.lastSuccessfulSyncLocalChangeAt = syncedChangeAt;
            if (getStoreState().lastDataChangeAt !== syncedChangeAt) {
                void syncServiceDependencies.logInfo('Sync kept an edit made while the sync status was saved pending', {
                    scope: 'sync',
                    force: true,
                    extra: { releaseCheck: 'v1.3.9/sync-uploaded-mark', outcome: 'kept-pending' },
                });
            }
            return true;
        } catch (error) {
            logSyncWarning('Failed to persist sync status', error);
            return false;
        }
    }

    private static async setupDesktopCycle(
        context: DesktopSyncCycleContext,
        options: SyncRunOptions,
        { setStep, setBackend }: { setStep: (step: string) => void; setBackend: (backend: SyncBackend) => void }
    ): Promise<SyncRunCycleSetup> {
        const configOverride = options.configOverride;
        context.usesConfigOverride = Boolean(configOverride);
        context.backend = configOverride?.backend
            ?? options.backendOverride
            ?? await SyncService.getSyncBackend();
        if (context.backend === 'off') {
            return { kind: 'disabled' };
        }
        setBackend(context.backend);

        const encryptionStatus = await readSyncEncryptionStatus();

        const encryptionPosture = await getSyncEncryptionPosture().catch(() => null);
        context.syncEncryptionOff = encryptionStatus.state === 'off' && !encryptionStatus.incompleteTransition;

        const logCycleState = (decision: SyncEncryptionStateDecision) => {
            logSyncEncryptionState({
                backend: context.backend,
                trigger: options.activationProbe ? 'probe' : options.manual ? 'manual' : 'auto',
                state: encryptionStatus.state,
                hasMaterial: encryptionPosture?.hasKey ?? null,
                salt: encryptionPosture?.saltPrefix,
                kdf: encryptionStatus.kdfParams,
                incompleteTransition: encryptionStatus.incompleteTransition,
                discoveredScopeLabel: encryptionPosture?.discoveredScopeLabel,
                activeScope: desktopSyncLocationScope(context),
                decision,
            });
        };
        if (encryptionStatus.incompleteTransition) {
            logCycleState('blocked-transition');
            if (!options.manual && !options.activationProbe) return { kind: 'disabled' };
            throw new SyncEncryptionTransitionIncompleteError(encryptionStatus.incompleteTransition);
        }

        if (
            context.backend === 'cloud'
            && typeof window !== 'undefined'
        ) {
            const handleOffline = () => {
                context.networkWentOffline = true;
                context.requestAbortController.abort();
            };
            window.addEventListener('offline', handleOffline);
            context.removeNetworkListener = () => {
                window.removeEventListener('offline', handleOffline);
                context.removeNetworkListener = null;
            };
        }

        if (isTauriRuntimeEnv()) {
            setStep('snapshot');
            await yieldToRenderer();
            try {
                await invokeSyncNative<string>('create_data_snapshot');
            } catch (error) {
                logSyncWarning('Failed to create pre-sync snapshot', error);
            }
        }

        if (
            context.backend === 'cloud'
            && typeof navigator !== 'undefined'
            && navigator.onLine === false
        ) {
            throw new Error('Offline: network connection is unavailable for remote sync.');
        }

        context.cloudConfig = context.backend === 'cloud'
            ? configOverride?.cloud ?? await SyncService.getCloudConfig()
            : null;
        context.syncPath = context.backend === 'file'
            ? configOverride?.syncPath ?? await SyncService.getSyncPath()
            : '';
        context.fileBaseDir = context.backend === 'file'
            ? getFileSyncDir(context.syncPath, SYNC_FILE_NAME, LEGACY_SYNC_FILE_NAME)
            : '';
        if (context.backend === 'file') {

            context.fileSyncLeaseToken = await acquireFileSyncLease(context.syncPath);
        }

        logCycleState(options.activationProbe ? 'probe' : 'proceed');

        const fastSyncScope = buildFastSyncScope(context);
        context.deferAttachmentPrepareUntilRead = shouldDeferAttachmentPrepareUntilRead({
            backend: context.backend,
            encryptionState: encryptionPosture?.state ?? 'off',
            discoveredScopeLabel: encryptionPosture?.discoveredScopeLabel,
            activeScopeLabel: syncEncryptionScopeLabel(desktopSyncLocationScope(context)),
            hasCompletedCycleAgainstLocation: hasCompletedCycleAgainstLocation({
                backend: context.backend,
                locationScope: desktopSyncLocationScope(context),
                fastSyncScope,
            }),
        });
        return {
            kind: 'ready',
            backend: context.backend,
            cloudProvider: context.cloudProvider,
            io: await SyncService.createBackendIO(context),
            fastSyncScope,
            locationScope: desktopSyncLocationScope(context),
        };
    }

    private static createBackendContext(context: DesktopSyncCycleContext): SyncBackendContext {
        return {
            backend: context.backend,
            cloudProvider: context.cloudProvider,
            cloud: context.cloudConfig?.url ? { url: context.cloudConfig.url } : null,
            filePath: context.fileBaseDir,
            syncEncryptionOff: context.syncEncryptionOff,
        };
    }

    private static async createBackendIO(context: DesktopSyncCycleContext): Promise<SyncBackendIO> {
        const ctx = SyncService.createBackendContext(context);

        const cycleAttachmentDeps: AttachmentBackendDeps = {
            ...attachmentBackendDeps,
            presenceScope: desktopSyncLocationScope(context),
        };

        const transport: SyncTransport = {

            cloudGet: async () => {
                if (isTauriRuntimeEnv() && !context.usesConfigOverride) {
                    return invokeSyncNative<AppData | null>('cloud_get_json');
                }
                const fetcher = await createFetchWithAbortForContext(context);
                return cloudGetJson<AppData>(ctx.syncUrl!, {
                    allowInsecureHttp: context.cloudConfig!.allowInsecureHttp,
                    token: context.cloudConfig!.token,
                    fetcher,
                    signal: context.requestAbortController.signal,
                });
            },
            cloudPut: async (sanitized) => {
                const config = context.cloudConfig ?? await SyncService.getCloudConfig();
                const normalizedUrl = normalizeCloudUrl(config.url);
                ctx.syncUrl = normalizedUrl;
                if (isTauriRuntimeEnv() && !context.usesConfigOverride) {
                    return invokeSyncNative<CloudJsonWriteResult | boolean>('cloud_put_json', { data: sanitized });
                }
                const fetcher = await createFetchWithAbortForContext(context);
                return cloudPutJson(normalizedUrl, sanitized, {
                    allowInsecureHttp: config.allowInsecureHttp,
                    token: config.token,
                    fetcher,
                    signal: context.requestAbortController.signal,
                });
            },
            cloudHead: async () => {
                const fetcher = await createFetchWithAbortForContext(context);
                return cloudHeadJson(ctx.syncUrl!, {
                    allowInsecureHttp: context.cloudConfig!.allowInsecureHttp,
                    token: context.cloudConfig!.token,
                    fetcher,
                    signal: context.requestAbortController.signal,
                });
            },
            fileRead: async () => {
                if (!isTauriRuntimeEnv()) {
                    throw new Error('File sync is not available in the web app.');
                }
                if (!context.fileSyncLeaseToken) {
                    throw new Error('File Sync read requires an active folder lease.');
                }
                const args = {
                    ...(context.usesConfigOverride ? { path: context.syncPath } : {}),
                    leaseToken: context.fileSyncLeaseToken,
                };
                return invokeSyncNative<FileSyncReadResult>(
                    'read_sync_file_versioned',
                    args,
                );
            },
            fileWrite: async (sanitized, expectedFingerprint) => {
                await SyncService.markSyncWrite(sanitized);
                try {
                    await invokeSyncNative('write_sync_file', {
                        data: sanitized,
                        ...(expectedFingerprint ? { expectedFingerprint } : {}),
                        ...(context.usesConfigOverride ? { path: context.syncPath } : {}),
                        ...(context.fileSyncLeaseToken ? { leaseToken: context.fileSyncLeaseToken } : {}),
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    if (message.includes('SYNC_FILE_WRITE_CONFLICT')) {
                        throw new SyncRemoteWriteConflict();
                    }
                    throw error;
                }
            },
            syncFileAttachments: async (data, helpers) => syncFileAttachments(
                data,
                context.fileBaseDir,
                cycleAttachmentDeps,
                helpers,
                context.fileSyncLeaseToken ?? undefined,
            ),
            syncCloudAttachments: async (data, helpers) => {
                const baseUrl = getCloudBaseUrl(context.cloudConfig!.url);
                return syncCloudAttachments(data, context.cloudConfig!, baseUrl, cycleAttachmentDeps, helpers);
            },
        };

        return createSyncBackendIO(ctx, transport);
    }

    private static hasPendingLocalChangesForExternalSync(): boolean {
        const state = getStoreState();
        if (!state.settings?.lastSyncAt) return false;
        if (state.lastDataChangeAt <= 0) return false;
        return state.lastDataChangeAt > SyncService.lastSuccessfulSyncLocalChangeAt;
    }

    static hasPendingLocalChangesForAutoSync(): boolean {
        const state = getStoreState();
        if (state.lastDataChangeAt <= 0) return false;
        return state.lastDataChangeAt > SyncService.lastSuccessfulSyncLocalChangeAt;
    }

    static async resolveExternalSyncChange(
        resolution: ExternalSyncChangeResolution
    ): Promise<{ success: boolean; stats?: MergeStats; error?: string }> {
        if (!isTauriRuntimeEnv()) return { success: false, error: 'Desktop runtime is required.' };
        const backend = await SyncService.getSyncBackend();
        if (backend !== 'file') return { success: false, error: 'External file conflict handling is only available for file sync.' };

        const pendingChange = SyncService.pendingExternalSyncChange;
        SyncService.setPendingExternalSyncChange(null);

        try {
            if (resolution === 'merge') {
                return await SyncService.performSync();
            }

            if (resolution === 'keep-local') {
                await runSyncDocumentExclusive(async () => {
                    const leaseToken = await acquireFileSyncLease();
                    try {
                        await syncServiceDependencies.flushPendingSave();
                        const localData = await injectExternalCalendars(await readLocalDataForSync());
                        const sanitized = sanitizeAppDataForRemote(localData);
                        await SyncService.markSyncWrite(sanitized);
                        try {
                            await invokeSyncNative('write_sync_file', { data: sanitized, leaseToken });
                        } catch (error) {
                            SyncService.finalizeSyncWriteIgnoreWindow();
                            throw error;
                        }
                    } finally {
                        await releaseFileSyncLease(leaseToken);
                    }
                });
                return await SyncService.performSync();
            }

            return await runSyncDocumentWriteExclusive(async () => {
                await syncServiceDependencies.flushPendingSave();
                const leaseToken = await acquireFileSyncLease();
                try {

                    const expectedData = await invokeSyncNative<AppData>('get_data');
                    const externalData = normalizeAppData(await invokeSyncNative<AppData>(
                        'read_sync_file',
                        { leaseToken },
                    ));
                    await persistLocalDataForSync(externalData, { mode: 'exact', expectedData });
                    await getStoreState().fetchData({ silent: true });
                    const now = new Date().toISOString();
                    const nextHistory = appendSyncHistory(getStoreState().settings, {
                        at: now,
                        status: 'success',
                        backend: 'file',
                        type: 'pull',
                        conflicts: 0,
                        conflictIds: [],
                        maxClockSkewMs: 0,
                        timestampAdjustments: 0,
                        details: 'external_override',
                    });
                    const persisted = await SyncService.persistSuccessfulSyncStatus('success', now, nextHistory);
                    if (!persisted) {
                        throw new Error('Failed to persist sync status');
                    }
                    if (pendingChange?.incomingHash) {
                        SyncService.lastObservedHash = pendingChange.incomingHash;
                    }
                    return { success: true };
                } finally {
                    await releaseFileSyncLease(leaseToken);
                }
            });
        } catch (error) {
            SyncService.setPendingExternalSyncChange(pendingChange);
            const message = error instanceof Error ? error.message : String(error);
            return { success: false, error: message };
        }
    }

    private static async handleFileChange(paths: string[]) {
        if (!isTauriRuntimeEnv()) return;
        if (SyncService.getMonotonicNow() < SyncService.ignoreFileEventsUntil) return;

        const hasSyncFile = paths.some((path) => isSyncFilePath(path, SYNC_FILE_NAME, LEGACY_SYNC_FILE_NAME));
        if (!hasSyncFile) return;

        try {
            const leaseToken = await acquireFileSyncLease();
            const syncData = await (async () => {
                try {
                    return await invokeSyncNative<AppData>('read_sync_file', { leaseToken });
                } finally {
                    await releaseFileSyncLease(leaseToken);
                }
            })();
            const normalized = normalizeAppData(syncData);
            const hash = await hashString(toStableJson(normalized));
            if (hash === SyncService.lastWrittenHash) {
                return;
            }
            if (hash === SyncService.lastObservedHash) {
                return;
            }
            SyncService.lastObservedHash = hash;

            if (SyncService.hasPendingLocalChangesForExternalSync()) {
                if (SyncService.externalSyncTimer) {
                    clearTimeout(SyncService.externalSyncTimer);
                    SyncService.externalSyncTimer = null;
                }
                const localState = getStoreState();
                const syncPath = SyncService.fileWatcherPath ?? await SyncService.getSyncPath();
                const pending = SyncService.pendingExternalSyncChange;
                if (!pending || pending.incomingHash !== hash) {
                    SyncService.setPendingExternalSyncChange({
                        at: new Date().toISOString(),
                        incomingHash: hash,
                        syncPath,
                        hasLocalChanges: true,
                        localChangeAt: localState.lastDataChangeAt,
                        lastSyncAt: localState.settings?.lastSyncAt,
                    });
                }
                return;
            }

            if (SyncService.externalSyncTimer) {
                clearTimeout(SyncService.externalSyncTimer);
            }
            SyncService.externalSyncTimer = setTimeout(() => {
                SyncService.performSync()
                    .then((result) => {
                        if (result.success) {
                            SyncService.setPendingExternalSyncChange(null);
                            const conflicts = summarizeMergeStats(result.stats).conflicts;
                            const message = conflicts > 0
                                ? `Data updated from sync (${conflicts} conflict${conflicts === 1 ? '' : 's'} resolved).`
                                : 'Data updated from sync.';
                            try {
                                useUiStore.getState().showToast(message, 'info', 5000);
                            } catch {

                            }
                        }
                    })
                    .catch((error) => syncServiceDependencies.reportError('Sync failed', error));
            }, 750);
        } catch (error) {
            logSyncWarning('Failed to process external sync change', error);
        }
    }

    private static resolveUnwatch(unwatch: unknown): (() => void) | null {
        if (typeof unwatch === 'function') return unwatch as () => void;
        if (unwatch && typeof (unwatch as any).stop === 'function') {
            return () => (unwatch as any).stop();
        }
        if (unwatch && typeof (unwatch as any).unwatch === 'function') {
            return () => (unwatch as any).unwatch();
        }
        return null;
    }

    static async startFileWatcher(): Promise<void> {
        if (!isTauriRuntimeEnv()) return;
        const backend = await SyncService.getSyncBackend();
        if (backend !== 'file') {
            await SyncService.stopFileWatcher();
            return;
        }
        const syncPath = await SyncService.getSyncPath();
        if (!syncPath) {
            await SyncService.stopFileWatcher();
            return;
        }
        const watchPath = syncPath;
        if (SyncService.fileWatcherStop && SyncService.fileWatcherPath === watchPath && SyncService.fileWatcherBackend === backend) {
            return;
        }

        await SyncService.stopFileWatcher();

        try {
            const { watch } = await import('@tauri-apps/plugin-fs');
            const unwatch = await watch(watchPath, (event: any) => {
                if (!isFileContentChange(event)) return;
                const paths = Array.isArray(event?.paths)
                    ? event.paths
                    : event?.path
                        ? [event.path]
                        : [];
                if (paths.length === 0) return;
                void SyncService.handleFileChange(paths);
            });
            SyncService.fileWatcherStop = SyncService.resolveUnwatch(unwatch);
            SyncService.fileWatcherPath = watchPath;
            SyncService.fileWatcherBackend = backend;
        } catch (error) {
            logSyncWarning('Failed to start sync file watcher', error);
        }
    }

    static async stopFileWatcher(): Promise<void> {
        if (SyncService.fileWatcherStop) {
            try {
                SyncService.fileWatcherStop();
            } catch (error) {
                logSyncWarning('Failed to stop sync watcher', error);
            }
        }
        if (SyncService.externalSyncTimer) {
            clearTimeout(SyncService.externalSyncTimer);
            SyncService.externalSyncTimer = null;
        }
        SyncService.fileWatcherStop = null;
        SyncService.fileWatcherPath = null;
        SyncService.fileWatcherBackend = null;
        SyncService.setPendingExternalSyncChange(null);
    }

    static async cleanupAttachmentsNow(): Promise<void> {
        if (!isTauriRuntimeEnv()) return;
        const backend = await SyncService.getSyncBackend();
        await runSyncDocumentExclusive(async () => {
            const leaseToken = backend === 'file' ? await acquireFileSyncLease() : null;
            try {
                await syncServiceDependencies.flushPendingSave();
                const localSnapshotChangeAt = getStoreState().lastDataChangeAt;
                const ensureLocalSnapshotFresh = () => {
                    ensureFreshLocalSyncSnapshot({
                        localSnapshotChangeAt,
                        getCurrentChangeAt: () => getStoreState().lastDataChangeAt,
                        requestFollowUp: () => SyncService.requestQueuedSyncRun(),
                    });
                };
                const data = await invokeSyncNative<AppData>('get_data');
                ensureLocalSnapshotFresh();
                const cleaned = await cleanupOrphanedAttachments(
                    data,
                    backend,
                    getAttachmentCleanupDeps(),
                    { ensureLocalSnapshotFresh },
                );

                await runSyncStoreSave(async () => {
                    ensureLocalSnapshotFresh();
                    const canonical = await persistLocalDataForSync(cleaned, { baseline: data });
                    syncServiceDependencies.applySyncedDataToStore(canonical ?? cleaned);
                });
                await getStoreState().fetchData({ silent: true });
            } finally {
                if (leaseToken) await releaseFileSyncLease(leaseToken);
            }
        });
    }

    static async listDataSnapshots(): Promise<string[]> {
        if (!isTauriRuntimeEnv()) return [];
        try {
            return await invokeSyncNative<string[]>('list_data_snapshots');
        } catch (error) {
            syncServiceDependencies.reportError('Failed to list snapshots', error);
            return [];
        }
    }

    static async createDataSnapshot(): Promise<string | null> {
        if (!isTauriRuntimeEnv()) return null;
        try {
            return await invokeSyncNative<string>('create_data_snapshot');
        } catch (error) {
            syncServiceDependencies.reportError('Failed to create snapshot', error);
            return null;
        }
    }

    static async restoreDataSnapshot(snapshotFileName: string): Promise<{ success: boolean; error?: string }> {
        if (!isTauriRuntimeEnv()) return { success: false, error: 'Desktop runtime is required.' };
        try {
            const writeAdmission = createSyncDocumentWriteAdmission();
            let expectedData: AppData | undefined;
            await runSyncRestoreExclusive(() => runDataTransferTransaction({
                operation: 'restoreDataSnapshot',
                writeAdmission,
                flushPendingSave: syncServiceDependencies.flushPendingSave,
                getCurrentChangeAt: () => getStoreState().lastDataChangeAt,
                readCurrentData: () => invokeSyncNative<AppData>('get_data'),
                apply: async (currentData) => {
                    expectedData = currentData;
                    const snapshot = await invokeSyncNative<AppData>('read_data_snapshot', { snapshotFileName });
                    const validation = validateBackupJson(JSON.stringify(snapshot), { fileName: snapshotFileName });
                    if (!validation.valid || !validation.data) {
                        throw new Error(validation.errors[0] || 'Snapshot is not a valid backup.');
                    }
                    return {
                        data: prepareRestoredBackupDataForSync(validation.data, { previousData: currentData }),
                        result: null,
                    };
                },
                createRecoverySnapshot: () => invokeSyncNative<string>('create_data_snapshot'),
                persistData: async (data) => {
                    if (!expectedData) throw new Error('Snapshot restore did not read local data first.');
                    await persistLocalDataForSync(data, { mode: 'exact', expectedData });
                },
                refreshData: () => getStoreState().fetchData({ silent: true, throwOnError: true }),
            }));
            void syncServiceDependencies.logInfo('Recovery snapshot restore committed', {
                scope: 'sync',
                extra: { releaseCheck: 'v1.3.3/restore-snapshot-sync' },
            }).catch(() => undefined);
            return { success: true };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return { success: false, error: message };
        }
    }

    static isSyncIdle(): boolean {
        const state = SyncService.syncOrchestrator.getState();
        return !state.inFlight && !state.queued && pendingSyncServiceOperations === 0;
    }

    static waitForSyncIdle(timeoutMs: number): Promise<boolean> {
        if (SyncService.isSyncIdle()) return Promise.resolve(true);
        return new Promise((resolve) => {
            let settled = false;
            const finish = (idle: boolean) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                unsubscribeStatus();
                unsubscribeActivity();
                resolve(idle);
            };
            const timer = setTimeout(() => finish(false), timeoutMs);

            const checkAfterYield = () => {
                if (settled) return;
                setTimeout(() => {
                    if (SyncService.isSyncIdle()) finish(true);
                }, 0);
            };
            const unsubscribeStatus = SyncService.subscribeSyncStatus(checkAfterYield);
            const unsubscribeActivity = subscribeSyncServiceActivity(checkAfterYield);
        });
    }

    static async performSync(options: SyncRunOptions = {}): Promise<SyncRunResult> {
        
        let wasInFlight = SyncService.syncOrchestrator.getState().inFlight;
        if (wasInFlight && options.activationProbe) {

            const idle = await SyncService.waitForSyncIdle(ACTIVATION_PROBE_IDLE_WAIT_MS);
            
            wasInFlight = SyncService.syncOrchestrator.getState().inFlight;
            if (!idle || wasInFlight) {
                return { success: true, skipped: 'requeued' };
            }
        }
        if (wasInFlight) {
            SyncService.queuedSyncOptions = options;
        }
        
        const result = SyncService.syncOrchestrator.run(options);
        if (wasInFlight && options.configOverride) {

            void result.catch((error) => logSyncWarning('Queued settings proof sync failed', error));
            return { success: true, skipped: 'requeued' };
        }
        return result;
    }

    private static runSyncCycle(options: SyncRunOptions): Promise<SyncRunResult> {

        SyncService.updateSyncStatus({ inFlight: true, step: 'init' });
        return runSyncDocumentExclusive(() => SyncService.runSyncCycleExclusive(options))
            .catch((error) => {

                SyncService.updateSyncStatus({ inFlight: false, step: null });
                throw error;
            });
    }

    private static async runSyncCycleExclusive(options: SyncRunOptions): Promise<SyncRunResult> {
        SyncService.queuedSyncOptions = null;
        const context = createDesktopSyncCycleContext();
        const encryptionStateBeforeProbe = options.activationProbe
            ? (await readSyncEncryptionStatus().catch(() => null))?.state ?? 'unknown'
            : 'unknown';
        const logActivationOutcome = async (proof: string | null): Promise<void> => {
            if (!options.activationProbe) return;
            const after = (await readSyncEncryptionStatus().catch(() => null))?.state ?? 'unknown';
            void syncServiceDependencies.logWarn(
                syncEncryptionLogMessage(SYNC_ENCRYPTION_LOG_EVENTS.activation),
                {
                    scope: 'sync',
                    extra: buildSyncEncryptionActivationExtra({
                        activationProof: proof,
                        stateBefore: encryptionStateBeforeProbe,
                        stateAfter: after,
                        backend: context.backend,
                    }),
                    force: true,
                },
            );
        };
        const persistLocalData = async (data: AppData): Promise<AppData | void> => {
            if (isTauriRuntimeEnv()) {
                return persistLocalDataForSync(data);
            } else {
                await webStorage.saveData(data);
            }
        };

        if (await yieldToRenderer() === 'timer') {
            void syncServiceDependencies.logInfo('Sync continued without a renderer frame', {
                scope: 'sync', force: true,
                extra: { releaseCheck: 'v1.3.8/windowless-sync-yield', documentVisibility: typeof document === 'undefined' ? 'none' : document.visibilityState },
            });
        }

        let result: SyncRunResult;
        let fileSyncLockCleanupDeferred = false;
        try {
            result = await runSharedSyncCycle({
                options: {
                    manual: options.manual,
                    activationProbe: options.activationProbe,
                    acceptMissingAttachmentIds: options.acceptMissingAttachmentIds,
                    fileSyncLockBusyRetryAttempt: options.fileSyncLockBusyRetryAttempt,
                    ignorePendingRemoteWriteBackoff: options.ignorePendingRemoteWriteBackoff,
                },
                storage: {
                    readPersistedLocal: () => readLocalDataForSync(),
                    persistLocal: persistLocalData,
                    applyDataToStore: (data) => syncServiceDependencies.applySyncedDataToStore(data),
                    persistSyncStatus: (updates) => persistSyncSettings(updates),
                    readFastSyncState: async (scope) => readFastSyncState(scope),
                    writeFastSyncState: async (state) => writeFastSyncState(state, logSyncWarning),
                    readUnreachableAttachments: async () => localStorage.getItem(UNREACHABLE_ATTACHMENTS_KEY),
                    writeUnreachableAttachments: async (raw) => localStorage.setItem(UNREACHABLE_ATTACHMENTS_KEY, raw),
                    injectExternalCalendars: (data) => injectExternalCalendars(data),
                    persistExternalCalendars: (data) => persistExternalCalendars(data),
                },
                notifier: {
                    setStep: (step) => SyncService.updateSyncStatus({ step }),
                    logInfo: (message, extra) => logSyncInfo(message, extra),
                    logWarning: (message, error) => logSyncWarning(message, error),
                    logWarningExtra: (message, extra) => {
                        void syncServiceDependencies.logWarn(message, { scope: 'sync', extra });
                    },
                    sanitizeLogMessage: (message) => syncServiceDependencies.sanitizeLogMessage(message),
                    logSyncError: (error, errorContext) => {
                        logSyncEncryptionError(error, errorContext.backend, errorContext.step);
                        return syncServiceDependencies.logSyncError(error, {
                            backend: errorContext.backend,
                            step: errorContext.step,
                            url: errorContext.url,
                        });
                    },
                    logMergeSummary: (mergeLog) => {
                        if (!isTauriRuntimeEnv()) return;
                        void syncServiceDependencies.logInfo(
                            mergeLog.message,
                            {
                                scope: 'sync',
                                extra: mergeLog.extra,

                                force: mergeLog.summary.conflicts > 0,
                            }
                        );
                    },
                    tracePayload: (event, data, extra) => logSyncPayloadTrace(SYNC_TRACE_EVENT_MESSAGES[event], data, extra),
                    yieldToUi: async () => { await yieldToRenderer(); },
                },
                store: {
                    getLastDataChangeAt: () => getStoreState().lastDataChangeAt,
                    getInMemorySnapshot: () => syncServiceDependencies.getInMemoryAppDataSnapshot(),
                    flushPendingSave: () => syncServiceDependencies.flushPendingSave(),
                    setUiError: (message) => getStoreState().setError(message),
                    getSettings: () => getStoreState().settings,
                },
                hooks: {
                    setupCycle: (setupContext) => SyncService.setupDesktopCycle(context, options, setupContext),
                    requestFollowUp: () => SyncService.requestQueuedSyncRun({
                        ...options,
                        fileSyncLockBusyRetryAttempt: 0,
                    }, false),
                    requestFollowUpAfter: (delayMs) => SyncService.requestQueuedSyncRunAfter(delayMs, {
                        ...options,
                        fileSyncLockBusyRetryAttempt: 0,
                    }),
                    requestFileSyncLockBusyFollowUpAfter: (delayMs, nextAttempt) => (
                        SyncService.requestQueuedSyncRunAfter(delayMs, {
                            ...options,
                            fileSyncLockBusyRetryAttempt: nextAttempt,
                        })
                    ),
                    ensureNetworkStillAvailable: () => {
                        if (context.backend !== 'cloud') return;
                        if (
                            context.networkWentOffline
                            || (typeof navigator !== 'undefined' && navigator.onLine === false)
                        ) {
                            context.requestAbortController.abort();
                            throw new Error('Sync paused: offline state detected');
                        }
                    },
                    acceptCoveredSnapshot: (expectedData) => SyncService.isCoveredLocalSnapshot(expectedData),
                    cleanupAttachmentTempFiles: (data) => cleanupAttachmentTempFiles(getAttachmentCleanupDeps(), data),
                    shouldRunAttachmentPhase: async (data, phase) => {

                        if (phase === 'prepare' && context.deferAttachmentPrepareUntilRead) {
                            logSyncInfo('Attachment pre-sync skipped', {
                                backend: context.backend,
                                reason: 'encryption-recheck',
                            });
                            return false;
                        }
                        return await hasAttachmentSyncWork(data, desktopSyncLocationScope(context));
                    },
                    runAttachmentCleanup: async (data, cleanupContext) => {
                        cleanupContext.setStep('attachments_cleanup');
                        await yieldToRenderer();
                        cleanupContext.ensureLocalSnapshotFresh(data);
                        await cleanupContext.ensureNetworkStillAvailable();
                        const ensureLocalSnapshotFresh = () => cleanupContext.ensureLocalSnapshotFresh(data);
                        const cleanupDeps = getAttachmentCleanupDeps();
                        const orphanedAttachments = findOrphanedAttachments(data);
                        const deletedAttachments = findDeletedAttachmentsForFileCleanup(data);
                        const pendingRemoteDeletes = data.settings.attachments?.pendingRemoteDeletes ?? [];
                        if (orphanedAttachments.length === 0 && deletedAttachments.length === 0 && pendingRemoteDeletes.length === 0) {
                            return null;
                        }
                        cleanupContext.ensureLocalSnapshotFresh(data);
                        const cleanedData = await cleanupOrphanedAttachments(
                            data,
                            context.backend,
                            cleanupDeps,
                            { ensureLocalSnapshotFresh },
                        );
                        return {
                            data: cleanedData,
                            invalidateFastSyncState: orphanedAttachments.length > 0,
                        };
                    },
                    formatErrorMessage: (error, backend) => formatSyncErrorMessage(error, backend),
                    finalizeErrorStatus: async ({ at, message, history }) => {
                        getStoreState().setError(message);
                        await getStoreState().fetchData({ silent: true });
                        await persistSyncSettings({
                            lastSyncAt: at,
                            lastSyncStatus: 'error',
                            lastSyncError: message,
                            lastSyncHistory: history,
                        });
                    },
                    finalizeSuccess: (mergedData, info) => {
                        info.acceptCoveredSnapshot(mergedData);
                        if (getStoreState().lastDataChangeAt > info.getLocalSnapshotChangeAt()) {
                            void syncServiceDependencies.logInfo('Sync store refresh kept an edit made after the last snapshot check', {
                                scope: 'sync',
                                force: true,
                                extra: { releaseCheck: 'v1.3.9/sync-finalize-revert', backend: context.backend, outcome: 'kept-edit' },
                            });
                        } else {
                            syncServiceDependencies.applySyncedDataToStore(mergedData);
                        }
                        SyncService.lastSuccessfulSyncLocalChangeAt = info.getLocalSnapshotChangeAt();
                        SyncService.setPendingExternalSyncChange(null);
                        getStoreState().setError(null);
                        SyncService.clearCoveredQueuedSyncRun(info.getLocalSnapshotChangeAt(), options);
                    },
                    onUnchangedSkip: (localSnapshotChangeAt) => {
                        SyncService.lastSuccessfulSyncLocalChangeAt = localSnapshotChangeAt;
                        if (getStoreState().lastDataChangeAt !== localSnapshotChangeAt) {
                            void syncServiceDependencies.logInfo('Sync kept an edit made during an unchanged sync pending', {
                                scope: 'sync',
                                force: true,
                                extra: { releaseCheck: 'v1.3.9/sync-uploaded-mark', outcome: 'kept-pending' },
                            });
                        }
                        SyncService.setPendingExternalSyncChange(null);
                    },
                },
                policy: {

                    preSyncAttachmentsBeforeFastCheck: true,
                    enableReadCheckSkip: false,
                    postMergeAttachmentErrorPolicy: 'warn',
                    attachmentPhasesEnabled: isTauriRuntimeEnv(),
                },
                performSyncCycle: (io) => syncServiceDependencies.performSyncCycle(io),
            });
        } finally {
            context.requestAbortController.abort();
            if (context.fileSyncLeaseToken) {
                const token = context.fileSyncLeaseToken;
                context.fileSyncLeaseToken = null;
                try {
                    await releaseFileSyncLease(token);
                } catch (error) {
                    fileSyncLockCleanupDeferred = true;

                    logSyncWarning('Failed to release File Sync lease', error);
                }
            }
            try {
                const releaseNetworkListener = context.removeNetworkListener as (() => void) | null;
                if (typeof releaseNetworkListener === 'function') {
                    releaseNetworkListener();
                }
                context.removeNetworkListener = null;
            } catch (error) {
                logSyncWarning('Failed to unsubscribe network listener after sync', error);
            }
            SyncService.finalizeSyncWriteIgnoreWindow();
        }
        if (result.success && fileSyncLockCleanupDeferred) {
            result = { ...result, fileSyncLockDeferred: 'cleanup' };
        }

        await logActivationOutcome(
            result.success ? 'ok' : classifySyncEncryptionFailure(result.error) ?? null,
        );
        const skippedRequeue = result.skipped === 'requeued';
        const skippedDeferredBusy = result.fileSyncLockDeferred === 'busy';
        if (!options.activationProbe && !skippedRequeue && !skippedDeferredBusy) {
            SyncService.finalizeAttachmentWarningState(
                { hadAttachmentWarning: result.hadAttachmentWarning === true },
                result
            );
        }
        SyncService.updateSyncStatus({
            inFlight: false,
            step: null,
            lastResult: options.activationProbe || skippedRequeue || skippedDeferredBusy
                ? SyncService.syncStatus.lastResult
                : result.success
                    ? 'success'
                    : 'error',
            lastResultAt: options.activationProbe || skippedRequeue || skippedDeferredBusy
                ? SyncService.syncStatus.lastResultAt
                : new Date().toISOString(),
        });

        if (!SyncService.syncOrchestrator.getState().queued) {
            SyncService.queuedSyncOptions = null;
        }

        return result;
    }
}

export const __syncServiceTestUtils = {
    shouldDeferAttachmentPrepareUntilRead,
    hasAttachmentSyncWork,
    hasCompletedCycleAgainstLocation,
    setDependenciesForTests(overrides: Partial<SyncServiceDependencies>) {
        syncServiceDependencies = {
            ...syncServiceDependencies,
            ...overrides,
        };
    },
    resetDependenciesForTests() {
        syncServiceDependencies = {
            ...defaultSyncServiceDependencies,
        };
        lastObservedPersistedDataForSync = null;
    },
    async persistLocalDataForTests(data: AppData) {
        await persistLocalDataForSync(data);
    },
    runSyncRestoreExclusiveForTests<T>(operation: () => Promise<T>) {
        return runSyncRestoreExclusive(operation);
    },
    runSyncDocumentExclusiveForTests<T>(operation: () => Promise<T>) {
        return runSyncDocumentExclusive(operation);
    },
    runSyncDocumentWriteExclusiveForTests<T>(operation: () => Promise<T>) {
        return runSyncDocumentWriteExclusive(operation);
    },
    clearAttachmentDownloadBackoff() {
        clearAttachmentSyncState();
    },

};
