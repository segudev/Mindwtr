import { findLiveAttachmentResourceReferences, holdRestoreUndoAttachments, markMissingLocalAttachmentFiles } from './attachment-cleanup';
import type { LocalAttachmentPresence } from './attachment-transfer';
import { MAX_BACKUP_SOURCE_BYTES, serializeBackupData } from './backup-transfer';
import { runSerializedSyncDocumentWriteOperation } from './data-transfer-transaction';
import { formatImportDiagnostic, type ImportDiagnosticTranslator } from './import-diagnostics';
import { applyImportSource, parseImportSource, summarizeBackupMerge } from './import-runner';
import { taskEditValuesEqual } from './json-value-equality';
import { UNDO_LIMIT_EXCEEDED, type NativeReceiptSqliteAdapter } from './native-request-receipts';
import { buildBackupPreviewSummary, buildMergeResultMessage } from './data-transfer-messages';
import { formatRecoverySnapshotLabel } from './recovery-snapshot-names';
import { flushPendingSave, useTaskStore } from './store';
import { markNextLoadAsDocumentReplacement } from './store-settings';
import { stripSensitiveSettings } from './store-helpers';
import { logInfo } from './logger';
import { validateMergedSyncData } from './sync-normalization';
import type { AppData } from './types';

export const MAX_NATIVE_BACKUP_PLAN_BYTES = 512 * 1024 * 1024;
export type NativeBackupDocumentMetadata = { fileName: string; lastModified: number; appVersion: string };
export type NativeBackupOperationReference = { id: string; sha256: string; byteCount: number };
export type NativeBackupJsonDocumentReply = {
    version: 1; operation: 'merge' | 'restore' | 'replace'; snapshotName: string; added: number; updated: number;
};
export type NativeBackupDocumentReply = NativeBackupJsonDocumentReply & { undo?: false };
type Operation = 'merge' | 'restore' | 'replace';
export type NativeBackupDocumentPrepareInput = {
    requestId: string; mode: Operation; snapshotName: string;
    text: string; metadata: NativeBackupDocumentMetadata;


    admission?: { sourceBytes: number; maxTransferBytes: number };
};
type Plan = {
    version: 1; requestId: string; mode: Operation; preparedAt: string;
    expectedCurrent: AppData; data: AppData; reply: NativeBackupDocumentReply;


    maxLibraryBytes?: number;

    undoLibraryBytes?: number;
};
class BackupInputError extends Error {}
function invalid(message = 'Invalid backup document input'): never { throw new BackupInputError(`INVALID_INPUT: ${message}`); }
function tooLarge(message: string): never { throw new BackupInputError(`TOO_LARGE: ${message}`); }
const UNDO_TOO_LARGE = 'TOO_LARGE: The imported library would be too large to undo';


const SQLITE_BYTES_PER_JSON_BYTE = 1.8;
const logUndoUnavailable = (operation: string, outcome: 'estimate' | 'after-save'): void => {
    try {
        logInfo(outcome === 'estimate' ? 'Native data transfer may run without Undo: the library may be too large to undo'
            : 'Native data transfer ran without Undo: the library is too large to undo', { scope: 'transfer', category: 'storage',
            context: { releaseCheck: 'v1.3.7/large-library-no-undo', operation, outcome } });
    } catch {                                             }
};
const RESTORE_TOO_LARGE = 'TOO_LARGE: The restored library would exceed the transfer limit';
function saveFailed(): never { throw new Error('SAVE_FAILED: Backup document outcome could not be verified'); }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, fields: string[]): value is Record<string, unknown> => record(value)
    && Object.keys(value).length === fields.length && fields.every((field) => Object.prototype.hasOwnProperty.call(value, field));
