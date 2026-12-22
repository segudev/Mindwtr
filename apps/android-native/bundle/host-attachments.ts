import { createMobileAttachmentAvailability } from '../../../packages/core/src/mobile-attachment-availability';

import type { MobileAttachmentCommonHost } from '../../../packages/core/src/mobile-attachment-common';

import {
    CLOUD_ALLOW_INSECURE_HTTP_KEY, CLOUD_PROVIDER_KEY, CLOUD_URL_KEY,
    SYNC_BACKEND_KEY, SYNC_PATH_KEY,
} from '../../../packages/core/src/sync-storage-keys';
import {
    createMobileAttachmentBackends,
    createMobileAttachmentCommon,
    createMobileAttachmentFiles,
    createMobileAttachmentInstaller,
    getCloudBaseUrl,
    runMobileAttachmentCleanup,
    setSha256HexProvider,
    type MobileAttachmentFileInfo,
    type MobileAttachmentFileSystemPort,
    type MobileFileSyncSafPort,
    type MobileSyncAttachmentsPort,
    type MobileSyncEncryptionPort,
    type MobileSyncLogPort,
    type NativeAttachmentFileInstaller,
    type NativeAttachmentsHost,
    type SyncCryptoPrimitives,
    type SyncKeyValueStoragePort,
} from '@mindwtr/core';

type FileCall = (request: Record<string, unknown>, bytes?: Uint8Array) => Promise<unknown>;

export type NativeAttachmentBindings = {
    storage: SyncKeyValueStoragePort;
    getSecureConfigValue: (key: string) => Promise<string | null>;
    log: Pick<MobileSyncLogPort, 'info' | 'warn' | 'sanitize'>;

    crypto: SyncCryptoPrimitives;
    encryption: Pick<MobileSyncEncryptionPort, 'logSyncEncryptionEvent' | 'getSyncEncryptionMaterial' | 'getSyncEncryptionStatus'>;
    fetch?: typeof fetch;
    maxCloudBufferedUploadBytes?: number;
    saf?: MobileFileSyncSafPort | null;
};

declare const globalThis: Record<string, unknown>;

const unavailable = (what: string) => async (): Promise<never> => {
    throw new Error(`${what} is not available on this build yet`);
};

export type NativeFileChannels = {
    files: FileCall;
    installer: FileCall;
    directories: { document: string; cache: string };

    deleteNow: (uri: string) => void;
};

const NATIVE_ERROR = '!MindwtrNativeError:';

export const nativeFileChannels = (): NativeFileChannels | null => {
    const files = globalThis.__mindwtrFileCall as FileCall | undefined;
    const installer = globalThis.__mindwtrInstallerCall as FileCall | undefined;
    const bridge = globalThis.__mindwtrNative as { fileDirectories?: () => string; fileDeleteNow?: (uri: string) => unknown } | undefined;
    if (!files || !installer || typeof bridge?.fileDirectories !== 'function' || typeof bridge.fileDeleteNow !== 'function') return null;
    const text = bridge.fileDirectories();
    if (text.startsWith(NATIVE_ERROR)) throw new Error(text.slice(NATIVE_ERROR.length));
    const deleteNow = (uri: string) => {
        const answer = bridge.fileDeleteNow!(uri);
        if (typeof answer === 'string' && answer.startsWith(NATIVE_ERROR)) throw new Error(answer.slice(NATIVE_ERROR.length));
    };
    return { files, installer, directories: JSON.parse(text) as { document: string; cache: string }, deleteNow };
};

