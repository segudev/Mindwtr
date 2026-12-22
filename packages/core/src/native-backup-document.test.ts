import { formatRecoverySnapshotLabel } from './recovery-snapshot-names';
import { strToU8 } from 'fflate';
import { bytesToBase64 } from './base64-bytes';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_BACKUP_SOURCE_BYTES, serializeBackupData, validateBackupJson } from './backup-transfer';
import { runSerializedSyncDocumentOperation, runSerializedSyncDocumentWriteOperation } from './data-transfer-transaction';
import { createMockArea, createMockProject, createMockSection } from './sync-test-utils';
import { formatI18nTemplate, translate } from './i18n';
import { applyImportSource, parseImportSource } from './import-runner';
import {
    buildNativeBackupDocumentFailure, buildNativeBackupDocumentResult, buildNativeBackupNoUndoConfirmation, buildNativeBackupSnapshotRestoreConfirmation, commitNativeBackupDocument,
    inspectNativeBackupDocument, prepareNativeBackupDocument, readNativeBackupDocumentOutcome,
    type NativeBackupDocumentPrepareInput, type NativeBackupOperationReference,
} from './native-backup-document';
import { loadNativeRequestReceipts, NativeReceiptSqliteAdapter, resetNativeRequestReceipts } from './native-request-receipts';
import { openScratchSqlite } from './scratch-sqlite';
import { SqliteAdapter, type SqliteClient } from './sqlite-adapter';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppData, Task } from './types';

const AT = '2026-10-04T12:00:00.000Z';
const ID = '11111111-1111-4111-8111-111111111111';
const NAME = 'data.2026-10-04T12-00-00.000.snapshot.json';
const metadata = { fileName: 'owned.json', lastModified: Date.parse(AT), appVersion: '1.3.4' };
const reference: NativeBackupOperationReference = { id: ID, sha256: 'a'.repeat(64), byteCount: 420 };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: id, status: 'next', contexts: [], tags: [],
    createdAt: AT, updatedAt: AT, rev: 1, ...extra });
const original: AppData = { tasks: [task('visible'), task('history', { status: 'done', completedAt: AT }),
    task('hidden', { status: 'archived' })], projects: [], sections: [], areas: [], people: [], settings: { language: 'en' } };
const incoming: AppData = { ...clone(original), tasks: [task('visible', { title: '日本語 🦉', rev: 2 }), task('new')], settings: { language: 'de' } };
const input = (text = serializeBackupData(incoming), operation: 'merge' | 'restore' | 'replace' = 'merge'): NativeBackupDocumentPrepareInput =>
    ({ requestId: ID, mode: operation, snapshotName: NAME, text, metadata: clone(metadata) });
const t = (key: string, params?: Record<string, number | string>) => formatI18nTemplate(translate(key), params ?? {});
const resources: { close: () => void; directory: string }[] = [];
const temporaryRoot = fileURLToPath(new URL('../../../.orchestrator/tmp/', import.meta.url));
async function open(data = original) {
    mkdirSync(temporaryRoot, { recursive: true });
    const directory = mkdtempSync(join(temporaryRoot, 'backup-document-'));
    const sql = openScratchSqlite(join(directory, 'document.sqlite'));
    resources.push({ close: sql.close, directory });
    await new SqliteAdapter(sql.client).saveData(clone(data));
    resetNativeRequestReceipts();
    await loadNativeRequestReceipts(sql.client, { durableCommands: ['backupDocument'] });
    const writes: string[] = [];
    const hooks: { run?: (statement: string) => Promise<void> } = {};
    const client: SqliteClient = { ...sql.client, run: async (statement, params) => {
        writes.push(statement); await hooks.run?.(statement); await sql.client.run(statement, params);
    } };
    const adapter = new NativeReceiptSqliteAdapter(client, { rejectConcurrentWrites: true });
    setStorageAdapter(adapter);
    useTaskStore.setState({ persistenceFailure: null, isLoading: false, editLockCount: 0, error: null,
        tasks: [], projects: [], sections: [], areas: [], people: [], settings: {},
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        _tasksById: new Map(), _projectsById: new Map(), _sectionsById: new Map(), _areasById: new Map(), _peopleById: new Map(),
        lastDataChangeAt: 0 });
    await useTaskStore.getState().fetchData({ throwOnError: true, recoveryLoad: true });
    writes.length = 0;
    const state = async () => ({ tasks: await sql.client.all('SELECT * FROM tasks ORDER BY id'),
        settings: await sql.client.all('SELECT * FROM settings'), receipts: await sql.client.all('SELECT * FROM native_request_receipts') });
    return { sql, adapter, client, writes, hooks, state };
}
afterEach(() => {
    vi.restoreAllMocks(); resetForTests(); resetNativeRequestReceipts();
    useTaskStore.setState({ persistenceFailure: null, error: null });
    for (const resource of resources.splice(0).reverse()) { resource.close(); rmSync(resource.directory, { recursive: true, force: true }); }
});

describe('native immutable backup inspection and models', () => {
    it('previews owned bytes with RN counts, effect and warnings; cancellation writes nothing', async () => {
        const env = await open(); const before = await env.state();
        const preview = inspectNativeBackupDocument(input().text, metadata, t);
        expect(preview.valid).toBe(true); expect(preview.title).toBe(t('settings.mergeBackup'));
        expect(preview.summary).toContain(t('settings.backupMobile.backupPreviewCounts', { taskCount: 2, projectCount: 0 }));
        expect(preview.summary).toContain(t('settings.mergeBackupConfirm'));
        expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
    });
    it.each(['{private-content', 'null', '{"tasks":"private-content"}'])('returns localized invalid input without raw content: %s', (text) => {
        const preview = inspectNativeBackupDocument(text, metadata, t);
        expect(preview.valid).toBe(false); expect(preview.errorMessage).toBeTruthy();
        expect(JSON.stringify(preview)).not.toContain('private-content');
    });
    it('uses structured version warnings', () => {
        const source = JSON.stringify({ data: incoming, backupMetadata: { createdAt: AT, version: '99.0.0' } });
        const parsed = parseImportSource('backup', { text: source, ...metadata });
        expect(parsed.diagnostics.some((item) => item.severity === 'warning')).toBe(true);
        expect(inspectNativeBackupDocument(source, metadata, t).summary).toContain(t('settings.backupDiagnostics.newerVersion', { version: '99.0.0' }));
    });
    it('enforces actual UTF-8 bytes including multibyte and surrogate pairs', () => {
        const ascii = ' '.repeat(MAX_BACKUP_SOURCE_BYTES - 2) + '{}';

        expect(inspectNativeBackupDocument(ascii, metadata, t).errorMessage).not.toBe(t('settings.backupDiagnostics.tooLarge', { maxSizeMb: 128 }));
        expect(inspectNativeBackupDocument('🦉'.repeat(MAX_BACKUP_SOURCE_BYTES / 4 + 1), metadata, t).errorMessage)
            .toBe(t('settings.backupDiagnostics.tooLarge', { maxSizeMb: 128 }));
    }, 30_000);
    it('uses RN success and Undo words with the exact accepted snapshot', () => {
        const reply = { version: 1 as const, operation: 'merge' as const, snapshotName: NAME, added: 2, updated: 3 };
        expect(buildNativeBackupDocumentResult(reply, t)).toEqual({ title: t('settings.mergeBackup'),
            message: `${t('settings.mergeBackupSummary', { addedCount: 2, updatedCount: 3 })}\n${t('settings.backupMobile.recoverySnapshotSaved', { snapshotName: NAME })}`,
            undoLabel: t('settings.undoImport'), doneLabel: t('common.done'), durationMs: 5600 });
        const confirmation = buildNativeBackupSnapshotRestoreConfirmation(NAME, t);
        expect(confirmation.title).toBe(t('settings.undoImportConfirmTitle'));
        expect(confirmation.message).toContain('Anything you changed since is rolled back too');
        expect(buildNativeBackupDocumentResult({ ...reply, operation: 'restore', added: 0, updated: 0 }, t).message)
            .toBe(t('settings.backupMobile.recoverySnapshotRestored'));
    });
    it('asks RN\'s Recovery snapshots row question for a plain restore, with the same label', () => {
        const undo = buildNativeBackupSnapshotRestoreConfirmation(NAME, t);
        const restore = buildNativeBackupSnapshotRestoreConfirmation(NAME, t, false);
        const label = formatRecoverySnapshotLabel(NAME);
        expect(restore).toEqual({ title: t('settings.backupMobile.restoreRecoverySnapshot'),
            message: t('settings.backupMobile.restoreSnapshotReplaceLocalData', { snapshotName: label }),
            confirmLabel: t('markdown.referenceRestore'), cancelLabel: t('common.cancel') });
        expect(undo.message).toBe(t('settings.undoImportConfirm', { snapshotName: label }));
        expect(() => buildNativeBackupSnapshotRestoreConfirmation('data.bad.snapshot.json', t, false)).toThrow('INVALID_INPUT');
    });
});

