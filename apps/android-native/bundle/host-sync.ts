import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { createNativeAttachments, nativeFileChannels } from './host-attachments';
import {
    MOBILE_BACKGROUND_SYNC_DEADLINE_MS,
    NativeAttachmentCleanupUnconfirmedError,
    SETTINGS_SYNC_BADGE_COLORS,
    SYNC_BACKEND_KEY,
    SyncCryptoAuthError,
    buildDiagnosticsErrorEntry,
    buildDiagnosticsLogEntry,
    classifySyncFailure,
    createMobileFileSync,
    createMobileFileSyncLeases,
    createMobileBackgroundSyncRunner,
    createMobileSyncService,
    createMobileSyncTriggers,
    createSecureSyncConfigStore,
    createSyncEncryptionService,
    createSyncEncryptionStateStore,
    createSyncSecretVault,
    einkSafeColor,
    flushPendingSave,
    generateUUID,
    getInMemorySyncChangeFingerprint,
    getSettingsSyncBadge,
    getSyncConflictCount,
    isLikelyOfflineSyncError,
    nameNotifyListener,
    normalizeExternalCalendarColor,
    readSyncLocationScope,
    resolveBackend,
    resolveSyncBadgeState,
    runManualPullSync,
    sanitizeLogMessage,
    setSha256HexProvider,
    shouldScheduleMobileBackgroundSync,
    themeDescriptor,
    useTaskStore,
    FileSyncRetainedGenerationError,
    FileSyncUnverifiedReadError,
    SyncFileLockBusyError,
    SyncFileLockIdentityLostError,
    SyncFileLockUnavailableError,
    type AppData,
    type SqliteAdapter,
    type MobileFileSyncFullHost,
    type MobileFileSyncLease,
    type MobileFileSyncSafPort,
    type DiagnosticsLogEntry,
    type MobileBackgroundSyncTrigger,
    type MobileSyncNetworkState,
    type MobileSyncTriggers,
    type NativeSyncSettingsHost,
    type SyncBadgeState,
    type SyncCryptoPrimitives,
    type SyncSecretStoragePort,
    type SyncSecretAccessibility,
} from '@mindwtr/core';

export type HostKeyValue = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
    multiGet(keys: readonly string[]): Promise<[string, string | null][]>;
    multiSet(pairs: readonly (readonly [string, string])[]): Promise<void>;
};

export type NativeSyncBindings = {
    keyValue: HostKeyValue;
    secrets: { getSecret(key: string): Promise<string | null>; setSecret(key: string, value: string, accessibility?: SyncSecretAccessibility): Promise<void>; deleteSecret(key: string): Promise<void> };

    localData: () => Pick<SqliteAdapter, 'getData' | 'saveData' | 'readTokenOf' | 'prepareSaveRows'>;

    networkState: () => MobileSyncNetworkState;

    appendLog: (entry: DiagnosticsLogEntry, force?: boolean) => Promise<string | null>;

    translate: (key: string) => string;

    emit: (event: Record<string, unknown>) => void;

    trace: (line: string) => void;

    scheduleBackgroundSync: (on: boolean) => void;

    listRecoverySnapshots?: () => Promise<string[]>;
};

type HostCryptoCall = (request: Record<string, unknown>) => Promise<Uint8Array>;

const unavailableCipher = (): never => {
    throw new Error('Sync encryption is not available on this build yet');
};

export const createHostSyncCrypto = (call: HostCryptoCall | undefined): SyncCryptoPrimitives => {
    if (!call) {
        return { argon2id: async () => unavailableCipher(), aesGcmSeal: async () => unavailableCipher(), aesGcmOpen: async () => unavailableCipher(), randomBytes: () => unavailableCipher() };
    }
    return {
        argon2id: (pass, salt, params, dkLen) => call({ op: 'argon2id', pass, salt, m: params.mKib, t: params.t, p: params.p, dkLen }),
        aesGcmSeal: (key, nonce, plaintext, aad) => call({ op: 'aesGcmSeal', key, nonce, data: plaintext, aad }),
        aesGcmOpen: async (key, nonce, ctAndTag, aad) => {
            try {
                return await call({ op: 'aesGcmOpen', key, nonce, data: ctAndTag, aad });
            } catch (error) {
                if ((error as { code?: unknown } | null)?.code === 'auth') throw new SyncCryptoAuthError();
                throw error;
            }
        },
        randomBytes: (n) => {
            const bytes = new Uint8Array(n);
            globalThis.crypto.getRandomValues(bytes);
            return bytes;
        },
    };
};

