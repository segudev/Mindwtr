import { normalizeCloudUrl,  } from './sync-helpers';
import { normalizeRemoteWriteResult } from './sync-run';
import { type SyncBackendIO, type SyncRunAttachmentHelpers } from './sync-run-ports';
import type { CloudProvider } from './sync-client-helpers';
import { type SyncBackend } from './sync-service-utils';
import type { AppData } from './types';

export type SyncBackendContext = {
    backend: SyncBackend;
    cloudProvider: CloudProvider;
    cloud?: { url: string } | null;
    filePath?: string;

    syncUrl?: string;

    syncEncryptionOff?: boolean;
};

type RemoteWriteResult = Parameters<typeof normalizeRemoteWriteResult>[1];
type RemoteHeadResult = { exists: boolean; fingerprint: string | null } | null | undefined;
type AttachmentSyncResult = Promise<AppData | boolean | null | undefined>;

export type FileSyncReadResult = {
    data: AppData;
    fingerprint: string;
    source?: string;
    needsRepair?: boolean;
};

export type SyncTransport = {

    cloudGet(): Promise<AppData | null | undefined>;
    cloudPut(sanitized: AppData): Promise<RemoteWriteResult>;
    cloudHead(): Promise<RemoteHeadResult>;
    fileRead(): Promise<AppData | FileSyncReadResult | null | undefined>;
    fileWrite(sanitized: AppData, expectedFingerprint?: string): Promise<void>;

    syncCloudAttachments(data: AppData, helpers: SyncRunAttachmentHelpers): AttachmentSyncResult;
    syncFileAttachments(data: AppData, helpers: SyncRunAttachmentHelpers): AttachmentSyncResult;
};

const isFileSyncReadResult = (value: AppData | FileSyncReadResult): value is FileSyncReadResult => (
    typeof value === 'object'
    && value !== null
    && 'data' in value
    && 'fingerprint' in value
    && typeof value.fingerprint === 'string'
);

export function createSyncBackendIO(
    ctx: SyncBackendContext,
    transport: SyncTransport,
): SyncBackendIO {
    let fileRemoteFingerprint: string | null = null;
    let fileRemoteNeedsRepair = false;

    return {
        getSyncUrl: () => ctx.syncUrl,
        getCachedRemoteFingerprint: () => null,
        adoptRemoteFingerprintForWrite: () => false,
        readRemote: async () => {

            if (ctx.backend === 'cloud') {
                if (!ctx.cloud?.url) {
                    throw new Error('Self-hosted URL not configured');
                }
                ctx.syncUrl = normalizeCloudUrl(ctx.cloud.url);
                return transport.cloudGet();
            }
            const remote = await transport.fileRead();
            if (remote && isFileSyncReadResult(remote)) {
                fileRemoteFingerprint = remote.fingerprint;
                fileRemoteNeedsRepair = remote.needsRepair === true;
                return remote.data;
            }
            fileRemoteFingerprint = null;
            fileRemoteNeedsRepair = false;
            return remote;
        },
        writeRemote: async (sanitized) => {

            if (ctx.backend === 'cloud') {
                if (ctx.cloud?.url) {
                        ctx.syncUrl = normalizeCloudUrl(ctx.cloud.url);
                    }
const result = await transport.cloudPut(sanitized);
return normalizeRemoteWriteResult('cloud', result);
            }
            if (fileRemoteFingerprint) {
                await transport.fileWrite(sanitized, fileRemoteFingerprint);
            } else {
                await transport.fileWrite(sanitized);
            }
            fileRemoteNeedsRepair = false;
        },
        requiresRemoteRepair: () => ctx.backend === 'file' && fileRemoteNeedsRepair,
        readRemoteFingerprint: async () => {
            
            if (ctx.backend === 'cloud') {
                if (!ctx.cloud?.url) return null;
                ctx.syncUrl = normalizeCloudUrl(ctx.cloud.url);
                const metadata = await transport.cloudHead();
                if (!metadata?.exists) return null;
                return metadata.fingerprint;
            }
            
            return null;
        },
        syncAttachments: async (data, helpers) => {

            if (ctx.backend === 'file' && ctx.filePath) {
                return transport.syncFileAttachments(data, helpers);
            }
            if ((ctx.backend === 'cloud') && ctx.cloud?.url) {
                return transport.syncCloudAttachments(data, helpers);
            }
            
            return null;
        },
    };
}