const uuid = (value: unknown): value is string => typeof value === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);
const mode = (value: unknown): value is Operation => value === 'merge' || value === 'restore' || value === 'replace';
const snapshotPattern = /^data\.(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:\.(\d{3})(?:\.\d+)?)?\.snapshot\.json$/u;
const snapshot = (value: unknown): value is string => {
    if (typeof value !== 'string' || value.length > 128) return false;
    const match = snapshotPattern.exec(value);
    if (!match) return false;
    const timestamp = `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5] ?? '000'}Z`;
    return Number.isFinite(Date.parse(timestamp)) && new Date(timestamp).toISOString() === timestamp;
};
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const metadataValid = (value: unknown): value is NativeBackupDocumentMetadata => exact(value, ['fileName', 'lastModified', 'appVersion'])
    && typeof value.fileName === 'string' && value.fileName.length <= 1024
    && typeof value.appVersion === 'string' && value.appVersion.length <= 128
    && typeof value.lastModified === 'number' && Number.isFinite(value.lastModified) && value.lastModified >= 0;


const withinUtf8Limit = (value: unknown, limit: number): value is string =>
    typeof value === 'string' && value.length <= limit && utf8Bytes(value, limit) <= limit;

const utf8Bytes = (value: string, limit = Number.POSITIVE_INFINITY): number => {
    let bytes = 0;
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code < 0x80) bytes += 1;
        else if (code < 0x800) bytes += 2;
        else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length
            && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
            bytes += 4; index += 1;
        } else bytes += 3;
        if (bytes > limit) return bytes;
    }
    return bytes;
};


const parseSource = (text: unknown, metadata: unknown) => {
    if (!withinUtf8Limit(text, MAX_BACKUP_SOURCE_BYTES)) invalid('Backup source exceeds 128 MiB');
    if (!metadataValid(metadata)) invalid();
    return parseImportSource('backup', { text, ...metadata });
};
export function inspectNativeBackupDocument(text: string, metadata: NativeBackupDocumentMetadata, t: ImportDiagnosticTranslator, format: 'json' | 'json-restore' = 'json') {
    if (format !== 'json' && format !== 'json-restore') invalid();
    const replacing = format === 'json-restore';
    const model = {
        valid: false, title: t(replacing ? 'settings.backupMobile.restoreBackup' : 'settings.mergeBackup'), summary: '',
        confirmLabel: t(replacing ? 'markdown.referenceRestore' : 'settings.mergeBackupAction'),
        cancelLabel: t('common.cancel'), errorTitle: t('settings.backupMobile.invalidBackup'),
        errorMessage: t('settings.backupMobile.thisFileIsNotAValidMindwtrBackup'),
    };
    if (!withinUtf8Limit(text, MAX_BACKUP_SOURCE_BYTES)) {
        return { ...model, errorMessage: formatImportDiagnostic({ code: 'backup-source-too-large', severity: 'error',
            params: { maxSizeMb: 128 } }, t) };
    }
    try {
        const validation = parseSource(text, metadata);
        if (!validation.valid || !validation.data) {
            const errors = validation.diagnostics.filter((item) => item.severity === 'error');
            return { ...model, errorMessage: errors.length ? errors.map((item) => formatImportDiagnostic(item, t)).join('\n') : model.errorMessage };
        }
        const effect = t(replacing ? 'settings.backupMobile.thisWillReplaceAllCurrentLocalDataARecoverySnapshot' : 'settings.mergeBackupConfirm');
        return { ...model, valid: true, summary: buildBackupPreviewSummary(validation, effect, t), errorMessage: '' };
    } catch { return model; }
}

const flush = async () => {
    if (useTaskStore.getState().persistenceFailure) saveFailed();
    await flushPendingSave();
    if (useTaskStore.getState().persistenceFailure) saveFailed();
};
const completeDocument = (value: unknown): value is AppData => record(value)
    && ['tasks', 'projects', 'sections', 'areas', 'people'].every((field) => Array.isArray(value[field]))
    && record(value.settings) && validateMergedSyncData(value as unknown as AppData).length === 0;


export type NativeBackupPrepareSink = { recovery(text: string): void; plan(part: string): void };

class SinkFailure extends Error { constructor(readonly failure: unknown) { super('Prepare sink failed'); } }
const sinkCall = (work: () => void): void => { try { work(); } catch (error) { throw new SinkFailure(error); } };

