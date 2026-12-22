import { createMobileAttachmentAvailability } from '../../../packages/core/src/mobile-attachment-availability';

import type { MobileAttachmentCommonHost } from '../../../packages/core/src/mobile-attachment-common';

import { encryptedSyncArtifactByteLength } from '../../../packages/core/src/sync-crypto';

import type { MobileAttachmentCleanupHost } from '../../../packages/core/src/mobile-attachment-cleanup';
import {
    CLOUD_ALLOW_INSECURE_HTTP_KEY, CLOUD_PROVIDER_KEY, CLOUD_URL_KEY,
    SYNC_BACKEND_KEY, SYNC_PATH_BOOKMARK_KEY, SYNC_PATH_KEY,
    WEBDAV_ALLOW_INSECURE_HTTP_KEY, WEBDAV_ALLOW_WEAK_FINGERPRINT_KEY, WEBDAV_URL_KEY, WEBDAV_USERNAME_KEY,
} from '../../../packages/core/src/sync-storage-keys';
import {
    createMobileAttachmentBackends,
    createMobileAttachmentCommon,
    createMobileAttachmentFiles,
    createMobileAttachmentInstaller,
    createMobileCloudKitAttachmentSync,
    getBaseSyncUrl,
    getCloudBaseUrl,
    runMobileAttachmentCleanup,
    setSha256HexProvider,
    type MobileAttachmentFileInfo,
    type MobileCloudKitAttachmentAssetPort,
    type MobileAttachmentFileSystemPort,
    type MobileFileSyncSafPort,
    type MobileSyncAttachmentsPort,
    type MobileSyncEncryptionPort,
    type MobileSyncLogPort,
    type MobileSyncDropboxAuthPort,
    type NativeAttachmentFileInstaller,
    type NativeAttachmentsHost,
    type SyncCryptoPrimitives,
    type SyncKeyValueStoragePort,
} from '@mindwtr/core';

type FileCall = (request: Record<string, unknown>, bytes?: Uint8Array) => Promise<unknown>;

export type NativeAttachmentBindings = {
    cloudKit?: MobileCloudKitAttachmentAssetPort;
    storage: SyncKeyValueStoragePort;
    getSecureConfigValue: (key: string) => Promise<string | null>;
    log: Pick<MobileSyncLogPort, 'info' | 'warn' | 'sanitize'>;

    crypto: SyncCryptoPrimitives;
    encryption: Pick<MobileSyncEncryptionPort, 'logSyncEncryptionEvent' | 'getSyncEncryptionMaterial' | 'getSyncEncryptionStatus'>;
    fetch?: typeof fetch;
    dropboxAuth?: Pick<MobileSyncDropboxAuthPort, 'getValidAccessToken' | 'forceRefreshAccessToken'>;
    getDropboxClientId?: () => Promise<string>;
    maxDropboxBufferedUploadBytes?: number;
    maxWebdavBufferedUploadBytes?: number;
    maxCloudBufferedUploadBytes?: number;
    retireLocalAttachment?: MobileAttachmentCleanupHost['retireLocalAttachment'];
    fileSync?: NativeFileSyncAttachments;
    saf?: MobileFileSyncSafPort | null;
};

export type NativeFileSyncAttachments = {
    channels(local: NativeFileChannels): NativeFileChannels;
    immutable: Pick<NativeAttachmentFileInstaller, 'publishImmutableAsync' | 'prepareImmutableStageAsync' | 'snapshotImmutableStageAsync' | 'cleanupImmutableStageAsync'>;
    drainCounts(): { published: number; downloaded: number };
};

