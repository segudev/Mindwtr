import type { AppData, Attachment } from './types';
import { ATTACHMENTS_DIR_NAME, getBaseSyncUrl, getCloudBaseUrl } from './attachment-paths';
import { runAttachmentCleanupLifecycle } from './attachment-cleanup';
import { NativeAttachmentCleanupUnconfirmedError } from './native-attachment-cleanup';
import { decodeUriSafe } from './async-utils';
import { cloudDeleteFile } from './cloud';
import { getErrorStatus } from './sync-runtime-utils';
import { sanitizeAttachmentUriForSyncMerge } from './sync-normalization';
import { getMobileCloudRequestOptions } from './mobile-sync-utils';
import type { MobileAttachmentFileSystemPort } from './mobile-attachment-files';
import type { MobileSyncAttachmentCleanupOptions } from './mobile-sync-service';

const ATTACHMENT_CLEANUP_BATCH_LIMIT = 25;

export type MobileAttachmentCleanupCoreFunctions = {
  getBaseSyncUrl: typeof getBaseSyncUrl;
  getCloudBaseUrl: typeof getCloudBaseUrl;
  cloudDeleteFile: typeof cloudDeleteFile;
};

export type MobileAttachmentCleanupHost = {
  fs: Pick<MobileAttachmentFileSystemPort, 'documentDirectory' | 'cacheDirectory' | 'delete' | 'deleteUnlessKept'>;
  retireLocalAttachment?(attachmentID: string, targetURI: string, keep: () => boolean): Promise<boolean>;

  core?: Partial<MobileAttachmentCleanupCoreFunctions>;
};

export type MobileAttachmentCleanupResult = {
  appData: AppData;
  shouldInvalidateFastSyncState: boolean;
};

export const runMobileAttachmentCleanup = async (
  options: MobileSyncAttachmentCleanupOptions,
  host: MobileAttachmentCleanupHost,
): Promise<MobileAttachmentCleanupResult> => {
  const core: MobileAttachmentCleanupCoreFunctions = {
    getBaseSyncUrl,
    getCloudBaseUrl,
    cloudDeleteFile,
    ...host.core,
  };

  const getManagedAttachmentCleanupPrefixes = (): string[] => {
    return [host.fs.documentDirectory(), host.fs.cacheDirectory()]
      .filter((base): base is string => typeof base === 'string' && base.length > 0)
      .map((base) => {
        const normalized = base.endsWith('/') ? base : `${base}/`;
        return `${normalized}${ATTACHMENTS_DIR_NAME}/`;
      });
  };

  const deleteAttachmentFile = async (attachment: Attachment): Promise<void> => {
    const safeUri = sanitizeAttachmentUriForSyncMerge(attachment.uri);
    if (!safeUri) return;
    if (safeUri.startsWith('content://') || /^https?:\/\//i.test(safeUri)) return;
    const decodedUri = decodeUriSafe(safeUri);
    const managedPrefixes = getManagedAttachmentCleanupPrefixes();
    if (!managedPrefixes.some((prefix) => safeUri.startsWith(prefix) || decodedUri.startsWith(prefix))) {
      return;
    }
    try {
      options.ensureLocalSnapshotFresh();
      if (host.retireLocalAttachment || host.fs.deleteUnlessKept) {
        const keep = () => {

          options.ensureLocalSnapshotFresh();
          return false;
        };
        const removed = host.retireLocalAttachment
          ? await host.retireLocalAttachment(attachment.id, safeUri, keep)
          : await host.fs.deleteUnlessKept!(safeUri, keep);
        try {
          options.logSyncInfo('Attachment cleanup freshness guarded', {
            releaseCheck: 'v1.3.5/native-cleanup-freshness',
            outcome: removed ? 'removed' : 'retained',
          });
        } catch {

        }
      } else {
        await host.fs.delete(safeUri);
      }
    } catch (error) {
      if (error instanceof NativeAttachmentCleanupUnconfirmedError) throw error;
      if (error instanceof Error && error.name === 'LocalSyncAbort') throw error;
      options.logSyncWarning('Failed to delete attachment file', error);
    }
  };

  const isCloudBackend = (options.backend === 'cloud')
    && Boolean(options.cloudConfig?.url);
  const deleteRemoteAttachment = isCloudBackend
    ? async (target: { cloudKey: string }) => {
      if (options.cloudConfig) {
        const baseSyncUrl = core.getCloudBaseUrl(options.cloudConfig.url);
        options.ensureLocalSnapshotFresh();
        await core.cloudDeleteFile(baseSyncUrl + '/' + target.cloudKey, {
          ...getMobileCloudRequestOptions(options.cloudConfig.allowInsecureHttp),
          token: options.cloudConfig.token,
          timeoutMs: 30_000,
          fetcher: options.fetcher,
        });
      }
    }
    : undefined;

  const result = await runAttachmentCleanupLifecycle({
    appData: options.appData,
    maxAttachmentTargets: ATTACHMENT_CLEANUP_BATCH_LIMIT,
    beforeEachAttachment: options.ensureLocalSnapshotFresh,
    beforeEachRemoteDelete: options.ensureLocalSnapshotFresh,
    deleteLocalAttachment: deleteAttachmentFile,
    deleteRemoteAttachment,

    shouldRetainRemoteAttachment: options.backend === 'file' ? () => true : undefined,
    isRemoteMissingError: (error) => getErrorStatus(error) === 404,
    onRemoteAttachmentMissing: (target) => {
      options.logSyncInfo('Remote attachment already missing during cleanup', {
        cloudKey: target.cloudKey,
      });
    },
    onRemoteDeleteError: (_target, error) => {
      options.logSyncWarning('Failed to delete remote attachment', error);
    },
    onBatchLimitReached: ({ limit, total, fresh }) => {
      options.logSyncInfo('Attachment cleanup batch limit reached', {
        releaseCheck: 'v1.3.5/cleanup-batch-fresh-first',
        limit: String(limit),
        total: String(total),
        fresh: String(fresh),
      });
    },
  });
  return {
    appData: result.appData,
    shouldInvalidateFastSyncState: result.shouldInvalidateFastSyncState,
  };
};