function* planParts(plan: Plan): Generator<string> {
    yield `{"version":${JSON.stringify(plan.version)},"requestId":${JSON.stringify(plan.requestId)},"mode":${JSON.stringify(plan.mode)},"preparedAt":${JSON.stringify(plan.preparedAt)},"expectedCurrent":`;
    yield JSON.stringify(plan.expectedCurrent);
    yield ',"data":';
    yield JSON.stringify(plan.data);
    yield `,"reply":${JSON.stringify(plan.reply)}${plan.maxLibraryBytes === undefined ? '' : `,"maxLibraryBytes":${JSON.stringify(plan.maxLibraryBytes)}`}${plan.undoLibraryBytes === undefined ? '' : `,"undoLibraryBytes":${JSON.stringify(plan.undoLibraryBytes)}`}}`;
}


type PreparedUndo = { undo?: boolean };
export async function prepareNativeBackupDocument(adapter: NativeReceiptSqliteAdapter, input: NativeBackupDocumentPrepareInput): Promise<{ planJSON: string; recoveryJSON: string | null } & PreparedUndo>;
export async function prepareNativeBackupDocument(adapter: NativeReceiptSqliteAdapter, input: NativeBackupDocumentPrepareInput, sink: NativeBackupPrepareSink): Promise<{ written: true; recovery: boolean } & PreparedUndo>;
export async function prepareNativeBackupDocument(adapter: NativeReceiptSqliteAdapter, input: NativeBackupDocumentPrepareInput, sink?: NativeBackupPrepareSink): Promise<({ planJSON: string; recoveryJSON: string | null } | { written: true; recovery: boolean }) & PreparedUndo> {
    const fields = ['requestId', 'mode', 'snapshotName', 'text', 'metadata'];
    const admission: unknown = (input as { admission?: unknown }).admission;
    const admitted = admission === undefined ? exact(input, fields) : exact(input, [...fields, 'admission'])
        && exact(admission, ['sourceBytes', 'maxTransferBytes']) && count(admission.sourceBytes) && count(admission.maxTransferBytes);
    if (!admitted || !uuid(input.requestId) || !mode(input.mode) || !snapshot(input.snapshotName)) invalid();
    const admit = async (): Promise<number> => {
        if (!input.admission) return 0;
        const libraryBytes = await adapter.libraryBytes();
        if (input.admission.sourceBytes + libraryBytes > input.admission.maxTransferBytes) {
            tooLarge('The selected file and the library exceed the transfer limit');
        }
        return libraryBytes;
    };
    await admit();

    let parsed: ReturnType<typeof parseSource>['data'];
    try {
        const validation = parseSource(input.text, input.metadata);
        if (!validation.valid || !validation.data) invalid();
        parsed = validation.data;
    }
    catch (error) { if (error instanceof BackupInputError) throw error; return invalid(); }

    if (sink) (input as { text: string }).text = '';
    const { requestId, mode: operation, snapshotName } = input;
    const appVersion = input.metadata.appVersion;
    try {
        return await runSerializedSyncDocumentWriteOperation(async () => {
            await flush();

            const libraryBytes = await admit();


            const raw = await adapter.getData();
            if (!completeDocument(raw)) invalid();
            const current: AppData = { ...raw, settings: stripSensitiveSettings(raw.settings) };


            const expectedCurrent = current;
            const applied = operation === 'merge' ? applyImportSource('backup-merge', current, parsed!) : null;
            const appliedData = applied?.data ?? applyImportSource('backup', current, parsed!).data;

            parsed = null;

            const data: AppData = { ...appliedData, settings: stripSensitiveSettings(appliedData.settings) };
            const counts = applied ? summarizeBackupMerge(applied.result) : { added: 0, updated: 0 };
            const reply: NativeBackupDocumentReply = { version: 1, operation, snapshotName, ...counts };
            validateReply(reply);
            const plan: Plan = { version: 1, requestId, mode: operation, preparedAt: new Date().toISOString(),
                expectedCurrent, data, reply };
            if (!completeDocument(data)) invalid();
            let recoveryJSON = operation !== 'restore' ? serializeBackupData(expectedCurrent) : null;
            const recovery = recoveryJSON !== null;
            if (recoveryJSON !== null) {
                if (!withinUtf8Limit(recoveryJSON, MAX_BACKUP_SOURCE_BYTES)) invalid('Recovery snapshot exceeds 128 MiB');
                if (!parseSource(recoveryJSON, { fileName: snapshotName, lastModified: Date.now(), appVersion }).valid) invalid('Recovery snapshot is not a valid backup');
            }


            const undoRoom = input.admission && recoveryJSON !== null ? input.admission.maxTransferBytes - utf8Bytes(recoveryJSON) : null;
            if (input.admission && recoveryJSON === null) {

                plan.maxLibraryBytes = input.admission.maxTransferBytes;
            }

            if (sink && recoveryJSON !== null) { const text = recoveryJSON; sinkCall(() => sink.recovery(text)); recoveryJSON = null; }
            let planJSON = '';
            let planBytes = 0;
            let undo: boolean | undefined;
            const partBytes: number[] = [];
            for (const part of planParts(plan)) {
                const bytes = utf8Bytes(part, MAX_NATIVE_BACKUP_PLAN_BYTES - planBytes);
                planBytes += bytes;
                partBytes.push(bytes);
                if (planBytes > MAX_NATIVE_BACKUP_PLAN_BYTES) invalid('Prepared backup plan exceeds 512 MiB');
                if (sink) sinkCall(() => sink.plan(part)); else planJSON += part;

                if (undoRoom !== null && partBytes.length === 4) {
                    const estimate = Math.ceil(libraryBytes + Math.max(0, partBytes[3] - partBytes[1]) * SQLITE_BYTES_PER_JSON_BYTE);
                    undo = undoRoom >= 0 && estimate <= undoRoom;

                    if (undoRoom >= 0) plan.undoLibraryBytes = undoRoom;
                    else plan.reply = { ...plan.reply, undo: false };
                    if (!undo) logUndoUnavailable(operation, 'estimate');
                }
            }
            const prepared = undo === undefined ? {} : { undo };
            return sink ? { written: true as const, recovery, ...prepared } : { planJSON, recoveryJSON, ...prepared };
        });
    } catch (error) {
        if (error instanceof BackupInputError) throw error;
        if (error instanceof SinkFailure) throw error.failure;
        return saveFailed();
    }
}