describe('native frozen backup plan over actual SQLite', () => {
    it('prepares from latest durable edits and preserves complete history without writing', async () => {
        const env = await open(); const current = await env.adapter.getData();
        current.tasks.push(task('before-confirmation')); await env.adapter.saveData(current); env.writes.length = 0;
        const source = input(); const before = await env.state();
        const prepared = await prepareNativeBackupDocument(env.adapter, source); const plan = JSON.parse(prepared.planJSON);
        expect(plan.expectedCurrent.tasks.map((item: Task) => item.id)).toContain('before-confirmation');
        expect(plan.data.tasks.map((item: Task) => item.id)).toEqual(expect.arrayContaining(['history', 'hidden', 'before-confirmation', 'new']));
        expect(plan.reply).toEqual({ version: 1, operation: 'merge', snapshotName: NAME, added: 1, updated: 1 });
        expect(validateBackupJson(prepared.recoveryJSON!, metadata).valid).toBe(true);
        expect(JSON.parse(prepared.recoveryJSON!).tasks).toHaveLength(4);
        expect(JSON.parse(prepared.recoveryJSON!).tasks.find((item: Task) => item.id === 'visible').title).toBe('visible');
        expect(source).toEqual(input()); expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
    });
    it('accepts a large-note source and external plan beyond the old bounded journal capacity', async () => {
        const base = clone(original); base.tasks[0].description = 'local 日本語 🦉'.repeat(400_000);
        const backup = clone(incoming); backup.tasks[0].description = 'incoming 日本語 🦉'.repeat(400_000);
        const env = await open(base); const source = input(serializeBackupData(backup));
        expect(Buffer.byteLength(source.text, 'utf8')).toBeGreaterThan(2 * 1024 * 1024);
        const prepared = await prepareNativeBackupDocument(env.adapter, source);
        expect(Buffer.byteLength(prepared.planJSON, 'utf8')).toBeGreaterThan(12 * 1024 * 1024);
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        expect((await env.adapter.getData()).tasks.find((item) => item.id === 'visible')?.description).toBe(backup.tasks[0].description);
    }, 30_000);
    it('uses shared additive entity/attachment tombstone policy and persists the actual prepared effect', async () => {
        const base = clone(original);
        base.tasks.push(task('deleted', { deletedAt: AT }));
        base.tasks[0].attachments = [{ id: 'removed', kind: 'file', title: 'removed', uri: '', createdAt: AT, updatedAt: AT, deletedAt: AT }];
        const backup = clone(incoming);
        backup.tasks.push(task('deleted', { rev: 8 }), task('incoming-deleted', { deletedAt: AT }));
        backup.tasks[0].attachments = [{ id: 'removed', kind: 'file', title: 'removed', uri: '', createdAt: AT, updatedAt: AT },
            { id: 'incoming-removed', kind: 'file', title: 'removed', uri: '', createdAt: AT, updatedAt: AT, deletedAt: AT }];
        const env = await open(base); const prepared = await prepareNativeBackupDocument(env.adapter, input(serializeBackupData(backup)));
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        const durable = await env.adapter.getData();
        expect(durable.tasks.find((item) => item.id === 'deleted')?.deletedAt).toBe(AT);
        expect(durable.tasks.some((item) => item.id === 'incoming-deleted')).toBe(false);
        expect(durable.tasks.find((item) => item.id === 'visible')?.attachments?.filter((item) => !item.deletedAt)).toEqual([]);
        expect(durable.tasks.find((item) => item.id === 'history')?.completedAt).toBe(AT);
    });
    it.each(['merge', 'replace'] as const)('refuses stale preparation after an intervening durable edit with no writes (%s)', async (operation) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, operation));
        const later = await env.adapter.getData(); later.tasks[0] = { ...later.tasks[0], title: 'later', rev: 3 };
        await env.adapter.saveData(later); const before = await env.state(); env.writes.length = 0;
        await expect(commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).rejects.toThrow('STALE_REVISION:');
        expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
    });
    it.each(['merge', 'replace'] as const)('cold-replays the first reply preserving intervening durable edits with zero document writes (%s)', async (operation) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, operation));
        const first = await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        const later = await env.adapter.getData(); later.tasks[0] = { ...later.tasks[0], title: 'later', rev: 9 }; await env.adapter.saveData(later);
        const before = await env.state(); resetNativeRequestReceipts();
        await loadNativeRequestReceipts(env.sql.client, { durableCommands: ['backupDocument'] });
        const cold = new NativeReceiptSqliteAdapter(env.client, { rejectConcurrentWrites: true });
        await cold.ensureSchema();
        setStorageAdapter(cold); env.writes.length = 0;
        expect(await commitNativeBackupDocument(cold, reference, prepared.planJSON, NAME)).toEqual(first);
        expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
        expect(useTaskStore.getState()._allTasks.find((item) => item.id === later.tasks[0].id)?.title).toBe('later');
    });
    it.each(['merge', 'replace'] as const)('rolls back failed COMMIT and never invents terminal proof (%s)', async (operation) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, operation)); const before = await env.state();
        env.hooks.run = async (statement) => { if (statement === 'COMMIT') throw new Error('private SQL failure'); };
        await expect(commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).rejects.toThrow('SAVE_FAILED:');
        expect(await env.state()).toEqual(before);
        expect(await readNativeBackupDocumentOutcome(env.adapter, reference, prepared.planJSON, NAME)).toBeNull();
    });
    it('receipts a no-op plan and returns the same terminal reply without a second write', async () => {
        const env = await open(); const current = await env.adapter.getData();
        const prepared = await prepareNativeBackupDocument(env.adapter, input(serializeBackupData(current)));
        const plan = JSON.parse(prepared.planJSON);

        plan.data = clone(plan.expectedCurrent); plan.reply.added = 0; plan.reply.updated = 0;
        const noOpPlan = JSON.stringify(plan);
        const before = await env.adapter.getData();
        const first = await commitNativeBackupDocument(env.adapter, reference, noOpPlan, NAME);
        expect(await env.adapter.getData()).toEqual(before);
        expect(await env.sql.client.all('SELECT request_id FROM native_request_receipts')).toEqual([{ request_id: ID }]);
        env.writes.length = 0;
        expect(await commitNativeBackupDocument(env.adapter, reference, noOpPlan, NAME)).toEqual(first);
        expect(env.writes).toEqual([]);
    });
    it.each(['merge', 'replace'] as const)('retains provable receipt after refresh failure and exact replay only reloads (%s)', async (operation) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, operation));
        const fetchData = useTaskStore.getState().fetchData;
        useTaskStore.setState({ fetchData: async () => { throw new Error('private refresh failure'); } });
        await expect(commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).rejects.toThrow('SAVE_FAILED: Backup document was saved but reload failed');
        const committed = await env.state(); env.writes.length = 0;
        expect(await readNativeBackupDocumentOutcome(env.adapter, reference, prepared.planJSON, NAME)).toEqual(JSON.parse(prepared.planJSON).reply);
        expect(env.writes).toEqual([]);
        useTaskStore.setState({ fetchData });
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        expect(await env.state()).toEqual(committed); expect(env.writes).toEqual([]);
    });
    it('terminal outcome reads no store/domain data, never flushes or refreshes, and returns null on missing proof', async () => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input());
        const read = vi.spyOn(env.adapter, 'getData'); const save = vi.spyOn(env.adapter, 'saveDocumentWithReceipt');
        const refresh = vi.fn(async () => { throw new Error('must not refresh'); });
        const previous = useTaskStore.getState().fetchData; useTaskStore.setState({ fetchData: refresh, persistenceFailure: { message: 'owed' } as never });
        expect(await readNativeBackupDocumentOutcome(env.adapter, reference, prepared.planJSON, NAME)).toBeNull();
        expect(read).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled(); expect(refresh).not.toHaveBeenCalled();
        useTaskStore.setState({ fetchData: previous, persistenceFailure: null });
    });
    it('Undo uses RN restore policy above newer revisions and tombstones later local-only IDs without making another recovery', async () => {
        const env = await open(); const merged = await prepareNativeBackupDocument(env.adapter, input());
        await commitNativeBackupDocument(env.adapter, reference, merged.planJSON, NAME);
        const later = await env.adapter.getData(); later.tasks.push(task('after-merge', { rev: 20 }));
        later.tasks[0] = { ...later.tasks[0], title: 'later', rev: 30 }; await env.adapter.saveData(later);
        const restoreInput = { ...input(merged.recoveryJSON!, 'restore'), requestId: '22222222-2222-4222-8222-222222222222' };
        const restored = await prepareNativeBackupDocument(env.adapter, restoreInput);
        expect(restored.recoveryJSON).toBeNull();
        const plan = JSON.parse(restored.planJSON);
        const expected = applyImportSource('backup', plan.expectedCurrent, parseImportSource('backup', { text: merged.recoveryJSON!, ...metadata }).data!).data;

        expect(plan.data.tasks.find((item: Task) => item.id === 'after-merge').deletedAt).toBeTruthy();
        expect(plan.data.tasks.find((item: Task) => item.id === later.tasks[0].id).rev).toBeGreaterThan(30);
        expect(plan.data.tasks.find((item: Task) => item.id === 'visible').title).toBe(expected.tasks.find((item) => item.id === 'visible')?.title);
        await commitNativeBackupDocument(env.adapter, { ...reference, id: restoreInput.requestId, sha256: 'b'.repeat(64) }, restored.planJSON, NAME);
        const durable = await env.adapter.getData();
        expect(durable.tasks.find((item) => item.id === 'after-merge')?.deletedAt).toBeTruthy();
        expect(durable.tasks.find((item) => item.id === 'visible')?.title).toBe('visible');
        expect(durable.settings.language).toBe('en');
    });
    it.each(['extra', 'requestId', 'preparedAt', 'data', 'counts', 'snapshot'] as const)('rejects invalid frozen %s before adapter operations', async (fault) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input()); const plan = JSON.parse(prepared.planJSON);
        if (fault === 'extra') plan.extra = true;
        if (fault === 'requestId') plan.requestId = '22222222-2222-4222-8222-222222222222';
        if (fault === 'preparedAt') plan.preparedAt = '2026-10-04';
        if (fault === 'data') plan.data.tasks = [null];
        if (fault === 'counts') plan.reply.added = -1;
        if (fault === 'snapshot') plan.reply.snapshotName = '../private';
        const save = vi.spyOn(env.adapter, 'saveDocumentWithReceipt'); env.writes.length = 0;
        await expect(commitNativeBackupDocument(env.adapter, reference, JSON.stringify(plan), NAME)).rejects.toThrow('INVALID_INPUT:');
        expect(save).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
    it.each(['sha', 'bytes', 'uuid', 'extra'] as const)('rejects invalid manifest %s before writing', async (fault) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input()); const ref = { ...reference };
        if (fault === 'sha') ref.sha256 = 'A'.repeat(64);
        if (fault === 'bytes') ref.byteCount = 8193;
        if (fault === 'uuid') ref.id = ID.toUpperCase().replace('11111111', 'AAAAAAAA');
        if (fault === 'extra') Object.assign(ref, { private: 'private' });
        await expect(commitNativeBackupDocument(env.adapter, ref, prepared.planJSON, NAME)).rejects.toThrow('INVALID_INPUT:');
        expect(env.writes).toEqual([]);
    });
    it.each(['plan', 'reference', 'reply', 'malformed'] as const)('refuses changed durable %s identity/reply without rewriting', async (fault) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input());
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME); env.writes.length = 0;
        const plan = JSON.parse(prepared.planJSON); const ref = { ...reference };
        if (fault === 'plan') plan.reply.added += 1;
        if (fault === 'reference') ref.sha256 = 'b'.repeat(64);
        if (fault === 'reply') await env.sql.client.run('UPDATE native_request_receipts SET reply=?', [JSON.stringify({ ...plan.reply, updated: 99 })]);
        if (fault === 'malformed') await env.sql.client.run('UPDATE native_request_receipts SET reply=?', ['{private']);
        await expect(commitNativeBackupDocument(env.adapter, ref, JSON.stringify(plan), NAME)).rejects.toThrow('SAVE_FAILED:');
        await expect(readNativeBackupDocumentOutcome(env.adapter, ref, JSON.stringify(plan), NAME)).rejects.toThrow('SAVE_FAILED:');
        expect(env.writes).toEqual([]);
    });
    it('captures mutable call inputs before waiting in the serialized queue', async () => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input());
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        const blocker = runSerializedSyncDocumentWriteOperation(() => held);
        const ref = { ...reference }; const operation = commitNativeBackupDocument(env.adapter, ref, prepared.planJSON, NAME);
        ref.sha256 = 'b'.repeat(64); ref.id = '22222222-2222-4222-8222-222222222222'; release(); await blocker;
        await operation;
        expect(await readNativeBackupDocumentOutcome(env.adapter, reference, prepared.planJSON, NAME)).not.toBeNull();
    });
    it('rejects invalid prepare or owed persistence with no document writes', async () => {
        const env = await open();
        await expect(prepareNativeBackupDocument(env.adapter, { ...input(), snapshotName: '../private' })).rejects.toThrow('INVALID_INPUT:');
        useTaskStore.setState({ persistenceFailure: { message: 'private' } as never });
        await expect(prepareNativeBackupDocument(env.adapter, input())).rejects.toThrow('SAVE_FAILED:');
        expect(env.writes).toEqual([]);
    });
});

