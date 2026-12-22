import {
    type AppData,
    type Attachment,
    type AttachmentCleanupRemoteDelete,
    cloudDeleteFile,
    collectReferencedAttachmentFileNames,
    getErrorStatus,
    isStaleAttachmentWriteTempFile,
    isStaleStrandedAttachmentScratchFile,
    isStaleStrandedAttachmentScratchName,
    sanitizeAttachmentUriForSyncMerge,
    runAttachmentCleanupLifecycle,
} from '@mindwtr/core';

import { resolveAttachmentReadPath } from './attachment-paths';
import { getCloudBaseUrl } from './sync-attachments';
import type { CloudConfig } from './sync-attachment-backends';
import {
    ATTACHMENTS_DIR_NAME,
    createCooperativeYield,
    isTempAttachmentFile,
    stripFileScheme,
    type SyncBackend,
} from './sync-service-utils';
import { getManagedPath } from './managed-paths';
import { invokeNative } from './tauri-invoke';
import { logInfo } from './app-log';

const ATTACHMENT_CLEANUP_BATCH_LIMIT = 25;

export type AttachmentCleanupDeps = {
    getCloudConfig: () => Promise<CloudConfig>;
    getTauriFetch: () => Promise<typeof fetch | undefined>;
    isTauriRuntimeEnv: () => boolean;
    logSyncInfo: (message: string, extra?: Record<string, string>) => void;
    logSyncWarning: (message: string, error?: unknown) => void;
};

export type AttachmentCleanupGuards = {


    ensureLocalSnapshotFresh: () => void;
};

const MAX_APPENDED_CLEANUP_ERROR_CHARS = 300;


const sanitizeAttachmentCleanupErrorDetail = (text: string): string => {
    const stripped = text
        .replace(/https?:\/\/\S+/gi, '[url]')
        .replace(/(Authorization:\s*)?(Basic|Bearer)\s+[A-Za-z0-9+/=._-]+/gi, '[redacted]');
    return stripped.length > MAX_APPENDED_CLEANUP_ERROR_CHARS
        ? stripped.slice(0, MAX_APPENDED_CLEANUP_ERROR_CHARS)
        : stripped;
};

const describeAttachmentCleanupErrorForLog = (error: unknown): Error => {
    const status = getErrorStatus(error);
    const prefix = status == null
        ? 'Attachment cleanup operation failed'
        : `Attachment cleanup operation failed (${status})`;
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const sanitizedDetail = sanitizeAttachmentCleanupErrorDetail(detail);
    return new Error(sanitizedDetail ? `${prefix}: ${sanitizedDetail}` : prefix);
};


const redactKnownPathFromError = (error: unknown, path: string | undefined): unknown => {
    if (!path) return error;


    if (typeof error === 'string') {
        return error.includes(path) ? error.split(path).join('[attachment-path]') : error;
    }
    if (!(error instanceof Error) || !error.message.includes(path)) return error;
    const redacted = new Error(error.message.split(path).join('[attachment-path]'));
    redacted.name = error.name;
    return redacted;
};

const logAttachmentCleanupWarning = (
    deps: Pick<AttachmentCleanupDeps, 'logSyncWarning'>,
    message: string,
    error: unknown,
): void => {
    deps.logSyncWarning(message, describeAttachmentCleanupErrorForLog(error));
};

export const cleanupAttachmentTempFiles = async (
    deps: Pick<AttachmentCleanupDeps, 'isTauriRuntimeEnv' | 'logSyncWarning'>,
    data?: AppData,
): Promise<void> => {
    if (!deps.isTauriRuntimeEnv()) return;
    const nowMs = Date.now();
    const referencedNames = data ? collectReferencedAttachmentFileNames(data) : null;
    let removedStranded = 0;
    let removedStrandedBytes = 0;
    try {
        const { readDir, remove, stat } = await import('@tauri-apps/plugin-fs');
        const attachmentsDir = await getManagedPath(ATTACHMENTS_DIR_NAME);
        const entries = await readDir(attachmentsDir);
        for (const entry of entries) {
            if (!entry.isFile) continue;
            const name = entry.name;
            const path = `${attachmentsDir}/${name}`;
            try {
                if (isTempAttachmentFile(name)) {
                    const info = await stat(path);
                    if (!isStaleAttachmentWriteTempFile(name, info?.mtime?.getTime(), nowMs)) continue;
                    await remove(path);
                } else if (
                    referencedNames !== null
                    && !referencedNames.has(name.toLowerCase())
                    && isStaleStrandedAttachmentScratchName(name, nowMs)
                ) {
                    const info = await stat(path);
                    if (!isStaleStrandedAttachmentScratchFile(name, info.mtime?.getTime(), nowMs)) continue;
                    await remove(path);
                    removedStranded += 1;
                    removedStrandedBytes += info.size;
                }
            } catch (error) {
                logAttachmentCleanupWarning(deps, 'Failed to remove temp attachment file', error);
            }
        }
    } catch (error) {
        logAttachmentCleanupWarning(deps, 'Failed to scan temp attachment files', error);
    }
    if (removedStranded > 0) {
        void logInfo('Removed stranded attachment scratch files', {
            scope: 'attachment',
            force: true,
            extra: {
                releaseCheck: 'v1.4.0/attachment-temp-sweep',
                removed: String(removedStranded),
                bytes: String(removedStrandedBytes),
            },
        });
    }
};

