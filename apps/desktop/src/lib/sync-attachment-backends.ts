import {
    type AppData,
    ATTACHMENT_UPLOAD_REFUSAL_MAX_ATTEMPTS,
    clearAttachmentUploadGiveUps,
    createAttachmentUploadFailureLedger,
    type UploadFailureOutcome,
    type Attachment,
    type SyncRunAttachmentHelpers,
    MAX_DOWNLOAD_BYTES,
    MAX_FILE_SYNC_BUFFERED_PLAINTEXT_BYTES,
    ResponseTooLargeError,
    applyAttachmentPatches,
    createAttachmentDownloadBackoff,
    buildFileSyncGenerationCloudKey,
    cloudAttachmentExists,
    cloudGetFile,
    cloudPutFile,
    computeSha256Hex,
    isAttachmentPresenceRepairCandidate,
    repairMissingRemoteAttachments,
    getErrorStatus,
    isAttachmentUploadAdmissionError,
    isBlockedAttachmentContentRefusal,
    handleRemoteAttachmentNotFound,
    validateAttachmentForUpload,
    withRetry,
} from '@mindwtr/core';

import {
    collectAttachmentsById,
    createAttachmentUploadSnapshotFactory,
    reportProgress,
    syncBasicRemoteAttachments,
    validateAttachmentHash,
} from './sync-attachments';
import {
    ATTACHMENTS_DIR_NAME,
    buildCloudKey,
    createLocalAttachmentFs,
    extractExtension,
    resolveFileBackendPath,
    stripFileScheme,
    createCooperativeYield,
} from './sync-service-utils';
import { getManagedPath } from './managed-paths';
import {
    abandonAttachmentGeneration as syncFsAbandonAttachmentGeneration,
    exists as syncFsExists,
    mkdir as syncFsMkdir,
    publishAttachmentGeneration as syncFsPublishAttachmentGeneration,
    reserveAttachmentGeneration as syncFsReserveAttachmentGeneration,
    stat as syncFsStat,
} from './sync-fs';
import { assertPlaintextAttachmentTransfer, openAttachmentBytes, sealAttachmentBytes } from './sync-encryption-service';
import {
    isAttachmentPresenceReconciliationDue,
    markAttachmentPresenceReconciled,
} from './attachment-presence-scope';
import {
    installAttachmentDownload,
    type AttachmentInstallExpectation,
} from './attachment-installer';
import {
    reportFileSyncAttachmentFailure,
    runFileSyncAttachmentStage,
    type FileSyncAttachmentFailureStage,
} from './file-sync-attachment-diagnostics';

export type CloudConfig = {
    url: string;
    token: string;
    allowInsecureHttp?: boolean;
    rememberToken?: boolean;
};

export type AttachmentBackendDeps = {
    getTauriFetch: () => Promise<typeof fetch | undefined>;
    isTauriRuntimeEnv: () => boolean;
    logSyncInfo: (message: string, extra?: Record<string, string>) => void;
    logSyncWarning: (message: string, error?: unknown, extra?: Record<string, string>) => void;
    presenceScope?: string | null;
};

const FILE_BACKEND_VALIDATION_CONFIG = {
    maxFileSizeBytes: Number.POSITIVE_INFINITY,
    blockedMimeTypes: [],
};
const FILE_DOWNLOAD_READ_CHUNK_BYTES = 64 * 1024;

class FileSyncGenerationIntegrityError extends Error {

    readonly corrupt: boolean;
    constructor(message: string, options: { cause?: unknown; corrupt?: boolean } = {}) {
        super(message);
        this.name = 'FileSyncGenerationIntegrityError';
        this.corrupt = options.corrupt === true;
        if (options.cause !== undefined) (this as Error & { cause?: unknown }).cause = options.cause;
    }
}

const fileSyncGenerationGaveUp = new Set<string>();

const UPLOAD_TIMEOUT_MS = 120_000;
const CLOUD_ATTACHMENT_RETRY_OPTIONS = {
    maxAttempts: 5,
    baseDelayMs: 2000,
    maxDelayMs: 60_000,
};
const ATTACHMENT_MISSING_BACKOFF_MS = 15 * 60_000;
const ATTACHMENT_ERROR_BACKOFF_MS = 2 * 60_000;

const describeAttachmentErrorForLog = (error: unknown): Error => {
    const status = getErrorStatus(error);
    if (status != null) return new Error(`Attachment sync operation failed (${status})`);

    const message = error instanceof Error ? error.message : String(error ?? '');

    const deniedCommand = /^fs\.(open|read|write) not allowed\b/i.exec(message)?.[1]?.toLowerCase();
    if (deniedCommand) {
        return new Error(`Attachment sync operation failed (fs:${deniedCommand} permission denied)`);
    }
    if (/forbidden path|not allowed on the configured scope/i.test(message)) {
        return new Error('Attachment sync operation failed (path refused by fs scope)');
    }
    return new Error('Attachment sync operation failed');
};