const csvFile = (headers: string[], rows: string[][]) => [headers, ...rows].map((row) => row.map((cell) => `"${cell.replace(/"/gu, '""')}"`).join(',')).join('\n');
const csvInput = (text = 'Title,Project,Section,Area,Checklist,ID\n日本語 🦉,Launch,Now,Work,[x] First|[ ] Next,csv-task'): NativeBackupDocumentPrepareInput =>
    ({ ...input(), mode: 'csv', text: bytesToBase64(strToU8(text)), metadata: { ...metadata, fileName: 'owned.csv' } });

describe('native backup commit replayed after process death (pass D1a, gate G-B1)', () => {

    const due = (): AppData => ({ ...clone(original), tasks: [...clone(original).tasks,
        task('scheduled', { status: 'inbox', startTime: new Date(Date.now() - 86_400_000).toISOString() })] });
    const restart = async (adapter: NativeReceiptSqliteAdapter, recoveryLoad: boolean) => {
        resetForTests();
        setStorageAdapter(adapter);
        await useTaskStore.getState().fetchData({ throwOnError: true, ...(recoveryLoad ? { recoveryLoad: true } : {}) });
        await flushPendingSave();
    };

    it('crashes before the SQL commit with a due scheduled task: the recovery boot replays it onto the document it was prepared against', async () => {
        const env = await open(due());
        const prepared = await prepareNativeBackupDocument(env.adapter, input());
        await restart(env.adapter, true);
        expect(await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).toMatchObject({ operation: 'merge', snapshotName: NAME });
        expect((await env.adapter.getData()).tasks.find((item) => item.id === 'new')).toBeDefined();
    });

    it('without the recovery boot the same replay is refused as stale: a normal load\'s maintenance changed the document first', async () => {
        const env = await open(due());
        const prepared = await prepareNativeBackupDocument(env.adapter, input());
        await restart(env.adapter, false);
        expect((await env.adapter.getData()).tasks.find((item) => item.id === 'scheduled')?.status).toBe('next');
        await expect(commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).rejects.toThrow('STALE_REVISION:');
    });
});