export const deleteAttachmentFile = async (
    attachment: Attachment,
    deps: Pick<AttachmentCleanupDeps, 'logSyncWarning'>,
    guards: AttachmentCleanupGuards,
): Promise<boolean> => {
    if (attachment.uri == null || (typeof attachment.uri === 'string' && !attachment.uri.trim())) return true;
    const safeUri = sanitizeAttachmentUriForSyncMerge(attachment.uri);
    if (!safeUri) return false;
    const rawUri = stripFileScheme(safeUri);
    if (/^https?:\/\//i.test(rawUri) || rawUri.startsWith('content://')) return true;
    let normalizedRawUri: string | undefined;
    try {
        const normalizePath = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');


        normalizedRawUri = normalizePath(
            await resolveAttachmentReadPath(rawUri, attachment.id),
        );
        const normalizedAttachmentsDir = normalizePath(await getManagedPath(ATTACHMENTS_DIR_NAME));
        if (
            normalizedRawUri === normalizedAttachmentsDir
            || !normalizedRawUri.startsWith(`${normalizedAttachmentsDir}/`)
        ) return attachment.kind !== 'file';
        guards.ensureLocalSnapshotFresh();
        return (await invokeNative<boolean>('remove_unreferenced_managed_attachment', {
            path: normalizedRawUri, attachmentId: attachment.id,
        })) === true;
    } catch (error) {
        if (error instanceof Error && error.name === 'LocalSyncAbort') throw error;
        logAttachmentCleanupWarning(
            deps,
            `Failed to delete attachment file ${attachment.id}`,
            redactKnownPathFromError(error, normalizedRawUri),
        );
        return false;
    }
};

export const cleanupOrphanedAttachments = async (
    appData: AppData,
    backend: SyncBackend,
    deps: AttachmentCleanupDeps,
    guards: AttachmentCleanupGuards,
): Promise<AppData> => {
    const maybeYield = createCooperativeYield(4);
    const resolveRemoteDeleteAttachment = async (): Promise<AttachmentCleanupRemoteDelete | undefined> => {
        if (backend !== 'cloud') return undefined;
        const cloudConfig = await deps.getCloudConfig();
        if (!cloudConfig.url) return undefined;
        const baseUrl = getCloudBaseUrl(cloudConfig.url);
        const fetcher = await deps.getTauriFetch();
        return async (target) => {
            guards.ensureLocalSnapshotFresh();
            await cloudDeleteFile(baseUrl + '/' + target.cloudKey, {
                allowInsecureHttp: cloudConfig.allowInsecureHttp,
                token: cloudConfig.token,
                fetcher,
            });
        };
    };

    const yieldThenEnsureFresh = async (): Promise<void> => {
        await maybeYield();
        guards.ensureLocalSnapshotFresh();
    };

    const result = await runAttachmentCleanupLifecycle({
        appData,
        maxAttachmentTargets: ATTACHMENT_CLEANUP_BATCH_LIMIT,
        beforeEachAttachment: yieldThenEnsureFresh,
        beforeEachRemoteDelete: yieldThenEnsureFresh,
        deleteLocalAttachment: (attachment) => deleteAttachmentFile(attachment, deps, guards),
        resolveRemoteDeleteAttachment,


        shouldRetainRemoteAttachment: backend === 'file' ? () => true : undefined,
        isRemoteMissingError: (error) => getErrorStatus(error) === 404,
        onRemoteAttachmentMissing: (_target) => {
            deps.logSyncInfo('Remote attachment already missing during cleanup');
        },
        onRemoteDeleteError: (_target, error) => {
            logAttachmentCleanupWarning(deps, 'Failed to delete remote attachment', error);
        },
        onBatchLimitReached: ({ limit, total }) => {
            deps.logSyncInfo('Attachment cleanup batch limit reached', {
                limit: String(limit),
                total: String(total),
            });
        },
    });

    await cleanupAttachmentTempFiles(deps, result.appData);
    return result.appData;
};