const validateReply = (value: unknown, snapshotName?: string, operation?: Operation): NativeBackupDocumentReply => {
    if (record(value) && 'undo' in value) {

        if (value.undo !== false || value.operation === 'restore') invalid();
        const { undo: _undo, ...body } = value;
        validateReply(body, snapshotName, operation);
        return value as NativeBackupDocumentReply;
    }
    if (!record(value) || value.version !== 1 || !mode(value.operation) || !snapshot(value.snapshotName)
        || snapshotName !== undefined && value.snapshotName !== snapshotName || operation !== undefined && value.operation !== operation) invalid();
    if (!exact(value, ['version', 'operation', 'snapshotName', 'added', 'updated']) || !count(value.added) || !count(value.updated)
        || (value.operation === 'restore' || value.operation === 'replace') && (value.added !== 0 || value.updated !== 0)) invalid();
    return value as NativeBackupDocumentReply;
};
const readPlan = (reference: NativeBackupOperationReference, planJSON: string, snapshotName: string): Plan => {
    if (!exact(reference, ['id', 'sha256', 'byteCount']) || !uuid(reference.id)
        || typeof reference.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(reference.sha256)
        || !Number.isSafeInteger(reference.byteCount) || reference.byteCount < 1 || reference.byteCount > 8192
        || !snapshot(snapshotName) || !withinUtf8Limit(planJSON, MAX_NATIVE_BACKUP_PLAN_BYTES)) invalid();
    let value: unknown;
    try { value = JSON.parse(planJSON); } catch { return invalid(); }
    const fields = ['version', 'requestId', 'mode', 'preparedAt', 'expectedCurrent', 'data', 'reply'];
    if (!(exact(value, fields) || exact(value, [...fields, 'maxLibraryBytes']) && count(value.maxLibraryBytes)
        || exact(value, [...fields, 'undoLibraryBytes']) && count(value.undoLibraryBytes))
        || value.version !== 1 || value.requestId !== reference.id || !mode(value.mode)
        || typeof value.preparedAt !== 'string' || !Number.isFinite(Date.parse(value.preparedAt))
        || new Date(value.preparedAt).toISOString() !== value.preparedAt
        ) invalid();
    try { if (!completeDocument(value.expectedCurrent) || !completeDocument(value.data)) invalid(); }
    catch { return invalid(); }
    validateReply(value.reply, snapshotName, value.mode);

    return value as Plan;
};
const payload = (reference: NativeBackupOperationReference, plan: Pick<Plan, 'mode'>) => JSON.stringify(['backupDocument', plan.mode, reference.id, reference.sha256]);
const matchedReply = (reply: unknown, plan: Pick<Plan, 'mode' | 'reply'>): NativeBackupDocumentReply => {
    try {
        const validated = validateReply(reply, plan.reply.snapshotName, plan.mode);

        const { undo, ...body } = validated;
        const { undo: planned, ...expected } = plan.reply;
        if (!taskEditValuesEqual(body, expected) || planned === false && undo !== false) saveFailed();
        return validated;
    } catch { return saveFailed(); }
};