const EXTERNAL_CALENDARS_KEY = 'mindwtr-external-calendars';

type ExternalCalendar = NonNullable<AppData['settings']['externalCalendars']>[number];

export const createDeadlineFetch = (send: typeof fetch) => {
    let deadline: number | null = null;
    return {
        setDeadline: (at: number | null) => { deadline = at; },
        fetch: ((input, init) => (deadline !== null && Date.now() >= deadline
            ? Promise.reject(Object.assign(new Error('The background sync deadline passed'), { name: 'AbortError' }))
            : send(input, init))) as typeof fetch,
    };
};

const unavailable = (what: string) => async (): Promise<never> => {
    throw new Error(`${what} is not available on this build yet`);
};

export type HostDocumentCall = (request: Record<string, unknown>, bytes?: Uint8Array) => Promise<{ value: unknown; bytes: Uint8Array | null }>;

export type HostSyncLockCall = (request: Record<string, unknown>) => Promise<unknown>;

const refusePath = (): never => {
    throw new Error('File Sync paths (file://) are not available on this host: pick a folder in Settings › Sync');
};

export const createHostSafPort = (call: HostDocumentCall): MobileFileSyncSafPort => ({
    listChildren: async (uri) => (await call({ op: 'listChildren', uri })).value as Awaited<ReturnType<MobileFileSyncSafPort['listChildren']>>,
    stat: async (uri) => (await call({ op: 'stat', uri })).value as Awaited<ReturnType<MobileFileSyncSafPort['stat']>>,
    readBytes: async (uri) => {
        const read = await call({ op: 'read', uri });
        return { bytes: read.bytes ?? new Uint8Array(0), lengthVerified: (read.value as { lengthVerified?: unknown } | null)?.lengthVerified === true };
    },
    writeBytes: async (uri, bytes) => { await call({ op: 'write', uri }, bytes); },
    writeText: async (uri, text) => { await call({ op: 'write', uri }, new TextEncoder().encode(text)); },
    createFile: async (uri, name, mimeType) => (await call({ op: 'createFile', uri, name, mimeType })).value as string,
    delete: async (uri) => { await call({ op: 'delete', uri }); },
    makeDirectory: async (uri, name) => (await call({ op: 'makeDirectory', uri, name })).value as string,
    rename: async (uri, name) => (await call({ op: 'rename', uri, name })).value as { uri: string; name: string },
});