const bindNativeAttachmentFiles = (bindings: NativeAttachmentBindings, channels: NativeFileChannels,
    options: { installSha256Provider?: boolean; preparePlaintextDownload?: MobileAttachmentCommonHost['preparePlaintextDownload']; } = {}) => {
    const call = channels.files;
    const { directories } = channels;

    const fs: MobileAttachmentFileSystemPort = {
        documentDirectory: () => directories.document,
        cacheDirectory: () => directories.cache,
        getInfo: async (uri) => await call({ op: 'getInfo', uri }) as MobileAttachmentFileInfo,
        makeDirectory: async (uri) => { await call({ op: 'makeDirectory', uri }); },
        readDirectory: async (uri) => await call({ op: 'readDirectory', uri }) as string[],
        readBytes: async (uri) => await call({ op: 'readBytes', uri }) as Uint8Array,
        readBytesRange: async (uri, position, length) => await call({ op: 'readBytesRange', uri, position, length }) as Uint8Array,
        writeBytes: async (uri, bytes) => { await call({ op: 'writeBytes', uri }, bytes); },
        copy: async (from, to) => { await call({ op: 'copy', uri: from, to }); },
        move: async (from, to) => { await call({ op: 'move', uri: from, to }); },

        delete: async (uri) => {
            if (uri.startsWith('content://') && bindings.saf) await bindings.saf.delete(uri);
            else await call({ op: 'delete', uri });
        },

        deleteUnlessKept: async (uri, keep) => {
            await call({ op: 'barrier' });
            if (keep()) return false;
            channels.deleteNow(uri);

            await call({ op: 'syncParent', uri }).catch(() => undefined);
            return true;
        },

        saf: () => {
            const saf = bindings.saf;
            if (!saf) return null;
            return {
                readDirectory: async (uri) => (await saf.listChildren(uri)).map((entry) => entry.uri),
                listChildren: (uri) => saf.listChildren(uri),
                stat: (uri) => saf.stat(uri),
                makeDirectory: async (parentUri, name) => {
                    if (!saf.makeDirectory) throw new Error('SAF folders cannot be created on this host');
                    return saf.makeDirectory(parentUri, name);
                },
                createFile: (parentUri, name, mimeType) => saf.createFile(parentUri, name, mimeType),
                writeBytes: (uri, bytes) => saf.writeBytes(uri, bytes),
            };
        },

        sha256: async (uri) => await call({ op: 'sha256File', uri }) as string,
    };

    const files = createMobileAttachmentFiles({
        fs,
        storage: bindings.storage,
        getSecureConfigValue: (key) => bindings.getSecureConfigValue(key),
        log: bindings.log,
        fetch: bindings.fetch ?? ((input, init) => fetch(input, init)),
    });

    const fileSync = unavailable('File sync');
    const nativeInstaller: NativeAttachmentFileInstaller = {
        installAsync: (stagedPath, targetPath, expected, expectedDownloadSha256) =>
            channels.installer({ op: 'install', staged: stagedPath, target: targetPath, expected, expectedDownloadSha256 }),
        hashAsync: (path) => channels.installer({ op: 'hash', path }),
        publishImmutableAsync: fileSync,
        prepareImmutableStageAsync: fileSync,
        snapshotImmutableStageAsync: fileSync,
        cleanupImmutableStageAsync: fileSync,
    };
    const installer = createMobileAttachmentInstaller({
        loadNativeModule: () => nativeInstaller,
        storage: bindings.storage,
        log: { info: (message, context) => bindings.log.info(message, context) },
    });

    const common = createMobileAttachmentCommon({
        fs,
        files,
        crypto: bindings.crypto,
        encryption: { logSyncEncryptionEvent: (event, extra, options) => bindings.encryption.logSyncEncryptionEvent(event, extra, options), getSyncEncryptionStatus: () => bindings.encryption.getSyncEncryptionStatus() },
        installer: { installAttachmentFileGeneration: (...args) => installer.installAttachmentFileGeneration(...args) },

        installerMayBeMissing: () => false,

        timersPaused: () => false,

        uploads: { createUploadTask: () => null },
        ...(options.preparePlaintextDownload ? { preparePlaintextDownload: options.preparePlaintextDownload } : {}),
    });

    const availability = createMobileAttachmentAvailability({
        files,
        common,
        storage: { getItem: (key) => bindings.storage.getItem(key) },
        encryption: { getSyncEncryptionMaterial: () => bindings.encryption.getSyncEncryptionMaterial() },
    });

    const contractHost: NativeAttachmentsHost = {
        persistAttachmentLocally: (attachment) => files.persistAttachmentLocally(attachment),
        ensureAttachmentAvailableDetailed: (attachment) => availability.ensureAttachmentAvailableDetailed(attachment),
        deleteManagedAttachmentFile: (attachment, options) => files.deleteManagedAttachmentFile(attachment, options),

        persistAttachmentLocallyDetailed: (attachment) => files.persistAttachmentLocallyDetailed(attachment),
        canUploadAttachmentFrom: (uri) => files.canUploadAttachmentFrom(uri),
        getLocalAttachmentPresence: (uri) => files.getLocalAttachmentPresence(uri),
    };

    if (options.installSha256Provider !== false) setSha256HexProvider(async (bytes) => await call({ op: 'sha256' }, bytes) as string);
    return { fs, files, common, installer, contractHost, availability };
};