describe('an import whose Undo could not be admitted is refused before COMMIT (D1b review P1)', () => {
    const MIB = 1024 * 1024;
    const pageBytes = async (client: SqliteClient) => {
        const [count] = await client.all<{ page_count: number }>('PRAGMA page_count');
        const [size] = await client.all<{ page_size: number }>('PRAGMA page_size');
        return count.page_count * size.page_size;
    };

    it('admits again inside the document lane: a write queued before it that grows the library past the limit is refused (D1c change 1)', async () => {
        const env = await open();
        const grown: AppData = { ...clone(original), tasks: [...clone(original).tasks,
            ...Array.from({ length: 200 }, (_, index) => task(`grown-${index}`, { description: 'g'.repeat(2048) }))] };
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });

        const queued = runSerializedSyncDocumentWriteOperation(async () => { await gate; await env.adapter.saveData(grown); });

        const source = input(serializeBackupData(incoming), 'restore');
        const sourceBytes = strToU8(source.text).length;
        const maxTransferBytes = await env.adapter.libraryBytes() + sourceBytes + 64 * 1024;
        const prepared = prepareNativeBackupDocument(env.adapter, { ...source, admission: { sourceBytes, maxTransferBytes } });
        prepared.catch(() => undefined);
        release(); await queued;
        expect(await env.adapter.libraryBytes() + sourceBytes).toBeGreaterThan(maxTransferBytes);
        await expect(prepared).rejects.toThrow('TOO_LARGE:');
    });

    it('a snapshot restore freezes the limit as its result library\'s bound: a restore whose library would pass it is refused, data and receipt rolled back (D1c change 1)', async () => {

        const snapshotData: AppData = { ...clone(original), tasks: Array.from({ length: 300 }, (_, index) =>
            task(`snapshot-${index}`, { title: `alpha beta gamma ${index}`, description: Array.from({ length: 120 }, (_, word) => `w${index}x${word}`).join(' ') })) };
        const text = serializeBackupData(snapshotData);
        const sourceBytes = strToU8(text).length;
        const env = await open();
        const maxTransferBytes = sourceBytes + await env.adapter.libraryBytes();
        const prepared = await prepareNativeBackupDocument(env.adapter, { ...input(text, 'restore'), admission: { sourceBytes, maxTransferBytes } });
        expect(prepared.recoveryJSON).toBeNull();
        expect(JSON.parse(prepared.planJSON).maxLibraryBytes).toBe(maxTransferBytes);
        const before = await env.state();
        await expect(commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME)).rejects.toThrow('TOO_LARGE:');
        expect(await env.state()).toEqual(before);

        const roomy = await open();
        const fits = await prepareNativeBackupDocument(roomy.adapter, { ...input(text, 'restore'), admission: { sourceBytes, maxTransferBytes: 512 * MIB } });
        await expect(commitNativeBackupDocument(roomy.adapter, reference, fits.planJSON, NAME)).resolves.toMatchObject({ operation: 'restore' });
        expect(await roomy.adapter.libraryBytes()).toBeGreaterThan(maxTransferBytes);
    });

    it('keeps Undo for L1\'s restore, which the admission before pass b kept: 3 MiB of emoji rows over 3 MiB at 15 MiB (large-library pass b)', async () => {
        const emoji = (prefix: string): AppData => {
            const row = (index: number) => task(`${prefix}${index} 🦉`, { description: 'aé🦉日本語 '.repeat(40) });
            const per = strToU8(JSON.stringify(row(0), null, 2)).length + 8;
            return { ...clone(original), tasks: Array.from({ length: Math.round(3 * MIB / per) }, (_, index) => row(index)) };
        };
        const env = await open();
        const first = await prepareNativeBackupDocument(env.adapter, input(serializeBackupData(emoji('a')), 'replace'));
        await commitNativeBackupDocument(env.adapter, reference, first.planJSON, NAME);
        const text = serializeBackupData(emoji('b'));
        const second = { id: '22222222-2222-4222-8222-222222222222', sha256: 'b'.repeat(64), byteCount: 420 };
        const prepared = await prepareNativeBackupDocument(env.adapter, { ...input(text, 'replace'), requestId: second.id,
            admission: { sourceBytes: strToU8(text).length, maxTransferBytes: 15 * MIB } });
        expect(prepared).toMatchObject({ undo: true });
        const reply = await commitNativeBackupDocument(env.adapter, second, prepared.planJSON, NAME);
        expect(reply).not.toHaveProperty('undo');

        expect(strToU8(prepared.recoveryJSON!).length + await env.adapter.libraryBytes()).toBeLessThanOrEqual(15 * MIB);
    }, 120_000);

    it('a question asked on the estimate still keeps Undo when the real bytes fit, and a recovery snapshot past the limit alone never has Undo (large-library pass b)', async () => {
        const text = serializeBackupData(incoming);
        const sourceBytes = strToU8(text).length;
        const probe = await prepareNativeBackupDocument((await open()).adapter, { ...input(text, 'merge'), admission: { sourceBytes, maxTransferBytes: 512 * MIB } });
        const recoveryBytes = strToU8(probe.recoveryJSON!).length;

        const tight = async (maxTransferBytes: number) => {
            const env = await open();
            const pages = vi.spyOn(env.adapter, 'libraryBytes').mockResolvedValue(0);
            const prepared = await prepareNativeBackupDocument(env.adapter, { ...input(text, 'merge'), admission: { sourceBytes, maxTransferBytes } });
            pages.mockRestore();
            return { env, prepared, plan: JSON.parse(prepared.planJSON) };
        };

        const asked = await tight(recoveryBytes + 1);
        expect(asked.prepared).toMatchObject({ undo: false });
        expect(asked.plan.undoLibraryBytes).toBe(1);
        expect(asked.plan.reply).not.toHaveProperty('undo');
        const kept = await commitNativeBackupDocument(asked.env.adapter, reference, JSON.stringify({ ...asked.plan, undoLibraryBytes: 512 * MIB }), NAME);
        expect(kept).not.toHaveProperty('undo');
        expect(buildNativeBackupDocumentResult(kept, t).undoLabel).toBe(t('settings.undoImport'));

        const over = await tight(recoveryBytes - 1);
        expect(over.prepared).toMatchObject({ undo: false });
        expect(over.plan).not.toHaveProperty('undoLibraryBytes');
        expect(over.plan.reply.undo).toBe(false);
        await expect(commitNativeBackupDocument(over.env.adapter, reference, over.prepared.planJSON, NAME)).resolves.toMatchObject({ undo: false });
    });

    it('a library that ends larger than the estimate still lands, and its result says Undo is not available (large-library pass b)', async () => {
        const env = await open();
        const text = serializeBackupData(incoming);
        const prepared = await prepareNativeBackupDocument(env.adapter, { ...input(text, 'merge'), admission: { sourceBytes: strToU8(text).length, maxTransferBytes: 512 * MIB } });
        expect(prepared).toMatchObject({ undo: true });

        const plan = JSON.parse(prepared.planJSON);
        plan.undoLibraryBytes = 1;
        const planJSON = JSON.stringify(plan);
        const reply = await commitNativeBackupDocument(env.adapter, reference, planJSON, NAME);
        expect(reply).toMatchObject({ operation: 'merge', undo: false });
        expect((await env.state()).tasks.map((item) => item.id)).toEqual(expect.arrayContaining(incoming.tasks.map((item) => item.id)));
        const model = buildNativeBackupDocumentResult(reply, t);
        expect(model.undoLabel).toBe('');
        expect(model.message).toContain(t('settings.backupMobile.undoUnavailableResult'));
        expect(await readNativeBackupDocumentOutcome(env.adapter, reference, planJSON, NAME)).toMatchObject({ undo: false });
    });

    it('an old plan\'s undo bound still refuses, a stored reply never drops a planned undo: false, and only false is a reply\'s undo', async () => {
        const env = await open();
        const text = serializeBackupData(incoming);
        const prepared = await prepareNativeBackupDocument(env.adapter, { ...input(text, 'merge'), admission: { sourceBytes: strToU8(text).length, maxTransferBytes: 512 * MIB } });

        const { undoLibraryBytes: _room, ...legacy } = JSON.parse(prepared.planJSON);
        const before = await env.state();
        await expect(commitNativeBackupDocument(env.adapter, reference, JSON.stringify({ ...legacy, maxLibraryBytes: 1 }), NAME))
            .rejects.toThrow('TOO_LARGE: The imported library would be too large to undo');
        expect(await env.state()).toEqual(before);
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        const planned = JSON.parse(prepared.planJSON);
        await expect(readNativeBackupDocumentOutcome(env.adapter, reference, JSON.stringify({ ...planned, reply: { ...planned.reply, undo: false } }), NAME))
            .rejects.toThrow('SAVE_FAILED:');
        expect(() => buildNativeBackupDocumentResult({ ...planned.reply, undo: true }, t)).toThrow('INVALID_INPUT:');
        expect(() => buildNativeBackupDocumentResult({ version: 1, operation: 'restore', snapshotName: NAME, added: 0, updated: 0, undo: false }, t)).toThrow('INVALID_INPUT:');
    });

    it('the question before an operation without Undo uses its own words', () => {
        expect(buildNativeBackupNoUndoConfirmation(t)).toEqual({ title: t('settings.backupMobile.undoUnavailableTitle'),
            message: t('settings.backupMobile.undoUnavailableConfirm'), confirmLabel: t('settings.backupMobile.undoUnavailableContinue'),
            cancelLabel: t('common.cancel') });
    });

    it('counts the receipt: data that fits and a receipt that crosses the limit are both rolled back', async () => {
        const reply = { blob: 'r'.repeat(40_000) };
        const payload = JSON.stringify(['backupDocument', 'merge', ID, 'a'.repeat(64)]);
        const save = async (env: Awaited<ReturnType<typeof open>>, maxLibraryBytes: number) => {
            const current = await env.adapter.getData();
            return env.adapter.saveDocumentWithReceipt({ requestId: ID, payload, expectedCurrent: current,
                data: { ...clone(current), tasks: [...clone(current).tasks, task('added')] }, reply, maxLibraryBytes });
        };

        const dry = await open(); let atInsert = 0; let atCommit = 0;
        dry.hooks.run = async (statement) => {
            if (statement.startsWith('INSERT INTO native_request_receipts')) atInsert = await pageBytes(dry.sql.client);
            if (statement === 'COMMIT') atCommit = await pageBytes(dry.sql.client);
        };
        await save(dry, 512 * MIB);
        expect(atCommit).toBeGreaterThan(atInsert);
        const env = await open(); const before = await env.state();
        await expect(save(env, atInsert)).rejects.toThrow('Document library exceeds the undo limit');
        expect(await env.state()).toEqual(before);
        const exact = await open();
        await expect(save(exact, atCommit)).resolves.toMatchObject({ replayed: false });
        expect(await exact.adapter.libraryBytes()).toBe(atCommit);
    });
});