export const createNativeSync = (bindings: NativeSyncBindings) => {
    const channels = nativeFileChannels();
    if (!channels) setSha256HexProvider((bytes) => bytesToHex(sha256(bytes)));
    const { keyValue } = bindings;
    const storage = {
        getItem: (key: string) => keyValue.get(key),
        setItem: (key: string, value: string) => keyValue.set(key, value),
        removeItem: (key: string) => keyValue.remove(key),
    };

    const logLine = (level: 'info' | 'warn', message: string, context?: { scope?: string; extra?: Record<string, unknown>; force?: boolean }) =>
        bindings.appendLog(buildDiagnosticsLogEntry(level, message, context), context?.force).catch(() => null);
    const logError = (error: unknown, context: { scope: string; url?: string; extra?: Record<string, unknown> }) =>
        bindings.appendLog(buildDiagnosticsErrorEntry(error, context)).catch(() => null);

    const secretStorage: SyncSecretStoragePort = {
        isAvailable: async () => true,
        getItem: (key) => bindings.secrets.getSecret(key),
        setItem: (key, value) => bindings.secrets.setSecret(key, value),
        deleteItem: (key) => bindings.secrets.deleteSecret(key),
    };
    const vault = createSyncSecretVault(secretStorage);
    const secureConfig = createSecureSyncConfigStore({ storage, secrets: secretStorage, vault });
    const encryptionState = createSyncEncryptionStateStore({
        storage,
        secureConfig,
        readActiveScope: () => readSyncLocationScope(storage),
        log: { info: (message, context) => logLine('info', message, context), warn: (message, context) => logLine('warn', message, context) },
    });
    const crypto = createHostSyncCrypto((globalThis as { __mindwtrCryptoCall?: HostCryptoCall }).__mindwtrCryptoCall);

    const documentCall = (globalThis as { __mindwtrDocumentCall?: HostDocumentCall }).__mindwtrDocumentCall;
    const syncLockCall = (globalThis as { __mindwtrSyncLockCall?: HostSyncLockCall }).__mindwtrSyncLockCall;

    (globalThis as { __mindwtrLockReleasedLate?: (released: boolean) => void }).__mindwtrLockReleasedLate = (released) => {
        void logLine(released ? 'info' : 'warn', 'Native Android File Sync lease released after a cancelled acquire', {
            scope: 'sync', extra: { releaseCheck: 'v1.3.8/native-file-sync-late-release', outcome: released ? 'released' : 'failed' },
        });
    };
    const safPort = documentCall ? createHostSafPort(documentCall) : null;
    const fileSyncHost: MobileFileSyncFullHost = {
        saf: safPort,
        path: {
            exists: () => false,
            info: refusePath,
            list: refusePath,
            readBytes: refusePath,
            readText: refusePath,
            writeBytes: refusePath,
            createExclusive: refusePath,
            delete: refusePath,
            rename: refusePath,
        },
        log: {
            info: (message, context) => { void logLine('info', message, context); },
            warn: (message, context) => { void logLine('warn', message, context); },
            error: (error, context) => { void logError(error, { scope: context?.scope ?? 'sync', extra: context?.extra }); },
        },
        encryption: {
            localState: encryptionState.syncEncryptionLocalState,
            flush: () => encryptionState.flushSyncEncryptionLocalState(),
            logEvent: (event, extra) => encryptionState.logSyncEncryptionEvent(event, extra),
        },
        crypto,
    };
    const fileSync = createMobileFileSync(fileSyncHost);
    const leases = createMobileFileSyncLeases({
        nativeModule: () => (syncLockCall ? {

            acquireAsync: async (uri: string) => (uri.startsWith('content://') ? await syncLockCall({ op: 'acquire', uri }) as string : refusePath()),
            revalidateAsync: async (token: string) => { await syncLockCall({ op: 'revalidate', token }); },
            releaseAsync: async (token: string) => { await syncLockCall({ op: 'release', token }); },
        } : null),
    });

    const transitions = createSyncEncryptionService<MobileFileSyncLease>({
        readTrustedLocalData: async () => {
            await flushPendingSave();
            return bindings.localData().getData({ rawTasks: true });
        },
        storage,
        state: encryptionState,
        crypto,
        ...(safPort ? {
            fileSync: {
                acquireLease: (syncPath: string) => leases.acquire(syncPath),
                openRemotePort: (syncPath: string) => fileSync.createFileSyncEncryptionRemotePort(syncPath),
                revalidateLease: (lease: MobileFileSyncLease) => leases.revalidate(lease as MobileFileSyncLease),
                releaseLease: (lease: MobileFileSyncLease) => leases.release(lease as MobileFileSyncLease),
                isLeaseIdentityLostError: (error: unknown) => error instanceof SyncFileLockIdentityLostError,
            },
        } : {}),
    });

    let fileCycle: { outcome: string | null; provider: string; retained: number } | null = null;
    const takeFileCycle = () => {
        const ended = fileCycle;
        fileCycle = null;
        return ended;
    };
    const noteFileSync = async <T>(uri: string, run: () => Promise<T>, starts = false): Promise<T> => {
        const provider = /^content:\/\/([^/]+)/.exec(uri)?.[1] ?? 'none';
        if (starts) fileCycle = { outcome: null, provider, retained: 0 };
        else fileCycle ??= { outcome: null, provider, retained: 0 };
        try {
            return await run();
        } catch (error) {
            if (fileCycle && !fileCycle.outcome) {
                if (error instanceof FileSyncRetainedGenerationError) fileCycle.retained = error.retained;
                fileCycle.outcome = error instanceof SyncFileLockBusyError ? 'lock-busy'
                    : error instanceof SyncFileLockUnavailableError ? 'lock-unavailable'
                    : error instanceof FileSyncRetainedGenerationError ? 'retained-refused'
                    : error instanceof FileSyncUnverifiedReadError ? 'unverified-read'
                    : String(error).includes('SAF_DOCUMENT_INCOMPLETE') ? 'incomplete-read'
                    : 'failed';
            }
            throw error;
        }
    };

    const networkListeners = new Set<(state: MobileSyncNetworkState) => void>();

    const attachments = channels ? createNativeAttachments({
        storage,
        getSecureConfigValue: (key) => secureConfig.getSecureConfigValue(key),
        log: {
            info: (message, context) => logLine('info', message, context),
            warn: (message, context) => logLine('warn', message, context),
            sanitize: (message) => sanitizeLogMessage(message),
        },
        crypto,
        saf: safPort,
        encryption: {
            logSyncEncryptionEvent: (event, extra, options) => encryptionState.logSyncEncryptionEvent(event, extra, options),
            getSyncEncryptionStatus: () => encryptionState.getSyncEncryptionStatus(),
            getSyncEncryptionMaterial: () => encryptionState.getSyncEncryptionMaterial(),
        },
    }, channels) : null;
    const syncFetch = createDeadlineFetch((input, init) => fetch(input, init));
    const service = createMobileSyncService<MobileFileSyncLease>({
        storage,
        getSecureConfigValue: (key) => secureConfig.getSecureConfigValue(key),
        network: {
            getState: async () => bindings.networkState(),
            subscribe: (listener) => {
                networkListeners.add(listener);
                return { remove: () => { networkListeners.delete(listener); } };
            },
        },
        localData: {
            getData: (options) => bindings.localData().getData(options),
            saveData: (data, options) => bindings.localData().saveData(data, options),
            readTokenOf: (data) => bindings.localData().readTokenOf(data),
            prepareSave: (data) => bindings.localData().prepareSaveRows(data),
        },

        sliceYield: () => new Promise<void>((resolve) => { setTimeout(resolve, 0); }),
        log: {
            info: (message, context) => logLine('info', message, context),
            warn: (message, context) => logLine('warn', message, context),
            syncError: (error, context) => logError(error, { scope: 'sync', url: context.url, extra: { backend: context.backend, step: context.step } }),
            sanitize: (message) => sanitizeLogMessage(message),
        },

        externalCalendars: {
            load: async () => {
                let parsed: ExternalCalendar[] = [];
                try {
                    const raw = await keyValue.get(EXTERNAL_CALENDARS_KEY);
                    parsed = raw ? JSON.parse(raw) as ExternalCalendar[] : [];
                } catch {
                    parsed = [];
                }
                return (Array.isArray(parsed) ? parsed : [])
                    .filter((c) => c && typeof c.url === 'string')
                    .map((c) => ({
                        id: c.id || generateUUID(),
                        name: (c.name || 'Calendar').trim() || 'Calendar',
                        url: c.url.trim(),
                        enabled: c.enabled !== false,
                        color: normalizeExternalCalendarColor(c.color),
                        ...(Array.isArray(c.areaIds) ? { areaIds: c.areaIds } : {}),
                    }))
                    .filter((c) => c.url.length > 0);
            },
            save: async (calendars) => {
                const sanitized = calendars
                    .map((c) => ({
                        id: c.id || generateUUID(),
                        name: (c.name || 'Calendar').trim() || 'Calendar',
                        url: (c.url || '').trim(),
                        enabled: c.enabled !== false,
                        color: normalizeExternalCalendarColor(c.color),
                        ...(Array.isArray(c.areaIds) ? { areaIds: c.areaIds } : {}),
                    }))
                    .filter((c) => c.url.length > 0);
                await keyValue.set(EXTERNAL_CALENDARS_KEY, JSON.stringify(sanitized));
            },
        },
        fetch: syncFetch.fetch,
        crypto,
        encryption: {
            flushSyncEncryptionLocalState: () => encryptionState.flushSyncEncryptionLocalState(),
            getSyncEncryptionStatus: () => encryptionState.getSyncEncryptionStatus(),
            getSyncEncryptionMaterial: () => encryptionState.getSyncEncryptionMaterial(),
            isSyncEncryptionBlocked: (scope) => encryptionState.isSyncEncryptionBlocked(scope),
            isSyncEncryptionPostureUnestablished: (scope, completed) => encryptionState.isSyncEncryptionPostureUnestablished(scope, completed),
            loadSyncEncryptionLocalState: () => encryptionState.loadSyncEncryptionLocalState(),
            logSyncEncryptionEvent: (event, extra, options) => encryptionState.logSyncEncryptionEvent(event, extra, options),
            syncEncryptionLocalState: encryptionState.syncEncryptionLocalState,
        },
        fileSync: safPort ? {
            readVersioned: (path, options) => noteFileSync(path, () => fileSync.readSyncFileVersioned(path, options)),
            write: (path, data, options) => noteFileSync(path, () => fileSync.writeSyncFile(path, data, options)),
            resolveUri: (uri, options) => fileSync.resolveSyncFileUri(uri, options),
            acquireLease: (path) => noteFileSync(path, () => leases.acquire(path), true),
            revalidateLease: (lease) => noteFileSync('', () => leases.revalidate(lease as MobileFileSyncLease)),
            releaseLease: (lease) => leases.release(lease as MobileFileSyncLease),
        } : {
            readVersioned: unavailable('File sync'),
            write: unavailable('File sync'),
            resolveUri: unavailable('File sync'),
            acquireLease: unavailable('File sync'),
            revalidateLease: unavailable('File sync'),
            releaseLease: async () => undefined,
        },
        attachments: attachments ? attachments.syncPort : {
            syncCloud: async () => null,
            syncFile: async () => null,
            cleanupTempFiles: async () => undefined,
            hasCompletedPresenceReconciliation: async () => false,
            hasPendingWork: async () => false,
            runCleanup: async ({ appData }) => ({ appData, shouldInvalidateFastSyncState: false }),
        },
    });

    let configured = false;
    let cycles = 0;
    let synced = 0;
    let failed = 0;

    let contentRevision = 0;
    const storeReferences = (): unknown[] => {
        const store = useTaskStore.getState();
        return [store._allTasks, store._allProjects, store._allSections, store._allAreas, store._allPeople, store.settings,
            store.lastDataChangeAt];
    };
    let lastEvent = '';
    let fatalCleanupError: NativeAttachmentCleanupUnconfirmedError | null = null;

    let localChangePending = false;
    const badge = (): SyncBadgeState => {
        const settings = useTaskStore.getState().settings;
        return resolveSyncBadgeState({
            configured,
            activityState: service.getMobileSyncActivityState(),
            pendingRemoteWriteAt: settings.pendingRemoteWriteAt,
            lastSyncStatus: settings.lastSyncStatus,
            lastSyncAt: settings.lastSyncAt,
            localChangePending,
        });
    };
    const badgeView = () => {
        const current = badge();
        const view = getSettingsSyncBadge(current, bindings.translate, themeDescriptor(useTaskStore.getState().settings.theme)?.statusPreset);
        return { state: current, color: view?.color ?? null, accessibilityLabel: view?.accessibilityLabel ?? null, icon: view?.icon ?? null };
    };
    const state = () => {
        const current = badge();

        return { type: 'sync', badge: current, color: current === 'hidden' ? null : einkSafeColor(SETTINGS_SYNC_BADGE_COLORS[current], themeDescriptor(useTaskStore.getState().settings.theme)?.statusPreset), cycles,
            contentRevision, active: service.getMobileSyncActivityState() === 'syncing', synced, failed };
    };
    const emitState = () => {
        if (fatalCleanupError) return;
        const event = state();
        const text = JSON.stringify(event);
        if (text === lastEvent) return;
        lastEvent = text;
        bindings.trace(`Native Android sync state badge=${event.badge} cycles=${event.cycles}`);
        bindings.emit(event);
    };

    const refreshConfigured = async () => {
        if (fatalCleanupError) return;
        try {
            const nextConfigured = (await service.getMobileSyncConfigurationStatus()).configured;
            if (fatalCleanupError) return;
            configured = nextConfigured;
        } catch (error) {
            if (fatalCleanupError || error instanceof NativeAttachmentCleanupUnconfirmedError) return;
            configured = false;
        }
        emitState();
    };

    const performSync: NativeSyncSettingsHost['performSync'] = async (syncPathOverride, options) => {
        if (fatalCleanupError) throw fatalCleanupError;
        const earlier = fileCycle;
        const contentBefore = storeReferences();
        let succeeded = false;
        let requeued = false;
        try {
            const answer = await service.performMobileSync(syncPathOverride, options);
            if (fatalCleanupError) throw fatalCleanupError;
            succeeded = answer.success;
            requeued = answer.skipped === 'requeued';
            if (succeeded && (!answer.skipped || answer.skipped === 'unchanged')) synced += 1;
            if (!succeeded && !requeued) failed += 1;
            return answer;
        } catch (error) {
            if (error instanceof NativeAttachmentCleanupUnconfirmedError) fatalCleanupError = error;
            throw error;
        } finally {
            const ended = !requeued && fileCycle !== earlier ? takeFileCycle() : null;
            if (ended) {
                const encrypted = (await encryptionState.getSyncEncryptionStatus().catch(() => null))?.state === 'enabled';
                await logLine('info', 'Native Android File Sync cycle', { scope: 'sync', extra: {
                    releaseCheck: 'v1.3.8/native-file-sync', outcome: ended.outcome ?? (succeeded ? 'synced' : 'failed'),
                    provider: ended.provider, encrypted: encrypted ? 'yes' : 'no', retained: ended.retained,
                } });
            }
            if (!fatalCleanupError) {
                const contentAfter = storeReferences();
                if (contentAfter.some((reference, index) => reference !== contentBefore[index])) contentRevision += 1;
                cycles += 1;
                void refreshConfigured();
            }
        }
    };

    const backgroundSyncWanted = async () => {
        const { backend, configured } = await service.getMobileSyncConfigurationStatus();
        return shouldScheduleMobileBackgroundSync({ schedulerAvailable: true, configured, backend });
    };
    const reconcileBackgroundSync = async () => {
        if (fatalCleanupError) throw fatalCleanupError;
        void refreshConfigured();
        const on = await backgroundSyncWanted();
        if (fatalCleanupError) throw fatalCleanupError;

        bindings.scheduleBackgroundSync(on);
        bindings.trace(`Native Android background sync schedule=${on ? 'on' : 'off'}`);
    };
    const appStateListeners = new Set<(state: string) => void>();

    let imported = 0;

    const runner = createMobileBackgroundSyncRunner({
        storage,
        log: { info: (message, context) => logLine('info', message, context), warn: (message, context) => logLine('warn', message, context) },
        sync: {
            getConfigurationStatus: () => service.getMobileSyncConfigurationStatus(),
            performSync: () => performSync(undefined, { background: true }),

            abort: () => service.abortMobileSync('deadline'),
            setRequestDeadline: syncFetch.setDeadline,
        },
        flushPendingSave: () => flushPendingSave(),

        drainPendingCaptures: async () => {
            const count = imported;
            imported = 0;
            return count;
        },

        quiesceStorage: () => flushPendingSave(),
        timersPaused: () => false,
        deadlineMs: () => MOBILE_BACKGROUND_SYNC_DEADLINE_MS,
        onAppStateChange: (listener) => {
            appStateListeners.add(listener);
            return { remove: () => { appStateListeners.delete(listener); } };
        },
    });

    const settingsHost: NativeSyncSettingsHost = {
        storage: {
            multiGet: (keys) => keyValue.multiGet(keys),
            setItem: (key, value) => keyValue.set(key, value),
            multiSet: (entries) => keyValue.multiSet(entries),
            removeItem: (key) => keyValue.remove(key),
        },
        secrets: {
            get: (key) => secureConfig.getSecureConfigValue(key),
            set: (key, value) => secureConfig.setSecureConfigValue(key, value),
            delete: (key) => secureConfig.deleteSecureConfigValue(key),
        },
        performSync,

        answersMissingFilesQuestion: true,

        ...(documentCall ? {
            pickSyncFolder: async () => {
                const pick = (await documentCall({ op: 'takePick' })).value as { treeUri?: string } | null;
                if (!pick) return null;
                try {
                    if (!pick.treeUri) throw new Error('Android did not keep access to the selected folder');
                    const picked = await fileSync.prepareSafSyncFolder(pick.treeUri);
                    return picked.__fileUri ? { uri: picked.__fileUri } : null;
                } catch (error) {
                    void logError(error, { scope: 'sync', extra: { operation: 'import', message: 'Failed to import data from folder' } });
                    throw error;
                }
            },
        } : {}),
        ...(bindings.listRecoverySnapshots ? { listRecoverySnapshots: bindings.listRecoverySnapshots } : {}),
        reportEncryptionProgress: (progress) => {
            const bridge = (globalThis as { __mindwtrNative?: { syncProgress?: (json: string) => unknown } }).__mindwtrNative;
            if (typeof bridge?.syncProgress === 'function') bridge.syncProgress(JSON.stringify(progress));
        },
        clearSyncConfigCache: () => service.clearMobileSyncConfigCache(),
        reconcileBackgroundSync,
        encryption: {
            getStatus: () => encryptionState.getSyncEncryptionStatus(),
            getIncompleteTransition: () => encryptionState.getIncompleteSyncEncryptionTransition(),
            transitions: {
                enable: (passphrase, options) => transitions.enableSyncEncryption(passphrase, options).then(() => undefined),
                upgrade: (passphrase, options) => transitions.upgradeSyncEncryption(passphrase, options).then(() => undefined),
                change: (current, next, options) => transitions.changeSyncEncryptionPassphrase(current, next, options).then(() => undefined),
                disable: (options) => transitions.disableSyncEncryption(options).then(() => undefined),
                provide: (passphrase) => transitions.provideSyncEncryptionPassphrase(passphrase),
                decline: () => transitions.declineSyncEncryptionPassphrase(),
                abandon: () => transitions.abandonSyncEncryptionTransition(),
                recheck: () => transitions.recheckPartlyEncryptedLocation(),
                randomBytes: (length) => crypto.randomBytes(length),
            },
            isBackendPending: () => transitions.isSyncEncryptionBackendPending(),
        },
        log: {
            info: (message, context) => logLine('info', message, context),
            error: (error) => { void logError(error, { scope: 'settings' }); },
        },
    };

    let triggers: MobileSyncTriggers | null = null;
    let online: boolean | null = null;

    const showSyncIssue = (classification: string) => {
        const t = bindings.translate;
        const key = ({
            auth: 'settings.syncFailureAuth',
            permission: 'settings.syncFailurePermission',
            rateLimited: 'settings.syncFailureRateLimited',
            misconfigured: 'settings.syncFailureMisconfigured',
            conflict: 'settings.syncFailureConflict',
            encryptionState: 'settings.syncEncryptionStateUnavailable',
            encryption: 'settings.syncFailureEncryption',
            fileLockUnavailable: 'settings.syncFileLockUnavailable',
        } as Record<string, string>)[classification] ?? 'settings.syncFailureGeneric';
        bindings.emit({ type: 'toast', title: t('settings.syncBadgeWarning'), message: t(key), tone: 'warning', durationMs: 5200, action: t('common.open'), open: 'sync' });
    };

    const pullSync = async () => {
        const outcome = await runManualPullSync({
            getConfigurationStatus: () => service.getMobileSyncConfigurationStatus(),
            getActivityState: () => service.getMobileSyncActivityState(),
            performSync: () => performSync(undefined, { manual: true }),
            isLikelyOfflineSyncError,
            getSyncConflictCount,
            t: bindings.translate,
        });
        await logLine('info', 'Native Android pull to sync', { scope: 'sync', force: true, extra: {
            releaseCheck: 'v1.3.8/native-pull-sync', outcome: outcome.indicator, toast: outcome.toast ? 'yes' : 'no',
        } });
        return outcome;
    };

    return {
        encryptionState,
        encryptionService: transitions,
        settingsHost,
        pullSync,
        attachmentsHost: attachments?.contractHost ?? null,
        prepareAttachmentAvailableDetailed: attachments?.prepareAttachmentAvailableDetailed ?? null,

        state,
        badgeView,

        selectedBackend: () => service.getMobileSelectedSyncBackend(),

        waitForSyncIdle: () => service.waitForMobileSyncIdle(),

        start(appState: string) {
            if (triggers) return state();
            triggers = createMobileSyncTriggers({
                initialAppState: appState,
                performSync: () => {
                    bindings.trace('Native Android sync automatic cycle');
                    return performSync(undefined, {});
                },
                abortSync: () => service.abortMobileSync(),
                flushPendingSave: () => flushPendingSave(),
                reconcileBackgroundSync: () => { void reconcileBackgroundSync().catch((error) => logError(error, { scope: 'sync' })); },
                readStoredBackend: () => keyValue.get(SYNC_BACKEND_KEY),
                resolveSupportedBackend: (raw) => resolveBackend(raw),
                getSyncChangeFingerprint: () => getInMemorySyncChangeFingerprint(),
                getPendingRemoteWriteRetryAt: () => useTaskStore.getState().settings.pendingRemoteWriteRetryAt,
                isLikelyOfflineSyncError: (error) => isLikelyOfflineSyncError(error),
                classifySyncFailure: (error) => classifySyncFailure(error),
                reportError: (error) => { void logError(error, { scope: 'app' }); },
                logWarn: (message, context) => logLine('warn', message, context),
                logInfo: (message, context) => logLine('info', message, context),
                onLocalChangePendingChange: (pending) => {
                    localChangePending = pending;
                    emitState();
                },
                showSyncIssue,
            });
            const active = triggers;
            active.start();
            useTaskStore.subscribe(nameNotifyListener('auto-sync-trigger', (current, previous) => {
                active.handleStoreChange(current, previous);
                const settings = current.settings;
                const before = previous.settings;
                if (settings?.lastSyncAt !== before?.lastSyncAt || settings?.lastSyncStatus !== before?.lastSyncStatus
                    || settings?.pendingRemoteWriteAt !== before?.pendingRemoteWriteAt) void refreshConfigured();
            }));
            service.subscribeMobileSyncActivityState(() => emitState());
            active.requestSync(0);
            void refreshConfigured();
            return state();
        },

        appState(next: string) {
            triggers?.handleAppStateChange(next);
            for (const listener of Array.from(appStateListeners)) listener(next);
            return state();
        },

        async backgroundSync(trigger: MobileBackgroundSyncTrigger, stored: number) {
            imported += stored;
            if (trigger === 'capture') await runner.runCapture();
            else await runner.run('scheduled');
            return { schedule: await backgroundSyncWanted() };
        },

        network(next: MobileSyncNetworkState) {
            for (const listener of Array.from(networkListeners)) {
                try { listener(next); } catch (error) { void logError(error, { scope: 'sync' }); }
            }
            const now = next.isConnected !== false && next.isInternetReachable !== false;
            if (online === false && now) triggers?.requestSync();
            online = now;
            return state();
        },
    };
};

export type NativeSync = ReturnType<typeof createNativeSync>;