const FILE_SYNC_FOLDER_TRANSFER_BYTES = 8 * 1024 * 1024;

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
    options: { installSha256Provider?: boolean; preparePlaintextDownload?: MobileAttachmentCommonHost['preparePlaintextDownload']; selectedDropboxDownload?: { fetcher: typeof fetch };
        immutable?: NativeFileSyncAttachments['immutable'] } = {}) => {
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
        dropboxAuth: bindings.dropboxAuth ?? { getValidAccessToken: unavailable('Dropbox'), forceRefreshAccessToken: unavailable('Dropbox') },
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
        ...options.immutable,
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
        ...(options.selectedDropboxDownload ? { selectedDropboxDownload: options.selectedDropboxDownload } : {}),
        ...(bindings.cloudKit ? { cloudKit: bindings.cloudKit } : {}),
        files,
        common,
        storage: { getItem: (key) => bindings.storage.getItem(key) },
        encryption: { getSyncEncryptionMaterial: () => bindings.encryption.getSyncEncryptionMaterial() },

        getDropboxClientId: bindings.getDropboxClientId ?? (async () => ''),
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
        maxWebdavBufferedUploadBytes: bindings.maxWebdavBufferedUploadBytes,
        maxCloudBufferedUploadBytes: bindings.maxCloudBufferedUploadBytes,
        maxDropboxBufferedUploadBytes: bindings.maxDropboxBufferedUploadBytes,
        boundedWebdavResponses: true,
    });

    const syncPort: MobileSyncAttachmentsPort = {
        syncWebdav: (data, config, signal, options) => backends.syncWebdavAttachments(data, config, getBaseSyncUrl(config.url), signal, options),
        syncCloud: (data, config, options) => backends.syncCloudAttachments(data, config, getCloudBaseUrl(config.url), options),
        syncDropbox: (data, clientId, fetcher, options) => backends.syncDropboxAttachments(data, clientId, fetcher, options),
        syncFile: bindings.fileSync ? createNativeFileSyncAttachmentPass(bindings, bindings.fileSync, channels)
            : (data, syncPath, signal, options) => backends.syncFileAttachments(data, syncPath, signal, options),
        cleanupTempFiles: (data) => files.cleanupAttachmentTempFiles(data),
        clearDownloadBackoff: () => files.clearWebdavDownloadBackoffs(),
        hasCompletedPresenceReconciliation: () => files.hasCompletedAttachmentPresenceReconciliation(),
        hasPendingWork: (data, options) => files.hasPendingAttachmentSyncWork(data, options),
        runCleanup: (options) => runMobileAttachmentCleanup(options, { fs, retireLocalAttachment: bindings.retireLocalAttachment }),
    };

    return { contractHost, syncPort, prepareAttachmentAvailableDetailed: availability.prepareAttachmentAvailableDetailed,
        syncCloudKitAttachments: bindings.cloudKit
            ? createMobileCloudKitAttachmentSync({ files, common, cloudKit: bindings.cloudKit }) : undefined };
};

const createNativeFileSyncAttachmentPass = (bindings: NativeAttachmentBindings, folder: NativeFileSyncAttachments,
    channels: NativeFileChannels): MobileSyncAttachmentsPort['syncFile'] => {
    const { fs, files, common, installer } = bindNativeAttachmentFiles(bindings, folder.channels(channels), {
        installSha256Provider: false,
        preparePlaintextDownload: unavailable('Existing attachment preparation download'),
        immutable: folder.immutable,
    });
    const backends = createMobileAttachmentBackends({
        fs, files, common, installer,
        log: { sanitize: (message) => bindings.log.sanitize(message) },
        eagerFileSyncDownloads: true,
        core: { maxFileSyncBufferedPlaintextBytes: () => FILE_SYNC_FOLDER_TRANSFER_BYTES - encryptedSyncArtifactByteLength(0) },
    });
    return async (data, syncPath, signal, options) => {
        folder.drainCounts();
        const result = await backends.syncFileAttachments(data, syncPath, signal, options);
        const counts = folder.drainCounts();
        try {
            await bindings.log.info('Native iOS File Sync attachment pass completed', { scope: 'sync', extra: {
                releaseCheck: 'v1.3.9/ios-file-sync-attachments', phase: options.phase ?? 'full', outcome: result ? 'updated' : 'unchanged',
                published: String(counts.published), downloaded: String(counts.downloaded),
            } });
        } catch { return result; }
        return result;
    };
};

const LOCAL_UNAVAILABLE = 'Local attachment capability is not available on this host';
class LocalAttachmentUnavailableError extends Error {
    constructor() { super(LOCAL_UNAVAILABLE); }
}
const refuseLocal = async (): Promise<never> => { throw new LocalAttachmentUnavailableError(); };
const LOCAL_CONFIG_READS = new Set<string>([
    SYNC_BACKEND_KEY, SYNC_PATH_KEY, SYNC_PATH_BOOKMARK_KEY, CLOUD_PROVIDER_KEY, CLOUD_URL_KEY,
    CLOUD_ALLOW_INSECURE_HTTP_KEY, WEBDAV_URL_KEY, WEBDAV_USERNAME_KEY,
    WEBDAV_ALLOW_INSECURE_HTTP_KEY, WEBDAV_ALLOW_WEAK_FINGERPRINT_KEY,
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
    dropboxAuth: { getValidAccessToken: refuseLocal, forceRefreshAccessToken: refuseLocal },
    getDropboxClientId: refuseLocal,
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