export async function readNativeBackupDocumentOutcome(adapter: NativeReceiptSqliteAdapter, reference: NativeBackupOperationReference, planJSON: string, snapshotName: string): Promise<NativeBackupDocumentReply | null> {
    const plan = readPlan(reference, planJSON, snapshotName);
    try {
        const result = await adapter.readDurableReceipt(reference.id, payload(reference, plan));
        if (!result.ok) saveFailed();
        return result.value === null ? null : matchedReply(result.value, plan);
    } catch { return saveFailed(); }
}


export type NativeBackupPlanSource = { take(): string };

export type NativeBackupCommitOptions = { getLocalAttachmentPresence?: (uri: string) => Promise<LocalAttachmentPresence> };
export async function commitNativeBackupDocument(adapter: NativeReceiptSqliteAdapter, reference: NativeBackupOperationReference, planJSON: string | NativeBackupPlanSource, snapshotName: string, options: NativeBackupCommitOptions = {}): Promise<NativeBackupDocumentReply> {

    let plan: Plan | null = readPlan(reference, typeof planJSON === 'string' ? planJSON : planJSON.take(), snapshotName);
    const kept = { mode: plan.mode, reply: plan.reply, maxLibraryBytes: plan.maxLibraryBytes, undoLibraryBytes: plan.undoLibraryBytes };
    const ownedReference = { ...reference };
    try {
        return await runSerializedSyncDocumentWriteOperation(async () => {
            await flush();


            const undoReferences = kept.mode !== 'restore' ? findLiveAttachmentResourceReferences(plan!.expectedCurrent) : null;
            let result;
            try {

                const saving = adapter.saveDocumentWithReceipt({ requestId: ownedReference.id, payload: payload(ownedReference, kept),
                    expectedCurrent: plan!.expectedCurrent, reply: kept.reply, owned: true,
                    data: options.getLocalAttachmentPresence
                        ? await markMissingLocalAttachmentFiles(plan!.data, options.getLocalAttachmentPresence) : plan!.data,
                    ...(kept.maxLibraryBytes === undefined ? {} : { maxLibraryBytes: kept.maxLibraryBytes }),
                    ...(kept.undoLibraryBytes === undefined ? {} : { undoLibraryBytes: kept.undoLibraryBytes }) });
                plan = null;
                result = await saving;
            } catch (error) {
                if (error instanceof Error && error.message === 'Stale document receipt baseline') {
                    throw new Error('STALE_REVISION: Local data changed after backup preparation');
                }
                if (error instanceof Error && error.message === UNDO_LIMIT_EXCEEDED) throw new Error(kept.mode === 'restore' ? RESTORE_TOO_LARGE : UNDO_TOO_LARGE);
                return saveFailed();
            }
            const reply = matchedReply(result.reply, kept);
            if (reply.undo === false && kept.reply.undo !== false && !result.replayed) logUndoUnavailable(kept.mode, 'after-save');

            if (undoReferences && reply.undo !== false) holdRestoreUndoAttachments(undoReferences);
            try {
                markNextLoadAsDocumentReplacement();

                await useTaskStore.getState().fetchData({ throwOnError: true, recoveryLoad: true });
            } catch { throw new Error('SAVE_FAILED: Backup document was saved but reload failed'); }
            return reply;
        });
    } catch (error) {
        if (error instanceof Error && (error.message === 'STALE_REVISION: Local data changed after backup preparation'
            || error.message === UNDO_TOO_LARGE || error.message === RESTORE_TOO_LARGE
            || error.message === 'SAVE_FAILED: Backup document was saved but reload failed')) throw error;
        return saveFailed();
    }
}