describe('a restore keeps this device\'s App Lock (D1a review 2, P1)', () => {
    const locked = (): AppData => ({ ...clone(original), settings: { ...clone(original).settings, security: { mobileAppLockEnabled: true } } });
    it.each([
        ['replace', { mobileAppLockEnabled: false }],
        ['replace', undefined],
        ['restore', undefined],
    ] as const)('%s with the backup\'s lock %o: the enabled lock survives the commit and a restart', async (operation, incomingLock) => {
        const env = await open(locked());
        const backup = clone(incoming); backup.settings = { ...backup.settings, ...(incomingLock ? { security: incomingLock } : {}) };
        const prepared = await prepareNativeBackupDocument(env.adapter, input(serializeBackupData(backup), operation));
        expect(JSON.parse(prepared.planJSON).data.settings.security).toEqual({ mobileAppLockEnabled: true });
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        resetForTests(); setStorageAdapter(env.adapter);
        await useTaskStore.getState().fetchData({ throwOnError: true });
        await flushPendingSave();
        expect(useTaskStore.getState().settings.security?.mobileAppLockEnabled).toBe(true);
    });
    it('a device without App Lock does not take it from the backup', async () => {
        const env = await open();
        const backup = clone(incoming); backup.settings = { ...backup.settings, security: { mobileAppLockEnabled: true } };
        const prepared = await prepareNativeBackupDocument(env.adapter, input(serializeBackupData(backup), 'replace'));
        expect(JSON.parse(prepared.planJSON).data.settings.security).toBeUndefined();
    });
});