export const createNativeAttachments = (bindings: NativeAttachmentBindings, channels: NativeFileChannels) => {
    const { fs, files, common, installer, contractHost, availability } = bindNativeAttachmentFiles(bindings, channels, {

        preparePlaintextDownload: unavailable('Existing attachment preparation download'),
    });

    const backends = createMobileAttachmentBackends({
        fs,
        files,
        common,
        installer,
        log: { sanitize: (message) => bindings.log.sanitize(message) },
        maxCloudBufferedUploadBytes: bindings.maxCloudBufferedUploadBytes,
    });

    const syncPort: MobileSyncAttachmentsPort = {
        syncCloud: (data, config, options) => backends.syncCloudAttachments(data, config, getCloudBaseUrl(config.url), options),
        syncFile: (data, syncPath, signal, options) => backends.syncFileAttachments(data, syncPath, signal, options),
        cleanupTempFiles: (data) => files.cleanupAttachmentTempFiles(data),
        hasCompletedPresenceReconciliation: () => files.hasCompletedAttachmentPresenceReconciliation(),
        hasPendingWork: (data, options) => files.hasPendingAttachmentSyncWork(data, options),
        runCleanup: (options) => runMobileAttachmentCleanup(options, { fs }),
    };

    return { contractHost, syncPort, prepareAttachmentAvailableDetailed: availability.prepareAttachmentAvailableDetailed };
};

const LOCAL_UNAVAILABLE = 'Local attachment capability is not available on this host';
class LocalAttachmentUnavailableError extends Error {
    constructor() { super(LOCAL_UNAVAILABLE); }
}
const refuseLocal = async (): Promise<never> => { throw new LocalAttachmentUnavailableError(); };
const LOCAL_CONFIG_READS = new Set<string>([
    SYNC_BACKEND_KEY, SYNC_PATH_KEY, CLOUD_PROVIDER_KEY, CLOUD_URL_KEY,
    CLOUD_ALLOW_INSECURE_HTTP_KEY,
]);

export const createNativeLocalAttachmentConfiguration = (): NativeAttachmentBindings => ({
    storage: {
        getItem: async (name) => {
            if (!LOCAL_CONFIG_READS.has(name)) return refuseLocal();
            return null;
        },
        setItem: refuseLocal,
        removeItem: refuseLocal,
    },
    getSecureConfigValue: refuseLocal,

    log: { info: () => {}, warn: () => {}, sanitize: () => LOCAL_UNAVAILABLE },
    crypto: {
        argon2id: refuseLocal, aesGcmSeal: refuseLocal, aesGcmOpen: refuseLocal,
        randomBytes: () => { throw new LocalAttachmentUnavailableError(); },
    },
    encryption: {
        getSyncEncryptionMaterial: refuseLocal,
        getSyncEncryptionStatus: refuseLocal,
        logSyncEncryptionEvent: () => { throw new LocalAttachmentUnavailableError(); },
    },
    fetch: refuseLocal,
});

export const createNativeLocalAttachments = (channels: NativeFileChannels) => {
    const { contractHost } = bindNativeAttachmentFiles(createNativeLocalAttachmentConfiguration(), channels);
    const localHost: NativeAttachmentsHost = {
        ...contractHost,
        ensureAttachmentAvailableDetailed: async (attachment) => {
            try { return await contractHost.ensureAttachmentAvailableDetailed(attachment); }
            catch (error) {

                if (error instanceof LocalAttachmentUnavailableError) return { status: 'unavailable' };
                throw error;
            }
        },
    };
    return { contractHost: localHost };
};

export const createNativeLocalAttachmentsForHost = () => {
    return null;
};