export function buildNativeBackupDocumentFailure(operation: string, error: string, t: ImportDiagnosticTranslator, limitMb: number) {
    const title = operation === 'merge' ? t('settings.mergeBackupFailed') : t('settings.backupMobile.restoreFailed');
    if (error === 'TOO_LARGE' || error.startsWith('TOO_LARGE: ')) {
        return { title, message: t('settings.backupDiagnostics.tooLarge', { maxSizeMb: limitMb }) };
    }
    return { title, message: /^[A-Z_]+: /u.test(error) ? error.slice(error.indexOf(': ') + 2) : error };
}

const TOAST_MS = { replace: 5000, merge: 5600 } as const;

export function buildNativeBackupDocumentResult(reply: NativeBackupDocumentReply, t: ImportDiagnosticTranslator) {
    validateReply(reply);
    const durationMs = reply.operation === 'restore' ? null : TOAST_MS[reply.operation];

    const noUndo = reply.undo === false;
    const withUndoNote = (message: string) => (noUndo ? `${message}\n\n${t('settings.backupMobile.undoUnavailableResult')}` : message);
    return {
        title: t(reply.operation === 'merge' ? 'settings.mergeBackup' : 'settings.backupMobile.restoreComplete'),
        message: withUndoNote(reply.operation === 'merge' ? buildMergeResultMessage(reply, reply.snapshotName, t)
            : reply.operation === 'replace' ? t('settings.backupMobile.backupRestoredWithSnapshot', { snapshotName: reply.snapshotName })
                : t('settings.backupMobile.recoverySnapshotRestored')),
        undoLabel: reply.operation !== 'restore' && !noUndo ? t('settings.undoImport') : '', doneLabel: t('common.done'), durationMs,
    };
}


export function holdNativeBackupUndoAttachments(snapshotText: string, snapshotName: string): boolean {
    if (!snapshot(snapshotName)) invalid();
    const validation = parseSource(snapshotText, { fileName: snapshotName, lastModified: 0, appVersion: '0.0.0' });
    if (!validation.valid || !validation.data) return false;
    holdRestoreUndoAttachments(findLiveAttachmentResourceReferences(validation.data));
    return true;
}


export function buildNativeBackupNoUndoConfirmation(t: ImportDiagnosticTranslator) {
    return { title: t('settings.backupMobile.undoUnavailableTitle'), message: t('settings.backupMobile.undoUnavailableConfirm'),
        confirmLabel: t('settings.backupMobile.undoUnavailableContinue'), cancelLabel: t('common.cancel') };
}


export function buildNativeBackupSnapshotRestoreConfirmation(snapshotName: string, t: ImportDiagnosticTranslator, undo = true) {
    if (!snapshot(snapshotName)) invalid();
    const label = formatRecoverySnapshotLabel(snapshotName);
    return undo
        ? { title: t('settings.undoImportConfirmTitle'), message: t('settings.undoImportConfirm', { snapshotName: label }),
            confirmLabel: t('markdown.referenceRestore'), cancelLabel: t('common.cancel') }
        : { title: t('settings.backupMobile.restoreRecoverySnapshot'),
            message: t('settings.backupMobile.restoreSnapshotReplaceLocalData', { snapshotName: label }),
            confirmLabel: t('markdown.referenceRestore'), cancelLabel: t('common.cancel') };
}
