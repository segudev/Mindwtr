import type { AppData, Attachment } from './types';
import { applyAttachmentContentStat, type LocalFileStat } from './attachment-change-detection';
import { computeSha256Hex, isSha256Hex } from './attachment-hash';
import { buildCloudKey, buildFileSyncGenerationCloudKey, extractExtension } from './attachment-paths';
import {
  applyAttachmentPatches,
  collectAttachmentsById,
  CloudHostUploadLimitError,
  assertBufferedAttachmentUploadSize,
  isAttachmentUploadAdmissionError,
  MAX_FILE_SYNC_BUFFERED_PLAINTEXT_BYTES,
  reportProgress,
  validateAttachmentHash,
  type AttachmentDownloadExpectation,
  type AttachmentTransferAdmission,
} from './attachment-transfer';
import { validateAttachmentForUpload } from './attachment-validation';
import {
  ATTACHMENT_UPLOAD_REFUSAL_MAX_ATTEMPTS,
} from './attachment-upload-refusal';
import { cloudAttachmentExists, cloudGetFile, cloudPutFile, isBlockedAttachmentContentRefusal } from './cloud';
import { isAbortError, isHostResponseTooLargeError } from './http-utils';
import { withRetry } from './retry-utils';
import { inspectSyncArtifact, type SyncKeyMaterial } from './sync-crypto';
import { compareSyncTransitionEntryNames, isSyncEncryptionPartlyEncryptedError, SyncEncryptionPartlyEncryptedError } from './sync-encryption';
import {
  getMobileCloudRequestOptions,
} from './mobile-sync-utils';
import {
  DEFAULT_ATTACHMENT_CONTENT_TYPE,
  FILE_BACKEND_VALIDATION_CONFIG,
  getAttachmentLocalStatus,
  getSafDocumentName,
  isHttpAttachmentUri,
  toAttachmentArrayBuffer,
  type MobileAttachmentFiles,
  type MobileAttachmentFileSystemPort,
} from './mobile-attachment-files';
import {
  assertAttachmentSyncNotAborted,
  CLOUD_ATTACHMENT_PRESENCE_MAX_CHECKS_PER_PASS,
  isAttachmentSyncAbortError,
  resolveAttachmentDownloadTargetPath,
  type MobileAttachmentCommon,
} from './mobile-attachment-common';
import type { MobileAttachmentInstaller } from './mobile-attachment-installer';
import type { MobileCloudSyncConfig, MobileSyncLogPort } from './mobile-sync-service';

export type MobileAttachmentBackendsCoreFunctions = {
  withRetry: typeof withRetry;
  cloudAttachmentExists: typeof cloudAttachmentExists;
  cloudGetFile: typeof cloudGetFile;
  cloudPutFile: typeof cloudPutFile;

  maxFileSyncBufferedPlaintextBytes(): number;
};

const CORE_FUNCTIONS: MobileAttachmentBackendsCoreFunctions = {
  withRetry,
  cloudAttachmentExists,
  cloudGetFile,
  cloudPutFile,
  maxFileSyncBufferedPlaintextBytes: () => MAX_FILE_SYNC_BUFFERED_PLAINTEXT_BYTES,
};

export type MobileAttachmentBackendsHost = {

  fs: MobileAttachmentFileSystemPort;
  files: MobileAttachmentFiles;
  common: MobileAttachmentCommon;

  installer: Pick<
    MobileAttachmentInstaller,
    | 'abandonFileSyncAttachmentPublication'
    | 'clearFileSyncAttachmentPublicationRecovery'
    | 'claimFileSyncAttachmentPublication'
    | 'completeFileSyncAttachmentPublication'
    | 'hashAttachmentFileGeneration'
    | 'publishImmutableAttachmentFileGeneration'
    | 'recoverFileSyncAttachmentPublications'
    | 'reserveFileSyncAttachmentPublication'
    | 'retainFileSyncAttachmentPublicationForInvalidTarget'
  >;
  log: Pick<MobileSyncLogPort, 'sanitize'>;

  maxCloudBufferedUploadBytes?: number;
  eagerFileSyncDownloads?: boolean;
  core?: Partial<MobileAttachmentBackendsCoreFunctions>;
};

export type CloudAttachmentSyncOptions = {
  activationProbe?: boolean;

  transferAdmission?: AttachmentTransferAdmission;
  assertCurrent?: () => void;
  phase?: 'prepare' | 'post-merge';
  signal?: AbortSignal;
};

const downloadFilename = (attachment: Attachment): string => (
  attachment.cloudKey?.split('/').pop() || `${attachment.id}${extractExtension(attachment.title)}`
);

type PendingUploadMutation = {
  attachment: Attachment;
  cloudKey: string;
  fileHash: string;
  stat: LocalFileStat;
  fileSize?: number;
  totalBytes: number;
};

const abortCheck = (message: string) => (signal?: AbortSignal): void => {
  if (!signal?.aborted) return;
  const error = new Error(message);
  error.name = 'AbortError';
  throw error;
};

const assertCloudNotAborted = abortCheck('Attachment upload aborted');

const isAbortLikeError = (error: unknown, signal?: AbortSignal): boolean => (
  Boolean(signal?.aborted) || isAbortError(error)
);