describe('native backup artifacts never hold a legacy AI key (D1a review P2-5)', () => {

    const SENTINEL = 'sk-legacy-sentinel-5f2c9e';
    it.each(['merge', 'replace'] as const)('%s: the plan, the recovery snapshot and the reply hold no key; the commit is not stale and drops it', async (operation) => {
        const env = await open();
        await env.sql.client.run("UPDATE settings SET data = json_set(data, '$.ai', json_object('enabled', 1, 'apiKey', ?)) WHERE id = 1", [SENTINEL]);
        expect(JSON.stringify(await env.state())).toContain(SENTINEL);
        const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, operation));
        expect(prepared.planJSON).not.toContain(SENTINEL);
        expect(prepared.recoveryJSON).not.toContain(SENTINEL);
        const reply = await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        expect(JSON.stringify(reply)).not.toContain(SENTINEL);
        expect(JSON.stringify(await env.state())).not.toContain(SENTINEL);
    });
    it.each(['merge', 'replace'] as const)('%s: a key inside the picked backup never reaches the plan or the saved settings', async (operation) => {
        const env = await open();
        const backup = clone(incoming); backup.settings = { ...backup.settings, ai: { enabled: true, apiKey: SENTINEL } as AppData['settings']['ai'] };
        const text = JSON.stringify({ ...JSON.parse(serializeBackupData(backup)), settings: backup.settings });
        expect(text).toContain(SENTINEL);
        const prepared = await prepareNativeBackupDocument(env.adapter, input(text, operation));
        expect(prepared.planJSON).not.toContain(SENTINEL);
        expect(prepared.recoveryJSON).not.toContain(SENTINEL);
        await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        expect(JSON.stringify(await env.state())).not.toContain(SENTINEL);
    });
});