const logAttachmentWarning = (
    deps: Pick<AttachmentBackendDeps, 'logSyncWarning'>,
    message: string,
    error: unknown,
): void => {
    deps.logSyncWarning(message, describeAttachmentErrorForLog(error));
};

const CLOUD_ATTACHMENT_PRESENCE_MAX_CHECKS_PER_PASS = 200;

type LocalFilePresenceProbe = ReturnType<typeof createLocalAttachmentFs>['localFilePresence'];

const reconcileRemoteAttachmentPresence = async (options: {
    label: string;
    attachmentsById: Map<string, Attachment>;
    localFilePresence: LocalFilePresenceProbe;

    createProbe: () => Promise<((attachment: Attachment) => Promise<boolean | null>) | null>;
    recordPatch: (attachment: Attachment) => void;
    deps: AttachmentBackendDeps;
    maxChecks?: number;
}): Promise<boolean> => {
    const candidates: Attachment[] = [];
    const maybeYield = createCooperativeYield(4);
    for (const attachment of options.attachmentsById.values()) {
        await maybeYield();
        if (!isAttachmentPresenceRepairCandidate(attachment)) continue;
        const localPath = attachment.uri ? stripFileScheme(attachment.uri) : '';
        if (!localPath || /^https?:\/\//i.test(localPath)) continue;
        if (await options.localFilePresence(localPath, attachment) !== 'present') continue;
        candidates.push(attachment);
    }
    if (candidates.length === 0) return true;

    const probe = await options.createProbe();
    if (!probe) return false;

    const result = await repairMissingRemoteAttachments({
        candidates,
        probe,
        clear: (attachment) => options.recordPatch({ ...attachment, cloudKey: undefined }),
        maxChecks: options.maxChecks,
        log: options.deps.logSyncInfo,
    });
    options.deps.logSyncInfo(`${options.label} attachment presence pass`, {
        checked: String(result.checked),
        cleared: String(result.cleared),
        complete: result.complete ? 'true' : 'false',
    });
    return result.complete;
};

type AttachmentDownloadStageOps = {
    join: (...paths: string[]) => Promise<string>;
    writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
    remove: (path: string) => Promise<void>;
};

const createAttachmentDownloadStagePath = async (
    managedAttachmentsDir: string,
    join: AttachmentDownloadStageOps['join'],
): Promise<string> => join(
    managedAttachmentsDir,
    `mindwtr-download-${Date.now()}-${Math.random().toString(16).slice(2, 14)}`,
);

const resolveAttachmentDownloadTarget = async (
    attachment: Attachment,
    expectation: AttachmentInstallExpectation,
    managedAttachmentsDir: string,
    filename: string,
    join: AttachmentDownloadStageOps['join'],
): Promise<string> => expectation.kind === 'present'
    ? stripFileScheme(attachment.uri)
    : join(managedAttachmentsDir, filename);

const cleanOwnedAttachmentDownloadStage = async (
    stagedPath: string,
    remove: AttachmentDownloadStageOps['remove'],
    deps: AttachmentBackendDeps,
): Promise<void> => {
    try {
        await remove(stagedPath);
    } catch (error) {
        logAttachmentWarning(deps, 'Failed to clean incomplete attachment download stage', error);
    }
};

const validateAndHashAttachmentDownload = async (
    attachment: Attachment,
    bytes: Uint8Array,
): Promise<string> => {
    await validateAttachmentHash(attachment, bytes);
    const sha256 = await computeSha256Hex(bytes);
    if (!sha256) {
        throw new Error('Integrity validation unavailable: no SHA-256 implementation');
    }
    return sha256;
};

const installStagedAttachmentDownload = async (
    attachment: Attachment,
    backend: 'cloud' | 'file',
    stagedPath: string,
    targetPath: string,
    expectation: AttachmentInstallExpectation,
    expectedDownloadSha256: string,
    remove: AttachmentDownloadStageOps['remove'],
    deps: AttachmentBackendDeps,
): Promise<boolean> => {

    const outcome = await installAttachmentDownload(
        stagedPath,
        targetPath,
        expectation,
        expectedDownloadSha256,
    );
    if (outcome.kind === 'installed') {
        await cleanOwnedAttachmentDownloadStage(stagedPath, remove, deps);
        return true;
    }

    deps.logSyncInfo('Attachment download deferred after local-edit race', {
        id: attachment.id,
        backend,
        reason: outcome.reason,
    });
    reportProgress(
        attachment.id,
        'download',
        0,
        attachment.size ?? 0,
        'failed',
        'Local file changed during sync; download deferred',
    );
    return false;
};

const stageAndInstallAttachmentDownload = async (
    attachment: Attachment,
    backend: 'cloud' | 'file',
    bytes: Uint8Array,
    targetPath: string,
    expectation: AttachmentInstallExpectation,
    expectedDownloadSha256: string,
    managedAttachmentsDir: string,
    ops: AttachmentDownloadStageOps,
    deps: AttachmentBackendDeps,
): Promise<boolean> => {
    const stagedPath = await createAttachmentDownloadStagePath(managedAttachmentsDir, ops.join);
    try {
        await ops.writeFile(stagedPath, bytes);
    } catch (error) {
        await cleanOwnedAttachmentDownloadStage(stagedPath, ops.remove, deps);
        throw error;
    }
    return installStagedAttachmentDownload(
        attachment,
        backend,
        stagedPath,
        targetPath,
        expectation,
        expectedDownloadSha256,
        ops.remove,
        deps,
    );
};

const attachmentDownloadBackoff = createAttachmentDownloadBackoff({
    missingBackoffMs: ATTACHMENT_MISSING_BACKOFF_MS,
    errorBackoffMs: ATTACHMENT_ERROR_BACKOFF_MS,
});
const attachmentUploadFailures = createAttachmentUploadFailureLedger();

export const clearAttachmentSyncState = (): void => {
    clearAttachmentUploadGiveUps();
    attachmentDownloadBackoff.clear();
    fileSyncGenerationGaveUp.clear();
};

const recordAttachmentUploadFailure = (
    deps: Pick<AttachmentBackendDeps, 'logSyncWarning'>,
    attachment: Attachment,
    reason: string | undefined,
    progressBytes?: number,
): UploadFailureOutcome => {
    const failure = attachmentUploadFailures.recordFailure(attachment, reason || 'unknown');
    if (progressBytes !== undefined) {
        reportProgress(
            attachment.id,
            'upload',
            0,
            attachment.size ?? progressBytes,
            'failed',
            `Attachment validation failed (${reason || 'unknown'}) for ${attachment.title}`
                + ` [attempt ${failure.attempts}/${ATTACHMENT_UPLOAD_REFUSAL_MAX_ATTEMPTS}]`,
        );
    }
    deps.logSyncWarning(failure.logMessage, undefined, failure.logFields);
    return failure;
};

const getAttachmentDownloadBackoff = (attachmentId: string): number | null => {
    return attachmentDownloadBackoff.getBlockedUntil(attachmentId);
};

const setAttachmentDownloadBackoff = (attachmentId: string, error: unknown): void => {
    attachmentDownloadBackoff.setFromError(attachmentId, error);
};

export const isAttachmentDownloadBackedOff = (attachmentId: string): boolean => getAttachmentDownloadBackoff(attachmentId) !== null;

const remoteAttachmentNotFound = (attachment: Attachment, helpers?: SyncRunAttachmentHelpers): boolean => {
    const activationProbe = helpers?.activationProbe === true;
    if (!activationProbe) setAttachmentDownloadBackoff(attachment.id, { status: 404 });
    return handleRemoteAttachmentNotFound(attachment, activationProbe);
};

const downloadsOutsideBackoff = (helpers?: SyncRunAttachmentHelpers) => (attachment: Attachment): boolean => (
    helpers?.activationProbe === true || !isAttachmentDownloadBackedOff(attachment.id)
);

export async function syncCloudAttachments(
    appData: AppData,
    cloudConfig: CloudConfig,
    baseSyncUrl: string,
    deps: AttachmentBackendDeps,
    helpers?: SyncRunAttachmentHelpers,
): Promise<AppData | false> {
    if (!deps.isTauriRuntimeEnv() || !cloudConfig.url) return false;
    await assertPlaintextAttachmentTransfer();

    const fetcher = await deps.getTauriFetch();
    const { BaseDirectory, exists, mkdir, readFile, stat, writeFile, remove } = await import('@tauri-apps/plugin-fs');
    const { dataDir, join } = await import('@tauri-apps/api/path');

    try {
        await mkdir(await getManagedPath(ATTACHMENTS_DIR_NAME), { recursive: true });
    } catch (error) {
        logAttachmentWarning(deps, 'Failed to ensure local attachments directory', error);
    }

    const baseDataDir = await dataDir();
    const managedAttachmentsDir = await getManagedPath(ATTACHMENTS_DIR_NAME);
    const attachmentsById = collectAttachmentsById(appData);

    const { readLocalFile, localFilePresence, statLocalFile } = createLocalAttachmentFs(
        (message, error) => logAttachmentWarning(deps, message, error),
        {
            baseDataDir,
            dataBaseDir: BaseDirectory.Data,
            exists,
            readFile,
            managedAttachmentsDir,
            stat,
        },
    );
    const computeLocalFileHash = async (path: string, attachment: Attachment): Promise<string | null> =>
        computeSha256Hex(await readLocalFile(path, attachment));
    const createUploadSnapshot = createAttachmentUploadSnapshotFactory({ readLocalFile, statLocalFile });

    const allPatches = new Map<string, Attachment>();
    const recordPatch = (attachment: Attachment): void => {
        allPatches.set(attachment.id, attachment);
        attachmentsById.set(attachment.id, attachment);
    };
    const reconcilePresence = helpers?.activationProbe === true
        || isAttachmentPresenceReconciliationDue(deps.presenceScope);
    const presenceProven = !reconcilePresence || await reconcileRemoteAttachmentPresence({
        label: 'Cloud',
        attachmentsById,
        localFilePresence,
        recordPatch,
        deps,
        maxChecks: CLOUD_ATTACHMENT_PRESENCE_MAX_CHECKS_PER_PASS,
        createProbe: async () => (attachment) => cloudAttachmentExists(
            `${baseSyncUrl}/${attachment.cloudKey}`,
            {
                allowInsecureHttp: cloudConfig.allowInsecureHttp,
                token: cloudConfig.token,
                fetcher,

                partialBodyReads: true,
            },
        ),
    });

    const { patches } = await syncBasicRemoteAttachments({
        attachmentsById,
        deferUploads: helpers?.phase === 'prepare',
        allowPendingRemoteRecovery: false,
        ensureLocalSnapshotFresh: helpers?.ensureLocalSnapshotFresh,
        getLocalFilePresence: localFilePresence,
        getLocalFileStat: statLocalFile,
        computeLocalFileHash,
        createUploadSnapshot,
        contentChangePhase: helpers?.phase,
        policy: { shouldDownload: downloadsOutsideBackoff(helpers) },
        onUpload: async (attachment, _localPath, snapshot) => {
            if (!attachmentUploadFailures.mayUpload(attachment, helpers)) return false;
            const cloudKey = buildCloudKey(attachment);
            if (!snapshot?.bytes) throw new Error('Immutable attachment upload bytes are unavailable');
            const fileData = snapshot.bytes;
            const validation = await validateAttachmentForUpload(attachment, fileData.length);
            if (!validation.valid) {
                return recordAttachmentUploadFailure(deps, attachment, validation.error, fileData.length).mutated;
            }
            reportProgress(attachment.id, 'upload', 0, fileData.length, 'active');
            try {
                await withRetry(
                    async () => {
                        await assertPlaintextAttachmentTransfer();
                        return await cloudPutFile(
                            `${baseSyncUrl}/${cloudKey}`,
                            fileData,
                            attachment.mimeType || 'application/octet-stream',
                            {
                                allowInsecureHttp: cloudConfig.allowInsecureHttp,
                                token: cloudConfig.token,
                                fetcher,
                                timeoutMs: UPLOAD_TIMEOUT_MS,
                                onProgress: (loaded, total) =>
                                    reportProgress(attachment.id, 'upload', loaded, total, 'active'),
                            },
                        );
                    },
                    {
                        ...CLOUD_ATTACHMENT_RETRY_OPTIONS,
                        onRetry: (error, attempt, delayMs) => {
                            deps.logSyncInfo('Retrying cloud attachment upload', {
                                id: attachment.id,
                                attempt: String(attempt + 1),
                                delayMs: String(delayMs),
                                error: describeAttachmentErrorForLog(error).message,
                            });
                        },
                    },
                );
            } catch (error) {
                const status = getErrorStatus(error);

                const refusesTheseBytes = status === 413
                    || (status === 400 && isBlockedAttachmentContentRefusal(error));
                if (refusesTheseBytes && helpers?.activationProbe !== true) {
                    const failure = recordAttachmentUploadFailure(
                        deps,
                        attachment,
                        status === 413 ? 'server_file_too_large' : 'server_rejected',
                        fileData.length,
                    );
                    if (
                        failure.reachedLimit
                        && !failure.mutated
                        && attachment.pendingContentUpload === true
                        && attachment.cloudKey !== undefined
                    ) {
                        deps.logSyncWarning(
                            'Attachment replacement retained after upload refusal',
                            undefined,
                            { releaseCheck: 'v1.3.2/attachment-replacement-held' },
                        );
                    }
                    return failure.mutated;
                }
                throw error;
            }
            attachmentUploadFailures.succeeded(attachment.id);
            attachment.cloudKey = cloudKey;
            attachment.localStatus = 'available';
            reportProgress(attachment.id, 'upload', fileData.length, fileData.length, 'completed');
            return true;
        },
        onUploadError: (attachment, error) => {
            reportProgress(
                attachment.id,
                'upload',
                0,
                attachment.size ?? 0,
                'failed',
                error instanceof Error ? error.message : String(error),
            );
            logAttachmentWarning(deps, `Failed to upload attachment ${attachment.id}`, error);
        },
        onDownload: async (attachment, expectation) => {
            if (!attachment.cloudKey) return false;
            let fileData: ArrayBuffer;
            try {
                fileData = await withRetry(() =>
                    cloudGetFile(`${baseSyncUrl}/${attachment.cloudKey}`, {
                        allowInsecureHttp: cloudConfig.allowInsecureHttp,
                        token: cloudConfig.token,
                        fetcher,
                        onProgress: (loaded, total) =>
                            reportProgress(attachment.id, 'download', loaded, total, 'active'),
                    }),
                );
            } catch (error) {
                if (getErrorStatus(error) === 404) {
                    return remoteAttachmentNotFound(attachment, helpers);
                }
                throw error;
            }
            const bytes =
                fileData instanceof ArrayBuffer ? new Uint8Array(fileData) : new Uint8Array(fileData as ArrayBuffer);
            const expectedDownloadSha256 = await validateAndHashAttachmentDownload(attachment, bytes);
            const filename =
                attachment.cloudKey.split('/').pop() || `${attachment.id}${extractExtension(attachment.uri)}`;
            const targetPath = await resolveAttachmentDownloadTarget(
                attachment,
                expectation,
                managedAttachmentsDir,
                filename,
                join,
            );
            const installed = await stageAndInstallAttachmentDownload(
                attachment,
                'cloud',
                bytes,
                targetPath,
                expectation,
                expectedDownloadSha256,
                managedAttachmentsDir,
                { join, writeFile, remove },
                deps,
            );
            if (!installed) return false;
            attachment.uri = targetPath;
            attachment.localStatus = 'available';
            attachment.fileHash = expectedDownloadSha256;
            reportProgress(attachment.id, 'download', bytes.length, bytes.length, 'completed');
            return true;
        },
        onDownloadError: (attachment, error) => {
            reportProgress(
                attachment.id,
                'download',
                0,
                attachment.size ?? 0,
                'failed',
                error instanceof Error ? error.message : String(error),
            );
            logAttachmentWarning(deps, `Failed to download attachment ${attachment.id}`, error);
        },
    });

    if (reconcilePresence && presenceProven && helpers?.activationProbe !== true) {
        markAttachmentPresenceReconciled(deps.presenceScope, deps.logSyncWarning);
    }

    for (const patch of patches.values()) allPatches.set(patch.id, patch);
    const nextData = applyAttachmentPatches(appData, allPatches);
    return nextData !== appData ? nextData : false;
}

export async function syncFileAttachments(
    appData: AppData,
    baseSyncDir: string,
    deps: AttachmentBackendDeps,
    helpers?: SyncRunAttachmentHelpers,
    fileSyncLeaseToken?: string,
): Promise<AppData | false> {
    if (!deps.isTauriRuntimeEnv() || !baseSyncDir) return false;

    const { BaseDirectory, exists, open, readFile, stat, writeFile, remove } = await import('@tauri-apps/plugin-fs');
    const { dataDir, join } = await import('@tauri-apps/api/path');

    const attachmentsDir = await join(baseSyncDir, ATTACHMENTS_DIR_NAME);
    try {
        await syncFsMkdir(attachmentsDir);
    } catch (error) {
        logAttachmentWarning(deps, 'Failed to ensure sync attachments directory', error);
    }

    try {
        await syncFsMkdir(await getManagedPath(ATTACHMENTS_DIR_NAME));
    } catch (error) {
        logAttachmentWarning(deps, 'Failed to ensure local attachments directory', error);
    }

    const baseDataDir = await dataDir();
    const managedAttachmentsDir = await getManagedPath(ATTACHMENTS_DIR_NAME);
    const attachmentsById = collectAttachmentsById(appData);

    let activeLocalSourceStage: FileSyncAttachmentFailureStage | undefined;
    let snapshotStatFailure: unknown;
    let snapshotOperationFailureReported = false;
    let preparingUploadSnapshot = false;
    const { readLocalFile: rawReadLocalFile, localFilePresence, statLocalFile: rawStatLocalFile } = createLocalAttachmentFs(
        (message, error) => {
            if (preparingUploadSnapshot && activeLocalSourceStage === 'local-source-stat') {
                snapshotStatFailure = error;
            }
            try {
                logAttachmentWarning(deps, message, error);
            } catch {

            }
        },
        {
            baseDataDir,
            dataBaseDir: BaseDirectory.Data,

            exists: (path, options) => (options ? exists(path, options) : syncFsExists(path)),
            readFile,
            managedAttachmentsDir,

            stat: async (path, options) => {
                if (options) return stat(path, options);
                const result = await syncFsStat(path);
                return { mtime: new Date(result.mtimeMs), size: result.size };
            },
        },
    );
    const readLocalFileForSnapshot = async (
        path: string,
        attachment: Attachment,
    ): Promise<Uint8Array> => {
        try {
            return await rawReadLocalFile(path, attachment);
        } catch (error) {
            snapshotOperationFailureReported = true;
            reportFileSyncAttachmentFailure('local-source-read', error, deps.logSyncWarning);
            throw error;
        }
    };
    const statLocalFileForSnapshot = async (path: string, attachment: Attachment) => {
        activeLocalSourceStage = 'local-source-stat';
        try {
            return await rawStatLocalFile(path, attachment);
        } finally {
            activeLocalSourceStage = undefined;
        }
    };
    const computeLocalFileHash = async (path: string, attachment: Attachment): Promise<string | null> =>
        computeSha256Hex(await rawReadLocalFile(path, attachment));
    const prepareUploadSnapshot = createAttachmentUploadSnapshotFactory({
        readLocalFile: readLocalFileForSnapshot,
        statLocalFile: statLocalFileForSnapshot,
        maxBufferedUploadBytes: MAX_FILE_SYNC_BUFFERED_PLAINTEXT_BYTES,
    });
    const createUploadSnapshot = async (path: string, attachment: Attachment) => {
        preparingUploadSnapshot = true;
        snapshotStatFailure = undefined;
        snapshotOperationFailureReported = false;
        try {
            return await prepareUploadSnapshot(path, attachment);
        } catch (error) {
            if (snapshotStatFailure !== undefined) {
                reportFileSyncAttachmentFailure(
                    'local-source-stat',
                    snapshotStatFailure,
                    deps.logSyncWarning,
                );
            } else if (
                !snapshotOperationFailureReported
                && !(error instanceof Error && error.name === 'AttachmentUploadTooLargeError')
            ) {
                reportFileSyncAttachmentFailure('snapshot-prepare', error, deps.logSyncWarning);
            }
            throw error;
        } finally {
            preparingUploadSnapshot = false;
            snapshotStatFailure = undefined;
            snapshotOperationFailureReported = false;
        }
    };

    const readFileSyncWireData = async (
        sourcePath: string,
        options?: { expectedSize?: number },
    ): Promise<Uint8Array> => {
        const expectedSize = options?.expectedSize;
        const readLimit = expectedSize ?? MAX_DOWNLOAD_BYTES;
        if (!Number.isSafeInteger(readLimit) || readLimit < 0) {
            throw new Error('File Sync attachment read limit is invalid');
        }
        const sourceStat = await syncFsStat(sourcePath);
        if (
            !Number.isFinite(sourceStat.size)
            || sourceStat.size < 0
            || sourceStat.size > readLimit
        ) {
            throw new ResponseTooLargeError(readLimit);
        }
        if (expectedSize !== undefined && sourceStat.size !== expectedSize) {
            throw new Error('File Sync attachment generation size does not match the candidate');
        }
        const source = await open(sourcePath, { read: true });
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        try {
            const buffer = new Uint8Array(FILE_DOWNLOAD_READ_CHUNK_BYTES);
            while (true) {
                const bytesRead = await source.read(buffer);
                if (bytesRead === null) break;
                if (!Number.isInteger(bytesRead) || bytesRead <= 0 || bytesRead > buffer.byteLength) {
                    throw new Error('File Sync attachment read returned an invalid byte count');
                }
                totalBytes += bytesRead;
                if (totalBytes > readLimit) {
                    throw new ResponseTooLargeError(readLimit);
                }
                chunks.push(buffer.slice(0, bytesRead));
            }
        } finally {
            await source.close();
        }
        const wireData = new Uint8Array(totalBytes);
        let wireOffset = 0;
        for (const chunk of chunks) {
            wireData.set(chunk, wireOffset);
            wireOffset += chunk.byteLength;
        }
        if (expectedSize !== undefined && wireData.byteLength !== expectedSize) {
            throw new Error('File Sync attachment generation size changed while reading');
        }
        return wireData;
    };

    const publishFileSyncGeneration = async (
        targetPath: string,
        cloudKey: string,
        wireData: Uint8Array,
        expectedPlaintextSha256: string,
    ): Promise<boolean> => {

        if (fileSyncGenerationGaveUp.has(targetPath)) return false;
        const expectedWireSha256 = await runFileSyncAttachmentStage(
            'snapshot-prepare',
            deps.logSyncWarning,
            async () => {
                const sha256 = await computeSha256Hex(wireData);
                if (!sha256) {
                    throw new Error('File Sync attachment generation hash is unavailable');
                }
                return sha256;
            },
        );
        const publicationLeaseToken = fileSyncLeaseToken ?? '';
        const INTEGRITY_FAILURE = 'File Sync attachment generation failed integrity verification';
        const verifyExistingGeneration = async (): Promise<void> => {
            let existingWireData: Uint8Array;
            try {
                existingWireData = await runFileSyncAttachmentStage(
                    'existing-generation-read',
                    deps.logSyncWarning,
                    () => readFileSyncWireData(targetPath, { expectedSize: wireData.byteLength }),
                );
            } catch (error) {

                throw new FileSyncGenerationIntegrityError(INTEGRITY_FAILURE, { cause: error });
            }
            try {
                await runFileSyncAttachmentStage(
                    'existing-generation-verify',
                    deps.logSyncWarning,
                    async () => {
                        const plaintext = await openAttachmentBytes(existingWireData, cloudKey);
                        const actualSha256 = await computeSha256Hex(plaintext);
                        if (actualSha256?.toLowerCase() !== expectedPlaintextSha256.toLowerCase()) {
                            throw new Error('plaintext digest mismatch');
                        }
                    },
                );
            } catch (error) {

                throw new FileSyncGenerationIntegrityError(INTEGRITY_FAILURE, {
                    cause: error,
                    corrupt: true,
                });
            }
        };

        if (await runFileSyncAttachmentStage(
            'generation-presence',
            deps.logSyncWarning,
            () => syncFsExists(targetPath),
        )) {
            try {
                await verifyExistingGeneration();
                return true;
            } catch (error) {
                if (!(error instanceof FileSyncGenerationIntegrityError) || !error.corrupt) throw error;
                fileSyncGenerationGaveUp.add(targetPath);
                deps.logSyncWarning(
                    'Preserved invalid File Sync attachment generation; refusing replacement',
                    undefined,
                    { releaseCheck: 'v1.3.2/file-generation-preserved' },
                );
                return false;
            }
        }

        const reservation = await runFileSyncAttachmentStage(
            'generation-reserve',
            deps.logSyncWarning,
            () => syncFsReserveAttachmentGeneration(
                publicationLeaseToken,
                targetPath,
                wireData.byteLength,
                expectedWireSha256,
            ),
        );

        let target: Awaited<ReturnType<typeof open>> | undefined;
        let closed = false;
        let readyForPublication = false;
        try {
            target = await runFileSyncAttachmentStage(
                'scratch-open',
                deps.logSyncWarning,
                () => open(reservation.scratchPath, { write: true, createNew: true }),
            );
            await runFileSyncAttachmentStage(
                'scratch-write',
                deps.logSyncWarning,
                async () => {
                    const written = await target!.write(wireData);
                    if (written !== wireData.byteLength) {
                        throw new Error('File Sync attachment generation write was incomplete');
                    }
                },
            );
            await runFileSyncAttachmentStage(
                'scratch-close',
                deps.logSyncWarning,
                () => target!.close(),
            );
            closed = true;
            readyForPublication = true;
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const publication = await runFileSyncAttachmentStage(
                    'native-publication',
                    deps.logSyncWarning,
                    () => syncFsPublishAttachmentGeneration(
                        publicationLeaseToken,
                        reservation.operationId,
                    ),
                );
                if (publication.status === 'published') return true;
                if (await runFileSyncAttachmentStage(
                    'generation-presence',
                    deps.logSyncWarning,
                    () => syncFsExists(targetPath),
                )) {
                    await verifyExistingGeneration();
                    await syncFsAbandonAttachmentGeneration(
                        publicationLeaseToken,
                        reservation.operationId,
                    );
                    return true;
                }
            }
            const collisionError = new Error('File Sync attachment generation collision could not be resolved');
            reportFileSyncAttachmentFailure('native-publication', collisionError, deps.logSyncWarning);
            throw collisionError;
        } catch (error) {
            if (target && !closed) await target.close().catch(() => undefined);

            if (!readyForPublication) {
                await syncFsAbandonAttachmentGeneration(
                    publicationLeaseToken,
                    reservation.operationId,
                ).catch(() => undefined);
            }
            throw error;
        }
    };

    const reconcilePresence = helpers?.activationProbe === true
        || isAttachmentPresenceReconciliationDue(deps.presenceScope);

    const allPatches = new Map<string, Attachment>();
    for (const attachment of attachmentsById.values()) {
        if (
            attachment.kind !== 'file'
            || attachment.deletedAt
            || !attachment.cloudKey
            || attachment.pendingContentUpload === true
        ) continue;
        const rawUri = attachment.uri ? stripFileScheme(attachment.uri) : '';
        if (!rawUri || /^https?:\/\//i.test(rawUri)) continue;
        if (await localFilePresence(rawUri, attachment) === 'unreadable') {
            attachmentsById.delete(attachment.id);
        }
    }

    const presenceProven = !reconcilePresence || await reconcileRemoteAttachmentPresence({
        label: 'File Sync',
        attachmentsById,
        localFilePresence,
        recordPatch: (attachment) => {
            allPatches.set(attachment.id, attachment);
            attachmentsById.set(attachment.id, attachment);
        },
        deps,
        createProbe: async () => async (attachment) => {
            try {
                return await syncFsExists(
                    await resolveFileBackendPath(join, baseSyncDir, attachment.cloudKey ?? ''),
                );
            } catch (error) {
                logAttachmentWarning(deps, 'Failed to check sync-folder attachment presence', error);
                return null;
            }
        },
    });

    if (reconcilePresence && presenceProven && helpers?.activationProbe !== true) {
        markAttachmentPresenceReconciled(deps.presenceScope, deps.logSyncWarning);
    }

    const { patches } = await syncBasicRemoteAttachments({
        attachmentsById,
        deferUploads: helpers?.phase === 'prepare',
        ensureLocalSnapshotFresh: helpers?.ensureLocalSnapshotFresh,
        getLocalFilePresence: localFilePresence,
        getLocalFileStat: rawStatLocalFile,
        computeLocalFileHash,
        createUploadSnapshot,
        maxBufferedUploadBytes: MAX_FILE_SYNC_BUFFERED_PLAINTEXT_BYTES,
        contentChangePhase: helpers?.phase,
        isFatalError: isAttachmentUploadAdmissionError,
        onUpload: async (attachment, _localPath, snapshot) => {
            if (!attachmentUploadFailures.mayUpload(attachment, helpers)) return false;
            if (!snapshot?.bytes) throw new Error('Immutable attachment upload bytes are unavailable');
            const cloudKey = buildFileSyncGenerationCloudKey(attachment, snapshot.fileHash);
            const fileData = snapshot.bytes;
            const validation = await validateAttachmentForUpload(
                attachment,
                fileData.length,
                FILE_BACKEND_VALIDATION_CONFIG,
            );
            if (!validation.valid) {
                return recordAttachmentUploadFailure(deps, attachment, validation.error).mutated;
            }
            attachmentUploadFailures.succeeded(attachment.id);

            const wireData = await runFileSyncAttachmentStage(
                'wire-encryption',
                deps.logSyncWarning,
                () => sealAttachmentBytes(fileData, cloudKey),
            );
            if (!await publishFileSyncGeneration(
                await resolveFileBackendPath(join, baseSyncDir, cloudKey),
                cloudKey,
                wireData,
                snapshot.fileHash,
            )) return false;
            attachment.cloudKey = cloudKey;
            attachment.localStatus = 'available';
            deps.logSyncInfo('File Sync attachment transfer completed', {
                releaseCheck: 'v1.3.0/file-sync-streaming-permissions',
                operation: 'upload',
            });
            return true;
        },
        onUploadError: (attachment, error) => {
            try {
                logAttachmentWarning(deps, `Failed to copy attachment ${attachment.id} to sync folder`, error);
            } catch {

            }
        },
        onDownload: async (attachment, expectation) => {
            if (!attachment.cloudKey) return false;
            const sourcePath = await resolveFileBackendPath(join, baseSyncDir, attachment.cloudKey);
            if (!(await syncFsExists(sourcePath))) return false;
            const fileData = await openAttachmentBytes(
                await readFileSyncWireData(sourcePath),
                attachment.cloudKey,
            );
            const expectedDownloadSha256 = await validateAndHashAttachmentDownload(attachment, fileData);
            const filename =
                attachment.cloudKey.split('/').pop() || `${attachment.id}${extractExtension(attachment.uri)}`;
            const targetPath = await resolveAttachmentDownloadTarget(
                attachment,
                expectation,
                managedAttachmentsDir,
                filename,
                join,
            );
            const installed = await stageAndInstallAttachmentDownload(
                attachment,
                'file',
                fileData,
                targetPath,
                expectation,
                expectedDownloadSha256,
                managedAttachmentsDir,
                { join, writeFile, remove },
                deps,
            );
            if (!installed) return false;
            attachment.uri = targetPath;
            attachment.localStatus = 'available';
            attachment.fileHash = expectedDownloadSha256;
            deps.logSyncInfo('File Sync attachment transfer completed', {
                releaseCheck: 'v1.3.0/file-sync-streaming-permissions',
                operation: 'download',
            });
            return true;
        },
        onDownloadError: (attachment, error) => {
            logAttachmentWarning(deps, `Failed to copy attachment ${attachment.id} from sync folder`, error);
        },
    });

    for (const patch of patches.values()) allPatches.set(patch.id, patch);
    const nextData = applyAttachmentPatches(appData, allPatches);
    return nextData !== appData ? nextData : false;
}