export const createMobileAttachmentBackends = (host: MobileAttachmentBackendsHost) => {
  const core: MobileAttachmentBackendsCoreFunctions = { ...CORE_FUNCTIONS, ...host.core };
  const { fs, files, common, installer } = host;

  const maxCloudBufferedUploadBytes = host.maxCloudBufferedUploadBytes;
  if (maxCloudBufferedUploadBytes !== undefined
    && (!Number.isSafeInteger(maxCloudBufferedUploadBytes) || maxCloudBufferedUploadBytes <= 0)) {
    throw new Error('Cloud buffered upload capability is invalid');
  }

  const runCloudAttachmentPass = async (
    appData: AppData,
    cloudConfig: MobileCloudSyncConfig,
    baseSyncUrl: string,
    options: CloudAttachmentSyncOptions = {}
  ): Promise<AppData | false> => {
    await common.assertEncryptionPosture(null);
    const attachmentsDir = await files.getAttachmentsDir();

    const attachmentsById = collectAttachmentsById(appData);

    const allPatches = await common.migrateAttachmentsLocallyBeforeSync(attachmentsById, options.signal, maxCloudBufferedUploadBytes);
    const recordPatch = (attachment: Attachment): void => {
      allPatches.set(attachment.id, attachment);
      attachmentsById.set(attachment.id, attachment);
    };

    const pendingUploadMutations: PendingUploadMutation[] = [];
    const cloudRequestOptions = getMobileCloudRequestOptions(cloudConfig.allowInsecureHttp);

    const reconcilePresence = options.activationProbe || await files.isAttachmentPresenceReconciliationDue();
    const presenceProven = !reconcilePresence || await common.reconcileRemoteAttachmentPresence({
      label: 'Cloud',
      attachmentsById,
      recordPatch,
      signal: options.signal,
      maxChecks: CLOUD_ATTACHMENT_PRESENCE_MAX_CHECKS_PER_PASS,
      createProbe: async () => (attachment) => core.cloudAttachmentExists(
        `${baseSyncUrl}/${attachment.cloudKey}`,
        {
          ...cloudRequestOptions,
          token: cloudConfig.token,
          ...(options.signal ? { signal: options.signal } : {}),

          partialBodyReads: false,
          onHeadUnsupported: () => files.logAttachmentInfo('Sync server is too old for attachment presence checks', {
            reason: 'no-head-route',
          }),
        },
      ),
    });

    for (const original of attachmentsById.values()) {
      if (original.kind !== 'file') continue;
      if (original.deletedAt) continue;

      const attachment: Attachment = { ...original };

      const uri = attachment.uri || '';
      const isHttp = isHttpAttachmentUri(uri);
      const hasLocalPath = Boolean(uri) && !isHttp;
      const localPresence = hasLocalPath
        ? await files.getLocalAttachmentPresence(uri)
        : 'confirmed-not-found';
      if (localPresence === 'unreadable') continue;
      const existsLocally = localPresence === 'present';

      if (
        options.phase !== 'prepare'
        && attachment.pendingContentUpload === true
        && !existsLocally
      ) continue;
      const nextStatus = getAttachmentLocalStatus(uri, localPresence);
      if (attachment.localStatus !== nextStatus) {
        attachment.localStatus = nextStatus;
        recordPatch(attachment);
      }

      const mayUploadLocalFile = hasLocalPath
        && existsLocally
        && !isHttp
        && files.canUploadAttachmentFrom(uri);
      if (
        options.phase === 'prepare'
        && (attachment.cloudKey || attachment.pendingContentUpload === true)
        && mayUploadLocalFile
      ) {
        if (await common.prepareBespokeAttachmentContentCandidate(attachment, uri, maxCloudBufferedUploadBytes)) {
          recordPatch(attachment);
        }
      }

      let remoteWinnerExpectation: AttachmentDownloadExpectation | undefined;
      if (
        !options.activationProbe
        && options.phase === 'post-merge'
        && attachment.cloudKey
        && mayUploadLocalFile
        && attachment.pendingContentUpload !== true
      ) {
        const contentCheck = await common.checkBespokeAttachmentRemoteWinner(attachment, uri, maxCloudBufferedUploadBytes);
        if (contentCheck.metadataChanged) recordPatch(attachment);
        if (contentCheck.kind === 'local-edit-race') {
          files.logAttachmentWarn(`Skipped remote attachment replacement after a local edit race (${attachment.id})`);
        } else if (contentCheck.kind === 'download') {
          remoteWinnerExpectation = contentCheck.expectation;
        }
      }

      if (
        options.activationProbe
        && options.phase !== 'prepare'
        && attachment.cloudKey
        && !existsLocally
        && !isHttp
        && attachmentsDir
      ) {
        try {
          assertCloudNotAborted(options.signal);
          reportProgress(attachment.id, 'download', 0, attachment.size ?? 0, 'active');
          const data = await core.cloudGetFile(
            `${baseSyncUrl}/${attachment.cloudKey}`,
            options.signal
              ? { ...cloudRequestOptions, token: cloudConfig.token, signal: options.signal }
              : { ...cloudRequestOptions, token: cloudConfig.token },
          );
          const bytes = new Uint8Array(data);
          await validateAttachmentHash(attachment, bytes);
          const fileHash = await computeSha256Hex(bytes);
          if (!fileHash) throw new Error('Attachment download hash is unavailable');
          const targetUri = `${attachmentsDir}${downloadFilename(attachment)}`;
          assertCloudNotAborted(options.signal);
          const installed = await common.installAttachmentDownloadBytes(
            attachment,
            attachmentsDir,
            targetUri,
            bytes,
            { kind: 'absent' },
            options.signal,
          );
          if (!installed) {
            reportProgress(
              attachment.id,
              'download',
              0,
              attachment.size ?? 0,
              'failed',
              'Local attachment changed during download',
            );
            files.logAttachmentWarn(`Skipped candidate attachment download after a native conflict (${attachment.id})`);
            continue;
          }
          attachment.uri = targetUri;
          attachment.fileHash = attachment.fileHash || fileHash;
          attachment.localStatus = 'available';
          recordPatch(attachment);
          reportProgress(attachment.id, 'download', bytes.length, bytes.length, 'completed');
        } catch (error) {
          if (isHostResponseTooLargeError(error)) throw error;
          if (isAbortLikeError(error, options.signal)) throw error;
          reportProgress(
            attachment.id,
            'download',
            0,
            attachment.size ?? 0,
            'failed',
            error instanceof Error ? error.message : String(error),
          );
          files.logAttachmentWarn(`Failed to prove candidate attachment ${attachment.id}`, error);
        }
        continue;
      }

      if (remoteWinnerExpectation && attachmentsDir && attachment.cloudKey) {
        try {
          assertCloudNotAborted(options.signal);
          reportProgress(attachment.id, 'download', 0, attachment.size ?? 0, 'active');
          const data = await core.cloudGetFile(
            `${baseSyncUrl}/${attachment.cloudKey}`,
            options.signal
              ? { ...cloudRequestOptions, token: cloudConfig.token, signal: options.signal }
              : { ...cloudRequestOptions, token: cloudConfig.token },
          );
          const bytes = new Uint8Array(data);
          await validateAttachmentHash(attachment, bytes);
          assertCloudNotAborted(options.signal);
          const installed = await common.installAttachmentDownloadBytes(
            attachment,
            attachmentsDir,
            uri,
            bytes,
            remoteWinnerExpectation,
            options.signal,
          );
          if (!installed) {
            files.logAttachmentWarn(`Skipped remote attachment replacement after a native conflict (${attachment.id})`);
            continue;
          }
          attachment.localStatus = 'available';
          await common.refreshBespokeAttachmentDownloadedContentStat(attachment, uri);
          recordPatch(attachment);
          reportProgress(attachment.id, 'download', bytes.length, bytes.length, 'completed');
        } catch (error) {
          if (isHostResponseTooLargeError(error)) throw error;
          if (isAbortLikeError(error, options.signal)) throw error;
          reportProgress(
            attachment.id,
            'download',
            0,
            attachment.size ?? 0,
            'failed',
            error instanceof Error ? error.message : String(error),
          );
          files.logAttachmentWarn(`Failed to download remote attachment winner ${attachment.id}`, error);
        }
        continue;
      }

      if (
        options.phase !== 'prepare'
        && (!attachment.cloudKey || attachment.pendingContentUpload === true)
        && mayUploadLocalFile
      ) {
        if (!files.uploadFailures.mayUpload(attachment, options)) continue;
        if (!options.activationProbe && options.transferAdmission) {
          if (options.transferAdmission.has(attachment, 'upload')) continue;
          options.transferAdmission.record(attachment, 'upload');
        }
        let shouldPropagateError = false;
        let snapshot: Awaited<ReturnType<typeof common.createMobileAttachmentUploadSnapshot>> = null;
        try {
          assertCloudNotAborted(options.signal);
          try {
            options.assertCurrent?.();
          } catch (error) {
            shouldPropagateError = true;
            throw error;
          }
          snapshot = await common.createMobileAttachmentUploadSnapshotWithLimit(uri, attachment, maxCloudBufferedUploadBytes);
          if (!snapshot) continue;
          if (
            attachment.pendingContentUpload === true
            && snapshot.fileHash !== attachment.fileHash?.trim().toLowerCase()
          ) {
            continue;
          }
          const fileSize = snapshot.stat.size;

          const validation = await validateAttachmentForUpload(attachment, fileSize);
          if (!validation.valid) {
            files.logAttachmentWarn(`Attachment validation failed (${validation.error}) for ${attachment.id}`);
            continue;
          }
          const totalBytes = Math.max(0, Number(fileSize ?? 0));
          reportProgress(attachment.id, 'upload', 0, totalBytes, 'active');
          const cloudKey = buildCloudKey(attachment);
          const uploadUrl = `${baseSyncUrl}/${cloudKey}`;
          try {
          } catch (error) {
            shouldPropagateError = true;
            throw error;
          }

          assertCloudNotAborted(options.signal);
          const readResult = await files.readAttachmentBytesForUpload(snapshot.sourcePath);
          if (readResult.readFailed) throw readResult.error;
          if (maxCloudBufferedUploadBytes !== undefined) {
            assertBufferedAttachmentUploadSize(readResult.data.byteLength, maxCloudBufferedUploadBytes);
          }
          const buffer = toAttachmentArrayBuffer(readResult.data);
          try {
          } catch (error) {
            shouldPropagateError = true;
            throw error;
          }
          await common.assertEncryptionPosture(null);
          await core.cloudPutFile(
            uploadUrl,
            buffer,
            attachment.mimeType || DEFAULT_ATTACHMENT_CONTENT_TYPE,
            options.signal
              ? { ...cloudRequestOptions, token: cloudConfig.token, signal: options.signal }
              : { ...cloudRequestOptions, token: cloudConfig.token }
          );
          try {
            options.assertCurrent?.();
          } catch (error) {
            shouldPropagateError = true;
            throw error;
          }
          pendingUploadMutations.push({
            attachment,
            cloudKey,
            fileHash: snapshot.fileHash,
            stat: snapshot.stat,
            fileSize: Number.isFinite(fileSize ?? NaN) ? Number(fileSize) : undefined,
            totalBytes,
          });
        } catch (error) {
          if (isHostResponseTooLargeError(error)) throw error;
          if (maxCloudBufferedUploadBytes !== undefined && isAttachmentUploadAdmissionError(error)) throw error;
          if (shouldPropagateError || isAbortLikeError(error, options.signal)) {

            throw error;
          }
          const status = Number((error as { status?: unknown } | null)?.status);

          const refusesTheseBytes = status === 413
            || (status === 400 && isBlockedAttachmentContentRefusal(error));
          if (refusesTheseBytes && !options.activationProbe) {
            const reason = status === 413 ? 'server_file_too_large' : 'server_rejected';
            const failure = files.uploadFailures.recordFailure(attachment, reason);
            if (failure.mutated) recordPatch(attachment);
            reportProgress(attachment.id, 'upload', 0, attachment.size ?? 0, 'failed', `Attachment upload refused (${reason}) for ${attachment.id}`
              + ` [attempt ${failure.attempts}/${ATTACHMENT_UPLOAD_REFUSAL_MAX_ATTEMPTS}]`);
            files.logAttachmentWarn(failure.logMessage, undefined, failure.logFields);
            if (
              failure.reachedLimit
              && !failure.mutated
              && attachment.pendingContentUpload === true
              && attachment.cloudKey !== undefined
            ) {
              files.logAttachmentWarn(
                'Attachment replacement retained after upload refusal',
                undefined,
                { releaseCheck: 'v1.3.2/attachment-replacement-held' },
              );
            }
            continue;
          }
          reportProgress(
            attachment.id,
            'upload',
            0,
            attachment.size ?? 0,
            'failed',
            error instanceof Error ? error.message : String(error)
          );
          files.logAttachmentWarn(`Failed to upload attachment ${attachment.id}`, error);
        } finally {
          if (snapshot) {
            await snapshot.dispose().catch((error) => {
              files.logAttachmentWarn(`Failed to clean up attachment upload snapshot ${attachment.id}`, error);
            });
          }
        }
      }
    }

    for (const pending of pendingUploadMutations) {
      files.uploadFailures.succeeded(pending.attachment.id);
      pending.attachment.cloudKey = pending.cloudKey;
      pending.attachment.pendingContentUpload = undefined;
      applyAttachmentContentStat(pending.attachment, pending.stat, pending.fileHash);
      if (!Number.isFinite(pending.attachment.size ?? NaN) && Number.isFinite(pending.fileSize ?? NaN)) {
        pending.attachment.size = Number(pending.fileSize);
      }
      pending.attachment.localStatus = 'available';
      recordPatch(pending.attachment);
      reportProgress(pending.attachment.id, 'upload', pending.totalBytes, pending.totalBytes, 'completed');
    }

    if (reconcilePresence && presenceProven && !options.activationProbe) {
      await files.markAttachmentPresenceReconciled();
    }

    const nextData = applyAttachmentPatches(appData, allPatches);
    return nextData !== appData ? nextData : false;
  };

  const syncCloudAttachments = async (
    ...args: Parameters<typeof runCloudAttachmentPass>
  ): Promise<AppData | false> => {
    try {
      return await runCloudAttachmentPass(...args);
    } catch (error) {
      if (isHostResponseTooLargeError(error)) {
        try {
          files.logAttachmentWarn('Cloud host response limit refused', undefined, {
            releaseCheck: 'v1.3.5/cloud-host-response-limit', operation: 'response', outcome: 'refused',
          });
        } catch {

        }
        throw error;
      }
      if (maxCloudBufferedUploadBytes !== undefined && isAttachmentUploadAdmissionError(error)) {
        try {
          files.logAttachmentWarn('Cloud host upload admission refused', undefined, {
            releaseCheck: 'v1.3.5/cloud-host-upload-limit', operation: 'upload', outcome: 'refused',
          });
        } catch {

        }
        throw new CloudHostUploadLimitError();
      }
      throw error;
    }
  };

  const syncFileAttachments = async (
    appData: AppData,
    syncPath: string,
    signal?: AbortSignal,
    options: {
      activationProbe?: boolean;
      phase?: 'prepare' | 'post-merge';

      material?: SyncKeyMaterial | null;

      transferAdmission?: AttachmentTransferAdmission;
    } = {}
  ): Promise<AppData | false> => {
    class FileSyncGenerationIntegrityError extends Error {
      constructor(message: string, options?: { cause?: unknown }) {
        super(message);
        this.name = 'FileSyncGenerationIntegrityError';
        if (options) (this as Error & { cause?: unknown }).cause = options.cause;
      }
    }

    assertAttachmentSyncNotAborted(signal);
    await common.assertEncryptionPosture(options.material);
    const syncDir = await files.resolveFileSyncDir(syncPath);
    if (!syncDir) return false;

    if (syncDir.type === 'file') {
      await installer.recoverFileSyncAttachmentPublications(syncDir.attachmentsDirUri);
    }

    assertAttachmentSyncNotAborted(signal);
    const attachmentsDir = await files.getAttachmentsDir();
    if (!attachmentsDir) return false;

    const attachmentsById = collectAttachmentsById(appData);
    const computeManagedAttachmentFileHash = async (path: string): Promise<string | null> => {
      try {
        return (await installer.hashAttachmentFileGeneration(path)).sha256;
      } catch (error) {
        files.logAttachmentWarn('Failed to hash managed attachment file natively', error);
        return null;
      }
    };

    let safEntriesByName: Map<string, string> | null = null;

    let safEntrySizes = new Map<string, number | null>();
    let safEntryDirectories = new Set<string>();
    const refreshSafEntriesByName = async (): Promise<Map<string, string>> => {
      const inventory = await files.inspectSafDirectoryEntriesByName(syncDir.attachmentsDirUri);
      if (inventory.status === 'unreadable') {
        throw new Error('SAF attachment inventory is unreadable');
      }
      safEntriesByName = inventory.entries;
      safEntrySizes = inventory.sizes;
      safEntryDirectories = inventory.directories;
      return inventory.entries;
    };
    const getSafEntriesByName = async (): Promise<Map<string, string>> => (
      safEntriesByName ?? refreshSafEntriesByName()
    );

    type ListedEntry = { uri: string; size: () => Promise<number | null>; directory: () => Promise<boolean> };
    const statPathEntry = (uri: string) => fs.getInfo(uri).catch((): { exists?: boolean; isDirectory?: boolean; size?: number } => ({}));
    const listFolder = async (dirUri: string, top: boolean): Promise<Map<string, ListedEntry>> => {
      const listed = new Map<string, ListedEntry>();
      if (syncDir.type === 'saf') {
        const inventory = top ? null : await files.inspectSafDirectoryEntriesByName(dirUri);
        if (inventory?.status === 'unreadable') return listed;
        const entries = top ? await getSafEntriesByName() : inventory!.status === 'available' ? inventory!.entries : new Map<string, string>();
        const sizes = top ? safEntrySizes : inventory?.status === 'available' ? inventory.sizes : new Map<string, number | null>();
        const folders = top ? safEntryDirectories : inventory?.status === 'available' ? inventory.directories : new Set<string>();
        for (const [name, uri] of entries) {
          listed.set(name, { uri, size: async () => sizes.get(name) ?? null, directory: async () => folders.has(name) });
        }
      } else {
        const base = dirUri.endsWith('/') ? dirUri : `${dirUri}/`;
        for (const name of await fs.readDirectory(base)) {
          const uri = `${base}${name}`;
          listed.set(name, {
            uri,
            size: async () => { const info = await statPathEntry(uri); return info.exists && typeof info.size === 'number' ? info.size : null; },
            directory: async () => (await statPathEntry(uri)).isDirectory === true,
          });
        }
      }
      return listed;
    };
    const isRecoveryFolderName = (name: string) => (
      name.startsWith('.mindwtr-encryption-stage-') || name.startsWith('.mindwtr-encryption-quarantine-')
    );
    const isTransitionScratch = (name: string) => name.includes('.mindwtr-et-') || name.endsWith('.enctransition');

    const isNotAttachment = (name: string) => name === '.mindwtr-attachment-installer.lock' || isTransitionScratch(name) || isRecoveryFolderName(name);

    const isEntryGoneError = (error: unknown): boolean => {
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code.toUpperCase() : '';
      if (code === 'ENOENT' || code === 'ERR_FILE_NOT_FOUND') return true;
      return /\bENOENT\b|no such file or directory|FileNotFoundException|missing file/i.test(error instanceof Error ? error.message : String(error ?? ''));
    };
    const sortedNames = (listed: Map<string, ListedEntry>) => [...listed.keys()].sort(compareSyncTransitionEntryNames);
    let folderProvenPlaintext = false;
    const assertFolderHoldsNoCiphertext = async (): Promise<void> => {
      if (options.material || folderProvenPlaintext) return;
      const top = await listFolder(syncDir.attachmentsDirUri, true);
      const plaintextSizes = new Map<string, number | null>();
      for (const item of [...appData.tasks, ...appData.projects]) {
        for (const attachment of item.attachments ?? []) {
          if (attachment.kind !== 'file' || !attachment.cloudKey) continue;
          plaintextSizes.set(remoteFilenameFor(attachment.cloudKey, attachment), typeof attachment.size === 'number' ? attachment.size : null);
        }
      }
      const coreOrder = sortedNames(top).filter((name) => !isNotAttachment(name));
      const judged = new Map<string, ListedEntry>();
      for (const name of [coreOrder[0], coreOrder[coreOrder.length - 1], ...coreOrder.filter((each) => plaintextSizes.has(each))]) {
        if (name !== undefined) judged.set(name, top.get(name)!);
      }

      let folder = top;
      let prefix = '';
      for (let depth = 0; depth < 8; depth += 1) {
        const first = sortedNames(folder).find((name) => !isNotAttachment(name));
        if (first === undefined) break;
        const entry = folder.get(first)!;
        if (!(await entry.directory())) {
          judged.set(`${prefix}${first}`, entry);
          break;
        }
        folder = await listFolder(entry.uri, false);
        prefix = `${prefix}${first}/`;
      }
      for (const [name, entry] of judged) {
        assertAttachmentSyncNotAborted(signal);
        const plaintextSize = plaintextSizes.get(name);
        if (typeof plaintextSize === 'number' && await entry.size() === plaintextSize) continue;

        if (await entry.directory()) continue;

        const head = await fs.readBytesRange(entry.uri, 0, 64).catch((error: unknown) => {
          if (isEntryGoneError(error)) return null;
          throw error;
        });
        if (!head || inspectSyncArtifact(head).kind === 'plaintext') continue;
        files.logAttachmentWarn('File Sync attachment upload refused: the folder holds encrypted attachments', undefined, {
          releaseCheck: 'v1.3.8/file-partly-encrypted-upload',
        });
        throw new SyncEncryptionPartlyEncryptedError();
      }
      folderProvenPlaintext = true;
    };
    const remoteFilenameFor = (cloudKey: string, attachment: { id: string; title: string }): string =>
      cloudKey.split('/').pop() || `${attachment.id}${extractExtension(attachment.title)}`;

    const reconcilePresence = options.activationProbe || await files.isAttachmentPresenceReconciliationDue();
    const migrateAttachmentLocally = files.createAttachmentLocalMigrationLimiter();

    const allPatches = new Map<string, Attachment>();
    for (const original of attachmentsById.values()) {
      assertAttachmentSyncNotAborted(signal);
      if (original.kind !== 'file' || original.deletedAt) continue;
      const attachment: Attachment = { ...original };
      let patched = false;
      if (files.attachmentNeedsManagedLocalCopy(attachment)) {
        const sourcePresence = await files.getLocalAttachmentPresence(attachment.uri || '');
        if (sourcePresence === 'unreadable') {
          attachmentsById.delete(attachment.id);
          continue;
        }
        if (sourcePresence === 'present') {
          const localMigration = await migrateAttachmentLocally(attachment);
          if (localMigration.migrated) patched = true;
          if (localMigration.skipped) {
            attachmentsById.delete(attachment.id);
            continue;
          }
        }
      }

      const uri = attachment.uri || '';
      const isHttp = isHttpAttachmentUri(uri);
      const hasLocal = Boolean(uri) && !isHttp;
      const localPresence = hasLocal
        ? await files.getLocalAttachmentPresence(uri)
        : 'confirmed-not-found';
      if (localPresence === 'unreadable') {
        attachmentsById.delete(attachment.id);
        continue;
      }
      if (reconcilePresence && localPresence === 'present' && attachment.pendingContentUpload !== true) {
        const cloudKey = attachment.cloudKey || buildCloudKey(attachment);
        const filename = remoteFilenameFor(cloudKey, attachment);
        const remotePresence = syncDir.type === 'file'
          ? await files.getLocalAttachmentPresence(`${syncDir.attachmentsDirUri}${filename}`)
          : (await getSafEntriesByName()).has(filename) ? 'present' : 'confirmed-not-found';
        if (remotePresence === 'confirmed-not-found' && attachment.cloudKey !== undefined) {
          attachment.cloudKey = undefined;
          patched = true;
        }
      }

      if (patched) {
        allPatches.set(attachment.id, attachment);
        attachmentsById.set(attachment.id, attachment);
      }
    }

    if (reconcilePresence && !options.activationProbe) {
      await files.markAttachmentPresenceReconciled();
    }

    const { patches } = await common.runMobileAttachmentLifecycle({
      attachmentsById,
      getLocalFilePresence: files.getLocalAttachmentPresence,
      deferUploads: options.phase === 'prepare',
      admission: options.activationProbe ? undefined : options.transferAdmission,
      getLocalFileStat: (path) => files.statAttachmentFile(path),
      computeLocalFileHash: (path) => computeManagedAttachmentFileHash(path),
      maxBufferedUploadBytes: core.maxFileSyncBufferedPlaintextBytes(),
      contentChangePhase: options.phase,
      isFatalError: (error) => (
        isAttachmentSyncAbortError(error, signal)
        || isAttachmentUploadAdmissionError(error)
        || isSyncEncryptionPartlyEncryptedError(error)
      ),

      onDownload: async (attachment, expectation) => {
        if (!attachment.cloudKey) return false;
        const filename = remoteFilenameFor(attachment.cloudKey, attachment);
        const remoteUri = syncDir.type === 'file'
          ? `${syncDir.attachmentsDirUri}${filename}`
          : (await getSafEntriesByName()).get(filename) ?? null;
        const remotePresence = syncDir.type === 'saf'
          ? remoteUri ? 'present' : 'confirmed-not-found'
          : remoteUri
            ? await files.getLocalAttachmentPresence(remoteUri)
            : 'confirmed-not-found';
        if (remotePresence === 'unreadable') {
          throw new Error('Attachment remote presence is unreadable');
        }
        const remoteExists = remotePresence === 'present';
        if (
          (attachment.pendingContentUpload === true || expectation.kind === 'present'
            || (host.eagerFileSyncDownloads === true && !options.activationProbe))
          && remoteUri
          && remoteExists
        ) {
          let stagedPath: string | null = null;
          let installHelperOwnsStage = false;
          try {
            assertAttachmentSyncNotAborted(signal);
            stagedPath = await common.copyAttachmentDownloadToStage(attachment, attachmentsDir, remoteUri);
            let expectedStagedHash = !options.material && isSha256Hex(attachment.fileHash)
              ? attachment.fileHash.toLowerCase()
              : null;
            let downloadedSize: number | null = null;
            if (!expectedStagedHash) {
              const wireBytes = await common.readAttachmentDownloadStageBytes(stagedPath);
              const plaintextBytes = await common.openAttachmentBytesFromDownload(wireBytes, options.material, attachment.cloudKey);
              const plaintextHash = await computeSha256Hex(plaintextBytes);
              if (!plaintextHash) throw new Error('Attachment download hash is unavailable');
              await validateAttachmentHash(attachment, plaintextBytes);
              if (plaintextBytes !== wireBytes) {
                await files.writeBytesSafely(stagedPath, plaintextBytes);
              }
              expectedStagedHash = plaintextHash;
              downloadedSize = plaintextBytes.byteLength;
            } else if (!Number.isFinite(attachment.size ?? NaN)) {
              const stagedInfo = await fs.getInfo(stagedPath);
              downloadedSize = stagedInfo.exists && typeof stagedInfo.size === 'number'
                ? stagedInfo.size
                : null;
            }
            assertAttachmentSyncNotAborted(signal);
            const targetUri = resolveAttachmentDownloadTargetPath(
              attachment,
              `${attachmentsDir}${filename}`,
              expectation,
            );
            installHelperOwnsStage = true;
            const installed = await common.installStagedAttachmentDownload({
              attachment,
              stagedPath,
              targetPath: targetUri,
              expectation,
              signal,
              expectedStagedHash,
            });
            if (!installed) return false;
            attachment.uri = targetUri;
            attachment.localStatus = 'available';
            if (!Number.isFinite(attachment.size ?? NaN) && downloadedSize != null) {
              attachment.size = downloadedSize;
            }
            return true;
          } catch (error) {
            if (stagedPath && !installHelperOwnsStage) {
              await common.deleteAttachmentDownloadStageBestEffort(stagedPath);
            }
            throw error;
          }
        }
        if (!options.activationProbe) return false;
        if (!remoteExists) {

          files.logAttachmentWarn('File Sync activation left an attachment the folder does not hold yet', undefined, {
            releaseCheck: 'v1.3.0/mobile-file-activation-absent-blob',
          });
          return false;
        }
        attachment.localStatus = 'available';
        return true;
      },
      onDownloadError: () => {},
      onUpload: async (attachment, localPath, snapshot) => {
        if (!snapshot) throw new Error('Immutable attachment upload snapshot is unavailable');
        await assertFolderHoldsNoCiphertext();
        const cloudKey = buildFileSyncGenerationCloudKey(attachment, snapshot.fileHash);
        const recordPublishedGeneration = (): void => {
          attachment.cloudKey = cloudKey;
        };
        const filename = remoteFilenameFor(cloudKey, attachment);
        const size = await files.getAttachmentByteSize(attachment, localPath);
        if (size != null) {
          const validation = await validateAttachmentForUpload(attachment, size, FILE_BACKEND_VALIDATION_CONFIG);
          if (!validation.valid) {
            files.logAttachmentWarn(`Attachment validation failed (${validation.error}) for ${attachment.id}`);
            return false;
          }
        }
        const material = options.material ?? null;
        const verifyPublishedGeneration = async (targetUri: string): Promise<void> => {
          const wireBytes = await files.readFileAsBytes(targetUri);
          try {
            const plaintextBytes = await common.openAttachmentBytesFromDownload(wireBytes, material, cloudKey);
            const actualHash = await computeSha256Hex(plaintextBytes);
            if (actualHash?.toLowerCase() !== snapshot.fileHash.toLowerCase()) {
              throw new Error('plaintext digest mismatch');
            }
          } catch (error) {
            throw new FileSyncGenerationIntegrityError(
              'File Sync attachment generation failed integrity verification',
              { cause: error },
            );
          }
        };
        const wireBytes = await common.sealAttachmentBytesForUpload(await files.readFileAsBytes(localPath), material, cloudKey);
        if (syncDir.type === 'file') {
          const targetUri = `${syncDir.attachmentsDirUri}${filename}`;
          const wireHash = await computeSha256Hex(wireBytes);
          if (!wireHash) throw new Error('File Sync attachment stage could not be hashed');
          const initialPresence = await files.getLocalAttachmentPresence(targetUri);
          if (initialPresence === 'unreadable') {
            throw new Error('File Sync attachment generation is unreadable');
          }
          if (initialPresence === 'confirmed-not-found') {

            await installer.clearFileSyncAttachmentPublicationRecovery(targetUri);
          }
          if (initialPresence === 'present') {
            try {
              await verifyPublishedGeneration(targetUri);
              await installer.clearFileSyncAttachmentPublicationRecovery(targetUri);
              recordPublishedGeneration();
              return true;
            } catch (error) {
              if (!(error instanceof FileSyncGenerationIntegrityError)) throw error;
            }
          }

          const reservation = await installer.reserveFileSyncAttachmentPublication(targetUri, wireHash);
          const stagedUri = reservation.stagedPath;
          try {
            assertAttachmentSyncNotAborted(signal);
            await fs.writeBytes(stagedUri, wireBytes);
            await verifyPublishedGeneration(stagedUri);
            await installer.claimFileSyncAttachmentPublication(reservation);
          } catch (error) {
            await installer.abandonFileSyncAttachmentPublication(reservation).catch(() => undefined);
            throw error;
          }

          const currentPresence = await files.getLocalAttachmentPresence(targetUri);
          if (currentPresence === 'unreadable') {
            throw new Error('File Sync attachment generation is unreadable');
          }
          if (currentPresence === 'present') {
            try {
              await verifyPublishedGeneration(targetUri);
              await installer.completeFileSyncAttachmentPublication(reservation);
              recordPublishedGeneration();
              return true;
            } catch (error) {
              if (!(error instanceof FileSyncGenerationIntegrityError)) throw error;
            }
          }

          assertAttachmentSyncNotAborted(signal);
          const publication = await installer.publishImmutableAttachmentFileGeneration(
            stagedUri,
            targetUri,
            wireHash,
          );
          if (publication.status === 'alreadyExists') {
            try {
              await verifyPublishedGeneration(targetUri);
            } catch (error) {
              if (error instanceof FileSyncGenerationIntegrityError) {
                await installer.retainFileSyncAttachmentPublicationForInvalidTarget(reservation);
              }
              throw error;
            }
          }
          try {
            await verifyPublishedGeneration(targetUri);
          } catch (error) {
            if (error instanceof FileSyncGenerationIntegrityError) {
              await installer.retainFileSyncAttachmentPublicationForInvalidTarget(reservation);
            }
            throw error;
          }
          await installer.completeFileSyncAttachmentPublication(reservation);
        } else {
          assertAttachmentSyncNotAborted(signal);
          const safEntries = await getSafEntriesByName();
          let targetUri = safEntries.get(filename) ?? null;
          if (targetUri) {
            await verifyPublishedGeneration(targetUri);
            recordPublishedGeneration();
            return true;
          }
          let invocationOwnedTarget: string | null = null;
          const saf = fs.saf();
          if (!saf?.createFile || !saf?.writeBytes) {
            throw new Error('SAF attachment writes are unavailable');
          }
          try {
            assertAttachmentSyncNotAborted(signal);
            try {
              targetUri = await saf.createFile(
                syncDir.attachmentsDirUri,
                filename,
                attachment.mimeType || DEFAULT_ATTACHMENT_CONTENT_TYPE
              );
            } catch (createError) {
              const peerTarget = (await refreshSafEntriesByName()).get(filename) ?? null;
              if (peerTarget) {
                await verifyPublishedGeneration(peerTarget);
                recordPublishedGeneration();
                return true;
              }
              throw createError;
            }
            if (!targetUri) throw new Error('SAF attachment target creation failed');
            invocationOwnedTarget = targetUri;
            if (await getSafDocumentName(saf, targetUri) !== filename) {
              await fs.delete(targetUri).catch(() => undefined);
              invocationOwnedTarget = null;
              const peerTarget = (await refreshSafEntriesByName()).get(filename) ?? null;
              if (peerTarget) {
                await verifyPublishedGeneration(peerTarget);
                recordPublishedGeneration();
                return true;
              }
              throw new Error('SAF provider did not create the requested attachment name');
            }
            assertAttachmentSyncNotAborted(signal);
            await saf.writeBytes(targetUri, wireBytes);
            await verifyPublishedGeneration(targetUri);
            safEntries.set(filename, targetUri);
            invocationOwnedTarget = null;
          } catch (error) {
            if (invocationOwnedTarget) {
              await fs.delete(invocationOwnedTarget).catch(() => undefined);
            }
            throw error;
          }
        }
        recordPublishedGeneration();

        return true;
      },
      onUploadError: (attachment, error) => {
        files.logAttachmentWarn(`Failed to copy attachment ${attachment.id} to sync folder`, error);
      },
    });

    for (const patch of patches.values()) allPatches.set(patch.id, patch);
    const nextData = applyAttachmentPatches(appData, allPatches);
    return nextData !== appData ? nextData : false;
  };

  return {
    syncCloudAttachments,
    syncFileAttachments,
  };
};

export type MobileAttachmentBackends = ReturnType<typeof createMobileAttachmentBackends>;