describe('native immutable Mindwtr CSV and ZIP import', () => {
    it.each(['VGl0bGUs\n', 'VGl0bGUs_', 'TR==', 'TWF=', 'TQ=', '====', 'VGl0=bGU'])('rejects noncanonical binary transport %s before any adapter read/write', async (text) => {
        const env = await open(); const read = vi.spyOn(env.adapter, 'getData');
        await expect(prepareNativeBackupDocument(env.adapter, { ...csvInput(), text })).rejects.toThrow('INVALID_INPUT:');
        expect(read).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
    it('refuses unsupported source format', () => expect(() => inspectNativeBackupDocument('', metadata, t, 'other' as 'csv')).toThrow('INVALID_INPUT:'));
});

describe('RN\'s failure toast for a Data operation that did not land (D1b)', () => {
    const de = (key: string, params?: Record<string, number | string>) => formatI18nTemplate(translate(key), params ?? {});
    it('keeps a backup\'s own words without their code, as D1a showed them', () => {
        expect(buildNativeBackupDocumentFailure('replace', 'STALE_REVISION: Local data changed after backup preparation', de, 12))
            .toEqual({ title: de('settings.backupMobile.restoreFailed'), message: 'Local data changed after backup preparation' });
        expect(buildNativeBackupDocumentFailure('restore', 'unresolved', de, 12).message).toBe('unresolved');
    });
});

describe('native selected JSON backup replacement', () => {
    it('previews immutable JSON with RN replacement effect, counts, warnings and destructive-action words; cancellation writes nothing', async () => {
        const env = await open(); const before = await env.state();
        const source = JSON.stringify({ data: incoming, backupMetadata: { createdAt: AT, version: '99.0.0' } });
        const preview = inspectNativeBackupDocument(source, metadata, t, 'json-restore');
        expect(preview.valid).toBe(true); expect(Object.keys(preview)).toHaveLength(7);
        expect(preview.title).toBe(t('settings.backupMobile.restoreBackup')); expect(preview.confirmLabel).toBe(t('markdown.referenceRestore'));
        expect(preview.summary).toContain(t('settings.backupMobile.backupPreviewCounts', { taskCount: 2, projectCount: 0 }));
        expect(preview.summary).toContain(t('settings.backupMobile.thisWillReplaceAllCurrentLocalDataARecoverySnapshot'));
        expect(preview.summary).toContain(t('settings.backupDiagnostics.newerVersion', { version: '99.0.0' }));
        expect(preview.summary).not.toContain(t('settings.mergeBackupConfirm')); expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
        expect(inspectNativeBackupDocument('{private-source', metadata, t, 'json-restore').valid).toBe(false);
    });
    it('prepares from latest durable data with exact shared restore policy, all current-only tombstones and restored settings; recovery precedes mutation', async () => {
        const base = clone(original); base.tasks[0] = { ...base.tasks[0], title: 'Newer local', rev: 99, deletedAt: AT };
        base.projects = [createMockProject('local-project', AT)]; base.sections = [createMockSection('local-section', 'local-project', AT)];
        base.areas = [createMockArea('local-area', AT)]; base.people = [{ id: 'local-person', name: 'Local', createdAt: AT, updatedAt: AT, rev: 1 }];
        base.settings = { theme: 'light', language: 'en', security: { mobileAppLockEnabled: true }, gtd: { focusTaskLimit: 5 },
            syncPreferencesUpdatedAt: { preferences: '2099-01-01T00:00:00.000Z', gtd: '2099-01-01T00:00:00.000Z' } };
        const selected = clone(incoming); selected.settings = { theme: 'dark', language: 'ar', gtd: { focusTaskLimit: 1 }, security: { mobileAppLockEnabled: true }, syncPreferences: { gtd: false } };
        const env = await open(base); const source = input(serializeBackupData(selected), 'replace'); inspectNativeBackupDocument(source.text, metadata, t, 'json-restore');
        const latest = await env.adapter.getData(); latest.tasks.push(task('latest-before-replace')); await env.adapter.saveData(latest); env.writes.length = 0; const before = await env.state();
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(AT);
        try {
            const prepared = await prepareNativeBackupDocument(env.adapter, source); const plan = JSON.parse(prepared.planJSON);
            const parsed = parseImportSource('backup', { text: source.text, ...metadata }).data!;
            expect(plan.data).toEqual(clone(applyImportSource('backup', clone(plan.expectedCurrent), parsed).data));
            expect(plan.reply).toEqual({ version: 1, operation: 'replace', snapshotName: NAME, added: 0, updated: 0 });
            expect(plan.expectedCurrent.tasks.some((item: Task) => item.id === 'latest-before-replace')).toBe(true);
            const recovery = validateBackupJson(prepared.recoveryJSON!).data!; expect(recovery.tasks).toEqual(plan.expectedCurrent.tasks);
            expect(recovery.settings.theme).toBe('light'); expect(plan.data.settings).toMatchObject({ theme: 'dark', language: 'ar', gtd: { focusTaskLimit: 1 }, syncPreferences: { gtd: false }, pendingRemoteWriteAt: AT });

            expect(plan.data.settings.security).toEqual({ mobileAppLockEnabled: true }); expect(plan.data.settings.syncPreferencesUpdatedAt.preferences > '2099-01-01T00:00:00.000Z').toBe(true);
            const restored = plan.data.tasks.find((item: Task) => item.id === 'visible'); expect(restored.title).toBe('日本語 🦉'); expect(restored.deletedAt).toBeUndefined(); expect(restored.rev).toBeGreaterThan(99);
            for (const [field, localId] of [['tasks','latest-before-replace'],['projects','local-project'],['sections','local-section'],['areas','local-area'],['people','local-person']]) {
                expect(plan.data[field].find((item: { id: string }) => item.id === localId).deletedAt).toBe(AT);
            }
            expect(env.writes).toEqual([]); expect(await env.state()).toEqual(before);
            await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
            expect((await env.adapter.getData()).tasks.find((item) => item.id === 'visible')?.title).toBe('日本語 🦉');
        } finally { vi.useRealTimers(); }
    });
    it('returns RN replacement snapshot+Undo result; exact snapshot restore rolls later edits back without another recovery', async () => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, 'replace'));
        const reply = await commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        expect(buildNativeBackupDocumentResult(reply, t)).toEqual({ title: t('settings.backupMobile.restoreComplete'),
            message: t('settings.backupMobile.backupRestoredWithSnapshot', { snapshotName: NAME }), undoLabel: t('settings.undoImport'), doneLabel: t('common.done'), durationMs: 5000 });
        const later = await env.adapter.getData(); later.tasks.push(task('after-replace', { rev: 30 })); later.tasks.find((item) => item.id === 'visible')!.title = 'After replacement'; await env.adapter.saveData(later);
        const undoId = '22222222-2222-4222-8222-222222222222';
        const undo = await prepareNativeBackupDocument(env.adapter, { ...input(prepared.recoveryJSON!, 'restore'), requestId: undoId });
        expect(undo.recoveryJSON).toBeNull(); const restored = await commitNativeBackupDocument(env.adapter, { ...reference, id: undoId, sha256: 'b'.repeat(64) }, undo.planJSON, NAME);
        expect((await env.adapter.getData()).tasks.find((item) => item.id === 'visible')?.title).toBe('visible');
        expect((await env.adapter.getData()).tasks.find((item) => item.id === 'after-replace')?.deletedAt).toBeTruthy();
        expect(buildNativeBackupDocumentResult(restored, t).undoLabel).toBe(''); expect(buildNativeBackupSnapshotRestoreConfirmation(NAME, t).message).toContain('Anything you changed since is rolled back too');
    });
    it.each(['added', 'updated'] as const)('rejects nonzero replace %s before receipt operations', async (field) => {
        const env = await open(); const prepared = await prepareNativeBackupDocument(env.adapter, input(undefined, 'replace')); const plan = JSON.parse(prepared.planJSON); plan.reply[field] = 1;
        const save = vi.spyOn(env.adapter, 'saveDocumentWithReceipt'); await expect(commitNativeBackupDocument(env.adapter, reference, JSON.stringify(plan), NAME)).rejects.toThrow('INVALID_INPUT:');
        expect(save).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
});

const todoistCsv = [
    'TYPE,CONTENT,PRIORITY,INDENT,DATE,DESCRIPTION', 'section,Planning,,,,',
    'task,Plan launch 日本語 🦉 @work,1,1,2026-04-02,Write launch brief', 'note,Share with leadership,,,,',
    'task,Follow up @ops,4,2,2026-04-03,Check dependencies', 'task,Weekly review @home,2,1,every Monday,',
].join('\n');
const todoistInput = (text = todoistCsv): NativeBackupDocumentPrepareInput => ({ ...input(), mode: 'todoist',
    text: bytesToBase64(strToU8(text)), metadata: { ...metadata, fileName: 'Launch.csv' } });

describe('native Todoist CSV and ZIP prepared import', () => {
    it.each(['TR==','TWF=','TQ=','====','VGl0bGUs\n','VGl0bGUs_'])('Todoist rejects noncanonical base64 %s before adapter operations', async (text) => {
        const env = await open(); const read = vi.spyOn(env.adapter, 'getData'); await expect(prepareNativeBackupDocument(env.adapter, { ...todoistInput(), text })).rejects.toThrow('INVALID_INPUT:'); expect(read).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
});

const ticktickHeaders = ['Folder Name','List Name','Title','Kind','Tags','Content','Is Check list','Start Date','Due Date','Repeat','Priority','Status','Created Time','Completed Time','Timezone','Is All Day','taskId','parentId'];
const ticktickRows = [
    ['Work','Launch','Book venue','TEXT','#ops','Confirm capacity','N','','','','1','1','2026-06-12T12:00:00+0000','2026-06-13T12:00:00+0000','America/New_York','false','101','100'],
    ['Work','Launch','Plan release 日本語 🦉','TEXT','#work, focus','Write launch brief','N','2026-06-17T04:00:00+0000','2026-06-18T04:00:00+0000','FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=MO','5','0','2026-06-11T12:00:00+0000','','America/New_York','true','100',''],
    ['Work','Launch','Packing list','CHECKLIST','travel','▫Passport\n▪Tickets','Y','','','','3','2','2026-06-10T12:00:00+0000','2026-06-15T12:00:00+0000','America/New_York','false','102',''],
];
const ticktickCsv = csvFile(ticktickHeaders, ticktickRows);
const ticktickInput = (text = ticktickCsv): NativeBackupDocumentPrepareInput => ({ ...input(), mode: 'ticktick', text: bytesToBase64(strToU8(text)), metadata: { ...metadata, fileName: 'TickTick.csv' } });

describe('native TickTick CSV and ZIP prepared import', () => {
    it.each(['TR==','TWF=','TQ=','====','VGl0bGUs\n','VGl0bGUs_'])('TickTick rejects noncanonical binary transport %s before adapter operations', async (text) => {
        const env = await open(); const read = vi.spyOn(env.adapter, 'getData'); await expect(prepareNativeBackupDocument(env.adapter, { ...ticktickInput(), text })).rejects.toThrow('INVALID_INPUT:'); expect(read).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
});

const dgtExport = {
    version: 3,
    FOLDER: [{ ID: 10, TITLE: 'Work', ORDINAL: 0, COLOR: 0xff336699 }, { ID: 2, TITLE: 'Personal', ORDINAL: 0 }],
    CONTEXT: [{ ID: 1, TITLE: 'errands' }], TAG: [{ ID: 1, TITLE: 'deep' }],
    TASK: [
        { ID: 20, TYPE: 1, TITLE: 'Archived launch', FOLDER: 10, ORDINAL: 0, NOTE: 'Project support 日本語 🦉', CONTEXT: 1, TAG: [1], COLOR: 0xff112233, START_DATE: '2026-06-10', DUE_DATE: '2026-06-20', COMPLETED: '2026-06-15 12:00:00.000' },
        { ID: 3, TYPE: 1, TITLE: 'Active project', FOLDER: 2, ORDINAL: 0 },
        { ID: 101, TYPE: 0, TITLE: 'Project Inbox', PARENT: 20, STATUS: 0, CONTEXT: 1, TAG: [1], PRIORITY: 2, NOTE: 'Keep explicit inbox', DUE_DATE: '2026-06-18' },
        { ID: 102, TYPE: 0, TITLE: 'Project Next', PARENT: 3, STATUS: 1, STARRED: 1, DUE_DATE: '2026-06-18 15:00', DUE_TIME_SET: 1 },
        { ID: 103, TYPE: 2, TITLE: 'Packing list', FOLDER: 10, STATUS: 1 },
        { ID: 104, TYPE: 3, TITLE: 'Passport', PARENT: 103 },
        { ID: 105, TYPE: 3, TITLE: 'Tickets', PARENT: 103, COMPLETED: '2026-06-15 12:00:00.000' },
        { ID: 106, TYPE: 0, TITLE: 'Standalone review', STATUS: 0, START_DATE: '2026-06-17', DUE_DATE: '2026-06-18', REPEAT_NEW: 'Every 6 Weeks' },
        { ID: 107, TYPE: 9, TITLE: 'Legacy active', STATUS: 4, REPEAT_NEW: 'Last day of every month' },
        { ID: 108, TYPE: 3, TITLE: 'Orphan child', PARENT: 999 },
        { ID: 109, TYPE: 0, TITLE: 'Completed', STATUS: 1, COMPLETED: '2026-06-15 12:00:00.000' },
        { ID: 110, TYPE: 0, TITLE: 'Unsupported status', STATUS: 2 },
    ],
};
const dgtJson = JSON.stringify(dgtExport);
const dgtInput = (text = dgtJson): NativeBackupDocumentPrepareInput => ({ ...input(), mode: 'dgt', text: bytesToBase64(strToU8(text)), metadata: { ...metadata, fileName: 'DGT.json' } });

describe('native DGT JSON and ZIP prepared import', () => {
    it.each(['TR==','TWF=','TQ=','====','eyJUQVNL\n','eyJUQVNL_'])('DGT rejects noncanonical binary transport %s before adapter access', async (text) => {
        const env = await open(); const read = vi.spyOn(env.adapter, 'getData'); await expect(prepareNativeBackupDocument(env.adapter, { ...dgtInput(), text })).rejects.toThrow('INVALID_INPUT:'); expect(read).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
});

const omniExport = {
    tasks: [
        { id: 'p1', name: 'Test project', note: 'Root project note', deferDate: '2026-06-10', plannedDate: '2026-06-11', projectId: 'p1', tagIds: ['tag1'] },
        { id: 'a1', name: 'Plan sprint', note: 'Plan details 日本語 🦉', deferDate: '2026-06-17', dueDate: '2026-06-19', plannedDate: '2026-06-18', flagged: true, projectId: 'p1', parentTaskId: 'p1', tagIds: ['tag1'], repetition: { unit: 'weekly', interval: 2, byDay: 'MO,WE', fromCompletion: true } },
        { id: 'child1', name: 'Confirm scope', parentTaskId: 'a1', projectId: 'p1', completed: true, completionDate: '2026-06-15T12:00:00.000Z' },
        { id: 'child2', name: 'Book room', note: 'Need room', dueDate: '2026-06-20', parentTaskId: 'a1', projectId: 'p1', tagIds: ['tag1'] },
        { id: 'child3', name: 'Share agenda', note: 'Email team', parentTaskId: 'child2', projectId: 'p1' },
        { id: 'a2', name: 'Inbox capture' },
        { id: 'a3', name: 'Completed', completionDate: '2026-06-15T12:00:00.000Z' },
        { id: 'a4', name: 'Reference', status: 'reference', flagged: true, dueDate: '2026-06-18', deferDate: '2026-06-17', repetition: 'daily', projectId: 'p1' },
        { id: 'a5', name: 'Archived', status: 'dropped' },
        { id: 'a6', name: 'Waiting', status: 'waiting' },
    ],
    projects: [{ id: 'p1', name: 'Test project', note: 'Metadata support', folderId: 'f1', folderName: 'Work', dueDate: '2026-06-20', status: 'on hold', tagIds: ['tag1'] }],
    tags: [{ id: 'tag1', name: 'Ops' }],
};
const omniInput = (text = JSON.stringify(omniExport)): NativeBackupDocumentPrepareInput => ({ ...input(), mode: 'omnifocus', text: bytesToBase64(strToU8(text)), metadata: { ...metadata, fileName: 'OmniFocus.json' } });

describe('native OmniFocus CSV/JSON/ZIP prepared import', () => {
    it.each(['TR==','TWF=','TQ=','====','VHlwZSxO\n','VHlwZSxO_'])('OmniFocus rejects noncanonical binary transport %s before adapter access', async (text) => {
        const env = await open(); const read = vi.spyOn(env.adapter, 'getData'); await expect(prepareNativeBackupDocument(env.adapter, { ...omniInput(), text })).rejects.toThrow('INVALID_INPUT:'); expect(read).not.toHaveBeenCalled(); expect(env.writes).toEqual([]);
    });
});

describe('native backup prepare and commit let their documents go (D1c)', () => {
    setFlagsFromString('--expose_gc');
    const gc = runInNewContext('gc') as () => void;
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    it('a sink takes the source text once parsed; without a sink the input is untouched', async () => {
        const handed = input(); const kept = input();
        await prepareNativeBackupDocument((await open()).adapter, handed, { recovery: () => undefined, plan: () => undefined });
        expect(handed.text).toBe('');
        await prepareNativeBackupDocument((await open()).adapter, kept);
        expect(kept.text).toBe(input().text);
    });

    it('a sink\'s own failure is the answer, word for word', async () => {
        const refusal = new Error('TOO_LARGE: The prepared plan exceeds the transfer limit');
        await expect(prepareNativeBackupDocument((await open()).adapter, input(), { recovery: () => undefined, plan: () => { throw refusal; } }))
            .rejects.toBe(refusal);
        await expect(prepareNativeBackupDocument((await open()).adapter, input(), { recovery: () => { throw refusal; }, plan: () => undefined }))
            .rejects.toBe(refusal);
    });

    it('a plan source is read once, and the plan, its baseline and the stale check\'s read are gone before the reload', async () => {
        const env = await open();
        const prepared = await prepareNativeBackupDocument(env.adapter, input());
        const source = { taken: 0, take() { this.taken += 1; return prepared.planJSON; } };
        const refs: Record<string, WeakRef<object>> = {};
        const save = env.adapter.saveDocumentWithReceipt.bind(env.adapter);

        env.adapter.saveDocumentWithReceipt = async (document) => {
            refs.expected = new WeakRef(document.expectedCurrent); refs.data = new WeakRef(document.data);
            return save(document);
        };

        const reader = env.adapter as unknown as { getDataNow: SqliteAdapter['getData'] };
        const read = reader.getDataNow.bind(env.adapter);
        let reads = 0; let alive: Record<string, boolean> | null = null;
        reader.getDataNow = async (options) => {
            reads += 1;
            if (reads === 2) {

                await settle(); gc(); await settle(); gc();
                alive = Object.fromEntries(Object.entries(refs).map(([name, ref]) => [name, ref.deref() !== undefined]));
            }
            const data = await read(options);
            if (reads === 1) refs.current = new WeakRef(data);
            return data;
        };

        let writing: Record<string, boolean> | null = null;
        env.hooks.run = async (statement) => {
            if (statement !== 'COMMIT' || writing) return;
            await settle(); gc(); await settle(); gc();
            writing = Object.fromEntries(Object.entries(refs).map(([name, ref]) => [name, ref.deref() !== undefined]));
        };
        await commitNativeBackupDocument(env.adapter, reference, source, NAME);
        expect(source.taken).toBe(1);
        expect(writing).toEqual({ expected: false, data: true, current: false });
        expect(alive).toEqual({ expected: false, data: false, current: false });
    });
});

describe('a sync cycle waits behind a native backup commit and its reload (D1c, sync write gate)', () => {
    it('starts only after the commit reloaded the store', async () => {
        const env = await open();
        const prepared = await prepareNativeBackupDocument(env.adapter, input());
        const events: string[] = [];

        const reader = env.adapter as unknown as { getDataNow: SqliteAdapter['getData'] };
        const read = reader.getDataNow.bind(env.adapter);
        let reads = 0;
        let reloadStarted!: () => void;
        const reloading = new Promise<void>((resolve) => { reloadStarted = resolve; });
        reader.getDataNow = async (options) => {
            reads += 1;
            if (reads === 2) {
                events.push('reload');
                reloadStarted();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const data = await read(options);
                events.push('reloaded');
                return data;
            }
            return read(options);
        };
        const commit = commitNativeBackupDocument(env.adapter, reference, prepared.planJSON, NAME);
        await reloading;
        const sync = runSerializedSyncDocumentOperation(async () => { events.push('sync'); });
        await Promise.all([commit, sync]);
        expect(events).toEqual(['reload', 'reloaded', 'sync']);
    });
});
