import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    runAfterStoreWriteLock,
    runDataTransferTransactionWithoutSnapshot,
    runSerializedSyncDocumentOperation,
    runStoreCommand,
    mergeAppData,
    SyncFileLockBusyError,
    useTaskStore,
    isNeverUploadedAttachmentRefusedHere,
    recordNeverUploadedAttachmentRefusal,
    type AppData,
    type Attachment,
} from '@mindwtr/core';
import {
    fallbackHashString,
    getFileSyncDir,
    hashString,
    normalizeSyncBackend,
} from './sync-service-utils';
import { useUiStore } from '../store/ui-store';

const markLocalWriteMock = vi.hoisted(() => vi.fn());
const markLocalSqliteWriteMock = vi.hoisted(() => vi.fn());

const MANAGED_ATTACHMENTS_DIR = '/app-data/mindwtr/attachments/';
vi.mock('./attachment-reference', async (importOriginal) => ({
    ...await importOriginal<typeof import('./attachment-reference')>(),
    loadManagedAttachmentsDirPrefix: vi.fn(async () => '/app-data/mindwtr/attachments/'),
}));

vi.mock('./sync-attachment-backends', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./sync-attachment-backends')>();
    return { ...actual, isAttachmentDownloadBackedOff: vi.fn(actual.isAttachmentDownloadBackedOff) };
});

import {
    clearAttachmentPresenceStamp,
    markAttachmentPresenceReconciled,
} from './attachment-presence-scope';
import { isAttachmentDownloadBackedOff } from './sync-attachment-backends';
import { SyncService, __syncServiceTestUtils } from './sync-service';

const waitForAssertion = async (assertion: () => void, maxAttempts = 200): Promise<void> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
            assertion();
            return;
        } catch (error) {
            lastError = error;
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }
    throw lastError ?? new Error('Timed out waiting for expectation');
};

const ACTIVE_TRANSFER_EVENTS = [
    'transfer:flush',
    'transfer:read',
    'transfer:persist:start',
] as const;

const emptyAppData = (): AppData => ({
    tasks: [],
    projects: [],
    sections: [],
    areas: [],
    settings: {},
});

const startBlockedDataTransfer = async (events: string[], operation: string) => {
    const currentData = emptyAppData();
    let releaseTransfer!: () => void;
    const transferBarrier = new Promise<void>((resolve) => {
        releaseTransfer = resolve;
    });
    const transfer = runDataTransferTransactionWithoutSnapshot({
        operation,
        flushPendingSave: async () => {
            events.push('transfer:flush');
        },
        getCurrentChangeAt: () => 0,
        readCurrentData: async () => {
            events.push('transfer:read');
            return currentData;
        },
        apply: async (data) => ({ data, result: undefined }),
        persistData: async () => {
            events.push('transfer:persist:start');
            await transferBarrier;
            events.push('transfer:persist:end');
        },
        refreshData: async () => {
            events.push('transfer:refresh');
        },
    });
    await waitForAssertion(() => expect(events).toEqual(ACTIVE_TRANSFER_EVENTS));
    return { currentData, releaseTransfer, transfer };
};

const waitForResolutionToRemainBlocked = async (
    resolutionFlushStarted: Promise<void>,
): Promise<void> => {
    const resolutionState = await Promise.race([
        resolutionFlushStarted.then(() => 'started' as const),
        new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 0)),
    ]);
    expect(resolutionState).toBe('blocked');
};

const setPendingExternalSyncChangeForTests = () => {
    (SyncService as any).didMigrate = true;
    (SyncService as any).pendingExternalSyncChange = {
        path: '/tmp/mindwtr-sync.json',
        localHash: 'local-hash',
        incomingHash: 'incoming-hash',
    };
};

afterEach(async () => {
    __syncServiceTestUtils.resetDependenciesForTests();
    await SyncService.resetForTests();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
});

describe('covered local snapshot', () => {
    const dataWithSettings = (settings: AppData['settings']): AppData => ({
        tasks: [],
        projects: [],
        sections: [],
        areas: [],
        people: [],
        settings,
    });

    it('rejects coverage when a device-local setting changed mid-cycle (#316)', () => {
        __syncServiceTestUtils.setDependenciesForTests({
            getStoreState: () => ({ lastDataChangeAt: 5 }) as any,
            getInMemoryAppDataSnapshot: () => dataWithSettings({ filters: { areaIds: ['area-2'] } }),
        });

        const covered = (SyncService as any).isCoveredLocalSnapshot(
            dataWithSettings({ filters: { areaIds: ['area-1'] } }),
        );

        expect(covered).toBe(false);
    });

    it('rejects coverage when the proxy changed mid-cycle', () => {
        __syncServiceTestUtils.setDependenciesForTests({
            getStoreState: () => ({ lastDataChangeAt: 5 }) as any,
            getInMemoryAppDataSnapshot: () => dataWithSettings({
                network: { proxyUrl: 'http://proxy-two.local:8080' },
            }),
        });

        const covered = (SyncService as any).isCoveredLocalSnapshot(
            dataWithSettings({ network: { proxyUrl: 'http://proxy-one.local:8080' } }),
        );

        expect(covered).toBe(false);
    });

    it('accepts coverage when the mid-cycle change left settings identical', () => {
        __syncServiceTestUtils.setDependenciesForTests({
            getStoreState: () => ({ lastDataChangeAt: 5 }) as any,
            getInMemoryAppDataSnapshot: () => dataWithSettings({ filters: { areaIds: ['area-1'] } }),
        });

        const covered = (SyncService as any).isCoveredLocalSnapshot(
            dataWithSettings({ filters: { areaIds: ['area-1'] }, lastSyncStatus: 'success' }),
        );

        expect(covered).toBe(true);
    });
});

describe('sync-service test utils', () => {
    it('serializes desktop sync document work with imports and restores', async () => {
        const events: string[] = [];
        let releaseTransfer!: () => void;
        const transferBarrier = new Promise<void>((resolve) => {
            releaseTransfer = resolve;
        });
        const transfer = runSerializedSyncDocumentOperation(async () => {
            events.push('transfer:start');
            await transferBarrier;
            events.push('transfer:end');
        });
        await waitForAssertion(() => expect(events).toEqual(['transfer:start']));

        const sync = __syncServiceTestUtils.runSyncDocumentExclusiveForTests(async () => {
            events.push('sync');
        });
        await Promise.resolve();
        expect(events).toEqual(['transfer:start']);

        releaseTransfer();
        await Promise.all([transfer, sync]);
        expect(events).toEqual(['transfer:start', 'transfer:end', 'sync']);
    });

    it('waits for an active data transfer before applying an external file replacement', async () => {
        const events: string[] = [];
        const { currentData, releaseTransfer, transfer } = await startBlockedDataTransfer(
            events,
            'test import',
        );
        const externalData = {
            ...currentData,
            tasks: [{
                id: 'external-task',
                title: 'External task',
                status: 'next' as const,
                tags: [],
                contexts: [],
                createdAt: '2026-08-09T12:00:00.000Z',
                updatedAt: '2026-08-09T12:00:00.000Z',
            }],
        } satisfies AppData;
        const fetchData = vi.fn(async () => {
            events.push('resolution:refresh');
        });
        let markResolutionFlushStarted!: () => void;
        const resolutionFlushStarted = new Promise<void>((resolve) => {
            markResolutionFlushStarted = resolve;
        });
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'acquire_file_sync_lease') return 'external-resolution-lease';
            if (command === 'get_data') return currentData;
            if (command === 'read_sync_file') {
                expect(args?.leaseToken).toBe('external-resolution-lease');
                events.push('resolution:read-external');
                return externalData;
            }
            if (command === 'release_file_sync_lease') {
                expect(args?.token).toBe('external-resolution-lease');
                return undefined;
            }
            if (command === 'save_data') {
                events.push('resolution:save-external');
                return args?.data;
            }
            throw new Error(`unexpected command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => {
                events.push('resolution:flush');
                markResolutionFlushStarted();
            }),
            getStoreState: () => ({
                fetchData,
                lastDataChangeAt: 0,
                settings: {},
            }) as any,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });
        setPendingExternalSyncChangeForTests();

        const resolution = SyncService.resolveExternalSyncChange('use-external');
        try {
            await waitForResolutionToRemainBlocked(resolutionFlushStarted);
            expect(events).toEqual(ACTIVE_TRANSFER_EVENTS);

            releaseTransfer();
            await transfer;
            await expect(resolution).resolves.toEqual({ success: true });
            expect(events).toEqual([
                'transfer:flush',
                'transfer:read',
                'transfer:persist:start',
                'transfer:persist:end',
                'transfer:refresh',
                'resolution:flush',
                'resolution:read-external',
                'resolution:save-external',
                'resolution:refresh',
            ]);
        } finally {
            releaseTransfer();
            await Promise.allSettled([transfer, resolution]);
        }
    });

    it('blocks ordinary store writes through external exact replacement persistence', async () => {
        const events: string[] = [];
        let releaseExternalRead!: () => void;
        const externalReadBarrier = new Promise<void>((resolve) => {
            releaseExternalRead = resolve;
        });
        let markExternalReadStarted!: () => void;
        const externalReadStarted = new Promise<void>((resolve) => {
            markExternalReadStarted = resolve;
        });
        const externalData = emptyAppData();
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'acquire_file_sync_lease') return 'external-resolution-lease';
            if (command === 'get_data') return emptyAppData();
            if (command === 'read_sync_file') {
                expect(args?.leaseToken).toBe('external-resolution-lease');
                events.push('resolution:read:start');
                markExternalReadStarted();
                await externalReadBarrier;
                events.push('resolution:read:end');
                return externalData;
            }
            if (command === 'release_file_sync_lease') {
                expect(args?.token).toBe('external-resolution-lease');
                return undefined;
            }
            if (command === 'save_data') {
                events.push('resolution:persist');
                return args?.data;
            }
            throw new Error(`unexpected command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => ({
                fetchData: vi.fn(async () => undefined),
                lastDataChangeAt: 0,
                settings: {},
            }) as any,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });
        setPendingExternalSyncChangeForTests();

        const resolution = SyncService.resolveExternalSyncChange('use-external');
        await externalReadStarted;
        const ordinaryWrite = runAfterStoreWriteLock(async () => {
            events.push('ordinary:write');
        });
        await Promise.resolve();
        const eventsBeforeRelease = [...events];

        releaseExternalRead();
        await expect(resolution).resolves.toEqual({ success: true });
        await ordinaryWrite;
        expect(eventsBeforeRelease).toEqual(['resolution:read:start']);
        expect(events).toEqual([
            'resolution:read:start',
            'resolution:read:end',
            'resolution:persist',
            'ordinary:write',
        ]);
    });

    it('keeps an edit made while the external file sync status is saved pending for auto sync', async () => {
        const invoke = vi.fn(async (command: string) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'acquire_file_sync_lease') return 'external-resolution-lease';
            if (command === 'get_data' || command === 'read_sync_file' || command === 'save_data') return emptyAppData();
            if (command === 'release_file_sync_lease') return undefined;
            throw new Error(`unexpected command: ${command}`);
        });
        const storeState = { fetchData: vi.fn(async () => undefined), lastDataChangeAt: 1_000, settings: {} };
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => storeState as any,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });
        setPendingExternalSyncChangeForTests();
        useTaskStore.setState((state) => ({ settings: { ...state.settings, lastSyncAt: '2000-01-01T00:00:00.000Z' } }));
        const unsubscribe = useTaskStore.subscribe((state, previous) => {
            if (state.settings?.lastSyncAt !== previous.settings?.lastSyncAt) storeState.lastDataChangeAt = 2_000;
        });
        try {
            await expect(SyncService.resolveExternalSyncChange('use-external')).resolves.toEqual({ success: true });
        } finally {
            unsubscribe();
        }
        expect(storeState.lastDataChangeAt).toBe(2_000);
        expect(SyncService.hasPendingLocalChangesForAutoSync()).toBe(true);
    });

    it('replaces local data with the external file only if local data is still what it read first', async () => {
        const localData = {
            ...emptyAppData(),
            tasks: [{
                id: 'local-task', title: 'Local task', status: 'next' as const, tags: [], contexts: [],
                createdAt: '2026-09-28T10:00:00.000Z', updatedAt: '2026-09-28T10:00:00.000Z',
            }],
        } satisfies AppData;
        const events: string[] = [];
        const invoke = vi.fn(async (command: string) => {
            events.push(command);
            if (command === 'get_sync_backend') return 'file';
            if (command === 'acquire_file_sync_lease') return 'external-resolution-lease';
            if (command === 'get_data') return localData;
            if (command === 'read_sync_file') return emptyAppData();
            if (command === 'release_file_sync_lease') return undefined;

            if (command === 'save_data') throw new Error('Local data changed during restore. Please try again.');
            throw new Error(`unexpected command: ${command}`);
        });
        const fetchData = vi.fn(async () => undefined);
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => ({ fetchData, lastDataChangeAt: 0, settings: {} }) as any,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });
        setPendingExternalSyncChangeForTests();

        const result = await SyncService.resolveExternalSyncChange('use-external');

        expect(invoke).toHaveBeenCalledWith('save_data', {
            data: expect.anything(),
            mode: 'exact',
            expectedData: localData,
        });
        expect(events.indexOf('get_data')).toBeLessThan(events.indexOf('read_sync_file'));
        expect(result).toEqual({ success: false, error: expect.stringContaining('Local data changed') });
        expect(fetchData).not.toHaveBeenCalled();
        expect(SyncService.getPendingExternalSyncChange()).not.toBeNull();
    });

    it('waits for an active data transfer before keeping the local sync file', async () => {
        const events: string[] = [];
        const { currentData, releaseTransfer, transfer } = await startBlockedDataTransfer(
            events,
            'test restore',
        );

        let markResolutionFlushStarted!: () => void;
        const resolutionFlushStarted = new Promise<void>((resolve) => {
            markResolutionFlushStarted = resolve;
        });
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'acquire_file_sync_lease') {
                events.push('resolution:lease:acquire');
                return 'lease-token';
            }
            if (command === 'release_file_sync_lease') {
                expect(args?.token).toBe('lease-token');
                events.push('resolution:lease:release');
                return undefined;
            }
            if (command === 'get_data') {
                events.push('resolution:read-local');
                return currentData;
            }
            if (command === 'write_sync_file') {
                expect(args?.leaseToken).toBe('lease-token');
                events.push('resolution:write-sync-file');
                return true;
            }
            throw new Error(`unexpected command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => {
                events.push('resolution:flush');
                markResolutionFlushStarted();
            }),
            getExternalCalendars: vi.fn(async () => []),
            getStoreState: () => ({
                lastDataChangeAt: 0,
                setError: vi.fn(),
                settings: {},
            }) as any,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
        });
        setPendingExternalSyncChangeForTests();
        const performSyncSpy = vi.spyOn(SyncService, 'performSync').mockImplementation(() => (
            runSerializedSyncDocumentOperation(async () => {
                events.push('follow-up:sync');
                return { success: true };
            })
        ));

        const resolution = SyncService.resolveExternalSyncChange('keep-local');
        try {
            await waitForResolutionToRemainBlocked(resolutionFlushStarted);
            expect(events).toEqual(ACTIVE_TRANSFER_EVENTS);

            releaseTransfer();
            await transfer;
            await expect(resolution).resolves.toEqual({ success: true });
            expect(events).toEqual([
                'transfer:flush',
                'transfer:read',
                'transfer:persist:start',
                'transfer:persist:end',
                'transfer:refresh',
                'resolution:lease:acquire',
                'resolution:flush',
                'resolution:read-local',
                'resolution:write-sync-file',
                'resolution:lease:release',
                'follow-up:sync',
            ]);
        } finally {
            releaseTransfer();
            await Promise.allSettled([transfer, resolution]);
            performSyncSpy.mockRestore();
        }
    });

    it('normalizes known sync backends and defaults unknown values to off', () => {
        expect(normalizeSyncBackend('file')).toBe('file');
        expect(normalizeSyncBackend('cloud')).toBe('cloud');
        expect(normalizeSyncBackend('off')).toBe('off');
        expect(normalizeSyncBackend('unknown')).toBe('off');
        expect(normalizeSyncBackend(null)).toBe('off');
    });

    it('extracts base directory for file sync paths', () => {
        expect(getFileSyncDir('/tmp/mindwtr/data.json', 'data.json', 'mindwtr-sync.json')).toBe('/tmp/mindwtr');
        expect(getFileSyncDir('/tmp/mindwtr/mindwtr-sync.json', 'data.json', 'mindwtr-sync.json')).toBe('/tmp/mindwtr');
        expect(getFileSyncDir('/tmp/mindwtr/', 'data.json', 'mindwtr-sync.json')).toBe('/tmp/mindwtr');
        expect(getFileSyncDir('', 'data.json', 'mindwtr-sync.json')).toBe('');
    });

    it('hashes sync payloads with sha256 output', async () => {
        const hash = await hashString('mindwtr');
        expect(hash).toBe('feb7a7b01b1c68e586e77288a4b2598d146ee3696ec7dbfac0074196b8d68c33');
    });

    it('formats fallback hashes as unsigned hex', () => {
        expect(fallbackHashString('mindwtr')).toMatch(/^[0-9a-f]+$/);
        expect(fallbackHashString('mindwtr')).not.toContain('-');
    });
});

describe('SyncService testability hooks', () => {
    it('supports resetting singleton state between tests', async () => {
        (SyncService as any).syncQueued = true;
        (SyncService as any).syncStatus = {
            inFlight: true,
            queued: true,
            step: 'syncing',
            lastResult: 'error',
            lastResultAt: '2025-01-01T00:00:00.000Z',
        };
        (SyncService as any).syncListeners.add(() => {});
        __syncServiceTestUtils.clearAttachmentDownloadBackoff();
        (SyncService as any).externalSyncTimer = setTimeout(() => undefined, 1_000);

        await SyncService.resetForTests();

        expect(SyncService.getSyncStatus()).toEqual({
            inFlight: false,
            queued: false,
            step: null,
            lastResult: null,
            lastResultAt: null,
            backend: null,
        });
        expect((SyncService as any).syncListeners.size).toBe(0);
        expect((SyncService as any).syncOrchestrator.getState()).toEqual({
            inFlight: false,
            queued: false,
        });
        expect((SyncService as any).externalSyncTimer).toBeNull();
    });

    it('only surfaces attachment warnings after repeated sync runs', async () => {
        const originalShowToast = useUiStore.getState().showToast;
        const showToast = vi.fn();
        useUiStore.setState({ showToast });

        try {
            (SyncService as any).consecutiveAttachmentWarningRuns = 0;
            (SyncService as any).lastAttachmentWarningToastAt = 0;

            (SyncService as any).finalizeAttachmentWarningState({ hadAttachmentWarning: true }, { success: true });
            expect(showToast).not.toHaveBeenCalled();

            (SyncService as any).finalizeAttachmentWarningState({ hadAttachmentWarning: true }, { success: true });
            expect(showToast).toHaveBeenCalledWith(
                'Attachment sync is still failing. Files will retry in the background.',
                'error',
                6000,
            );

            (SyncService as any).finalizeAttachmentWarningState({ hadAttachmentWarning: false }, { success: true });
            expect((SyncService as any).consecutiveAttachmentWarningRuns).toBe(0);
        } finally {
            useUiStore.setState({ showToast: originalShowToast });
        }
    });

    it('allows injecting tauri dependencies for orchestration tests', async () => {
        const invoke = vi.fn(async (command: string) => {
            if (command === 'get_sync_backend') return 'cloud';
            return '';
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
        });
        (SyncService as any).didMigrate = true;

        const backend = await SyncService.getSyncBackend();

        expect(backend).toBe('cloud');
        expect(invoke).toHaveBeenCalledWith('get_sync_backend', undefined);
    });

    it('restores above newer cancellation and deletion revisions, then converges on a second merge', async () => {
        const old = '2026-07-01T00:00:00.000Z';
        const newer = '2026-08-01T00:00:00.000Z';
        const task = (id: string, title: string) => ({
            id, title, status: 'next' as const, tags: [], contexts: [], createdAt: old, updatedAt: old,
        });
        const snapshot: AppData = {
            ...emptyAppData(),
            tasks: [task('cancelled', 'Recovered cancellation'), task('deleted', 'Recovered deletion')],
        };
        const current: AppData = {
            ...emptyAppData(),
            tasks: [
                { ...task('cancelled', 'Newer cancellation'), status: 'archived', cancelledAt: newer, updatedAt: newer, rev: 8, revBy: 'other' },
                { ...task('deleted', 'Newer tombstone'), deletedAt: newer, updatedAt: newer, rev: 9, revBy: 'other' },
            ],
        };
        const events: string[] = [];
        const logInfo = vi.fn(async () => null);
        let persisted: AppData | undefined;
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            events.push(command);
            if (command === 'get_data') return current;
            if (command === 'read_data_snapshot') return snapshot;
            if (command === 'create_data_snapshot') return 'data.recovery.snapshot.json';
            if (command === 'save_data') {
                persisted = args?.data as AppData;
                return persisted;
            }
            throw new Error(`Unexpected native command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave: vi.fn(async () => { events.push('flush'); }),
            getStoreState: () => ({
                fetchData: vi.fn(async () => { events.push('fetch'); }),
                lastDataChangeAt: 0,
            }) as any,
            logInfo,
        });

        await expect(SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json')).resolves.toEqual({ success: true });
        expect(events).toEqual(['flush', 'get_data', 'read_data_snapshot', 'create_data_snapshot', 'save_data', 'fetch']);
        expect(invoke).toHaveBeenCalledWith('save_data', { data: persisted, mode: 'exact', expectedData: current });
        expect(persisted?.tasks).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'cancelled', title: 'Recovered cancellation', rev: 9 }),
            expect.objectContaining({ id: 'deleted', title: 'Recovered deletion', rev: 10 }),
        ]));
        expect(persisted?.tasks.every((item) => !item.deletedAt && !item.cancelledAt)).toBe(true);
        const first = mergeAppData(persisted!, current);
        const second = mergeAppData(first, current);
        expect(first).toEqual(second);
        expect(first.tasks.map((item) => item.title)).toEqual(['Recovered cancellation', 'Recovered deletion']);
        expect(logInfo).toHaveBeenCalledWith('Recovery snapshot restore committed', {
            scope: 'sync',
            extra: { releaseCheck: 'v1.3.3/restore-snapshot-sync' },
        });
    });

    it('holds snapshot restore behind pending saves through the refresh', async () => {
        const events: string[] = [];
        let releaseFlush!: () => void;
        const flushPendingSave = vi.fn(() => {
            events.push('flush');
            return new Promise<void>((resolve) => {
                releaseFlush = resolve;
            });
        });
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            events.push(command);
            if (command === 'get_data' || command === 'read_data_snapshot') return emptyAppData();
            if (command === 'create_data_snapshot') return 'data.recovery.snapshot.json';
            if (command === 'save_data') return args?.data;
            throw new Error(`Unexpected native command: ${command}`);
        });
        const fetchData = vi.fn(async () => {
            events.push('fetch');
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave,
            getStoreState: () => ({ fetchData, lastDataChangeAt: 0 }) as any,
        });

        const restore = SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json');
        await Promise.resolve();
        await Promise.resolve();
        expect(events).toEqual(['flush']);

        releaseFlush();
        await expect(restore).resolves.toEqual({ success: true });
        expect(events).toEqual(['flush', 'get_data', 'read_data_snapshot', 'create_data_snapshot', 'save_data', 'fetch']);
        expect(invoke).toHaveBeenCalledWith('read_data_snapshot', {
            snapshotFileName: 'data.2026-07-31.snapshot.json',
        });
    });

    it.each(['read_data_snapshot', 'create_data_snapshot', 'save_data'])(
        'does not report restore success when %s fails', async (failedCommand) => {
            const commands: string[] = [];
            const logInfo = vi.fn(async () => null);
            const fetchData = vi.fn(async () => {});
            const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
                commands.push(command);
                if (command === failedCommand) throw new Error(`${command} failed`);
                if (command === 'get_data' || command === 'read_data_snapshot') return emptyAppData();
                if (command === 'create_data_snapshot') return 'data.recovery.snapshot.json';
                if (command === 'save_data') return args?.data;
                throw new Error(`Unexpected native command: ${command}`);
            });
            __syncServiceTestUtils.setDependenciesForTests({
                isTauriRuntime: () => true,
                invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
                flushPendingSave: vi.fn(async () => {}),
                getStoreState: () => ({ fetchData, lastDataChangeAt: 0 }) as any,
                logInfo,
            });

            await expect(SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json'))
                .resolves.toEqual({ success: false, error: `${failedCommand} failed` });
            expect(commands).not.toContain('restore_data_snapshot');
            expect(fetchData).not.toHaveBeenCalled();
            expect(logInfo).not.toHaveBeenCalledWith(
                'Recovery snapshot restore committed',
                expect.anything(),
            );
        },
    );

    it('aborts restore on a changed native baseline and prepares again on retry', async () => {
        let current = emptyAppData();
        const snapshot = emptyAppData();
        const fetchData = vi.fn(async () => {});
        const logInfo = vi.fn(async () => null);
        const baselines: AppData[] = [];
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_data') return current;
            if (command === 'read_data_snapshot') return snapshot;
            if (command === 'create_data_snapshot') return 'data.recovery.snapshot.json';
            if (command === 'save_data') {
                baselines.push(args?.expectedData as AppData);
                if (baselines.length === 1) {
                    current = { ...current, settings: { theme: 'dark' } };
                    throw new Error('Local data changed during restore. Please try again.');
                }
                expect(args?.expectedData).toEqual(current);
                return args?.data;
            }
            throw new Error(`Unexpected native command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave: vi.fn(async () => {}),
            getStoreState: () => ({ fetchData, lastDataChangeAt: 0 }) as any,
            logInfo,
        });
        await expect(SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json'))
            .resolves.toMatchObject({ success: false, error: expect.stringContaining('Local data changed') });
        expect(fetchData).not.toHaveBeenCalled();
        expect(logInfo).not.toHaveBeenCalled();
        await expect(SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json'))
            .resolves.toEqual({ success: true });
        expect(baselines[0]).not.toEqual(baselines[1]);
        expect(fetchData).toHaveBeenCalledOnce();
    });

    it('reports a committed restore when reload fails after exact persistence', async () => {
        const commands: string[] = [];
        const logInfo = vi.fn(async () => null);
        const fetchData = vi.fn(async (options: { silent: boolean; throwOnError: boolean }) => {
            expect(options).toEqual({ silent: true, throwOnError: true });
            throw new Error('reload failed');
        });
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            commands.push(command);
            if (command === 'get_data' || command === 'read_data_snapshot') return emptyAppData();
            if (command === 'create_data_snapshot') return 'data.recovery.snapshot.json';
            if (command === 'save_data') return args?.data;
            throw new Error(`Unexpected native command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave: vi.fn(async () => {}),
            getStoreState: () => ({ fetchData, lastDataChangeAt: 0 }) as any,
            logInfo,
        });

        const result = await SyncService.restoreDataSnapshot('data.2026-07-31.snapshot.json');
        expect(result).toMatchObject({ success: false });
        expect(result.error).toContain('Data was saved');
        expect(commands).toContain('save_data');
        expect(logInfo).not.toHaveBeenCalled();
    });

    it('marks direct sync save_data writes as local writes', async () => {
        const invoke = vi.fn(async () => undefined);
        const data: AppData = {
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };
        markLocalWriteMock.mockReset();
        markLocalSqliteWriteMock.mockReset();
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            markLocalWrite: markLocalWriteMock as unknown as (data?: AppData) => void,
            markLocalSqliteWrite: markLocalSqliteWriteMock as unknown as () => void,
        });

        await __syncServiceTestUtils.persistLocalDataForTests(data);

        expect(markLocalWriteMock).toHaveBeenCalledWith(data);
        expect(markLocalSqliteWriteMock).toHaveBeenCalledTimes(2);
        expect(invoke).toHaveBeenCalledWith('save_data', { data });
    });

    it('persists Tauri sync status outside the data snapshot', async () => {
        const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
            throw new Error(`unexpected command: ${command}`);
        });
        const updateSettings = vi.fn(async () => undefined);
        const flushPendingSave = vi.fn(async () => undefined);
        markLocalWriteMock.mockReset();
        markLocalSqliteWriteMock.mockReset();
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave,
            getStoreState: () => ({
                updateSettings,
                lastDataChangeAt: 123,
                settings: {},
            }) as any,
            markLocalWrite: markLocalWriteMock as unknown as (data?: AppData) => void,
            markLocalSqliteWrite: markLocalSqliteWriteMock as unknown as () => void,
        });

        const result = await (SyncService as any).persistSuccessfulSyncStatus(
            'success',
            '2026-06-12T00:00:00.000Z',
        );

        expect(result).toBe(true);
        expect(updateSettings).not.toHaveBeenCalled();
        expect(flushPendingSave).not.toHaveBeenCalled();
        expect(invoke).not.toHaveBeenCalled();
        expect(JSON.parse(localStorage.getItem('mindwtr-local-sync-status-v1') ?? '{}')).toMatchObject({
            lastSyncAt: '2026-06-12T00:00:00.000Z',
            lastSyncStatus: 'success',
        });
        expect(markLocalWriteMock).not.toHaveBeenCalled();
        expect(markLocalSqliteWriteMock).not.toHaveBeenCalled();
    });

    it('lets an attachment the server refused 3 times upload again after a sync settings change', async () => {
        const refused: Attachment = {
            id: 'attachment-refused', kind: 'file', title: 'photo.jpg', uri: '/local/photo.jpg',
            localStatus: 'available', createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
        };
        for (const change of [
            () => SyncService.setSyncBackend('cloud'),
            () => SyncService.setCloudConfig({ url: 'https://cloud.example.com' }),
        ]) {
            for (let attempt = 0; attempt < 3; attempt += 1) recordNeverUploadedAttachmentRefusal(refused);
            expect(isNeverUploadedAttachmentRefusedHere(refused)).toBe(true);
            await change();
            expect(isNeverUploadedAttachmentRefusedHere(refused)).toBe(false);
        }
    });

    it('queues manual attachment cleanup behind sync lifecycle transactions', async () => {
        let releaseTransaction!: () => void;
        const transactionGate = new Promise<void>((resolve) => {
            releaseTransaction = resolve;
        });
        const events: string[] = [];
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            flushPendingSave: async () => {
                events.push('cleanup:flush');
                throw new Error('stop after queue proof');
            },
        });

        const transaction = __syncServiceTestUtils.runSyncRestoreExclusiveForTests(async () => {
            events.push('transaction:start');
            await transactionGate;
            events.push('transaction:finish');
        });
        await waitForAssertion(() => expect(events).toContain('transaction:start'));
        const cleanup = SyncService.cleanupAttachmentsNow();
        const cleanupResult = cleanup.then(
            () => null,
            (error: unknown) => error,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        const cleanupStartedDuringTransaction = events.includes('cleanup:flush');

        releaseTransaction();
        await transaction;
        const cleanupError = await cleanupResult;

        expect(cleanupStartedDuringTransaction).toBe(false);
        expect(events.indexOf('cleanup:flush')).toBeGreaterThan(events.indexOf('transaction:finish'));
        expect(cleanupError).toEqual(new Error('stop after queue proof'));
    });

    it('holds the store write gate through manual cleanup\'s save and publication, then refreshes after it', async () => {
        const events: string[] = [];
        const data = { tasks: [], projects: [], sections: [], areas: [], people: [], settings: {} } satisfies AppData;

        const canonical = { ...data, settings: { deviceId: 'canonical-device' } } satisfies AppData;
        let command: Promise<unknown> | null = null;
        const invoke = vi.fn(async (command_: string) => {
            if (command_ === 'get_sync_backend') return 'file';
            if (command_ === 'acquire_file_sync_lease') return 'cleanup-lease';
            if (command_ === 'release_file_sync_lease') return undefined;
            if (command_ === 'get_data') return data;
            if (command_ === 'save_data') {
                events.push('save');

                command ??= runStoreCommand(async () => { events.push('command'); });
                return canonical;
            }
            if (command_ === 'cleanup_attachment_temp_files') return undefined;
            throw new Error(`unexpected command: ${command_}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave: vi.fn(async () => undefined),
            applySyncedDataToStore: vi.fn((published: AppData) => { events.push(published === canonical ? 'publish' : 'publish-sent'); }),
            getStoreState: () => ({
                fetchData: vi.fn(async () => { events.push('refresh'); }),
                lastDataChangeAt: 0,
                settings: {},
            }) as any,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });

        await SyncService.cleanupAttachmentsNow();
        await command;

        expect(events).toEqual(['save', 'publish', 'command', 'refresh']);
    });

    it('refuses manual cleanup\'s save when a command moves the change stamp while the cleanup waits for the gate', async () => {
        const events: string[] = [];
        const data = { tasks: [], projects: [], sections: [], areas: [], people: [], settings: {} } satisfies AppData;
        let stamp = 0;
        let releaseCommand!: () => void;
        const commandHeld = new Promise<void>((resolve) => { releaseCommand = resolve; });
        const invoke = vi.fn(async (command_: string) => {
            if (command_ === 'get_sync_backend') return 'file';
            if (command_ === 'acquire_file_sync_lease') return 'cleanup-lease';
            if (command_ === 'release_file_sync_lease') return undefined;
            if (command_ === 'get_data') { events.push('read'); return data; }
            if (command_ === 'save_data') { events.push('save'); return data; }
            if (command_ === 'cleanup_attachment_temp_files') return undefined;
            throw new Error(`unexpected command: ${command_}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            flushPendingSave: vi.fn(async () => undefined),
            applySyncedDataToStore: vi.fn(() => { events.push('publish'); }),
            getStoreState: () => ({
                fetchData: vi.fn(async () => { events.push('refresh'); }),
                lastDataChangeAt: stamp,
                settings: {},
            }) as any,
            markLocalSqliteWrite: vi.fn(),
            markLocalWrite: vi.fn(),
        });

        const command = runStoreCommand(async () => { await commandHeld; stamp += 1; });

        const cleanup = SyncService.cleanupAttachmentsNow().then(() => null, (error: unknown) => error);
        await waitForAssertion(() => expect(events).toContain('read'));
        await new Promise((resolve) => setTimeout(resolve, 20));
        releaseCommand();
        await command;

        expect(await cleanup).toBeInstanceOf(Error);
        expect(events).not.toContain('save');
        expect(events).not.toContain('publish');
    });

    describe('shouldDeferAttachmentPrepareUntilRead (fresh-join-attachment-posture packet -10)', () => {
        const base = {
            backend: 'file' as const,
            encryptionState: 'off' as const,
            discoveredScopeLabel: undefined,
            activeScopeLabel: 'file#aaaaaaaa',
            hasCompletedCycleAgainstLocation: false,
        };

        it('never defers for the cloud backend, which has no encryption', () => {
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                ...base,
                backend: 'cloud',
                hasCompletedCycleAgainstLocation: false,
            })).toBe(false);
        });

        it('does not defer once a fast-sync cycle has completed against this off-state location', () => {
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                ...base,
                hasCompletedCycleAgainstLocation: true,
            })).toBe(false);
        });

        it('treats an unreadable ("unknown") posture the same as off — fail closed, defer', () => {
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                ...base,
                encryptionState: 'unknown',
                hasCompletedCycleAgainstLocation: false,
            })).toBe(true);
        });

        it.each([

            ['enabled', 'file#aaaaaaaa', false],
            ['enabled', 'file#bbbbbbbb', false],
            ['enabled', undefined, false],
            ['remote-plaintext', 'file#aaaaaaaa', false],
            ['remote-plaintext', undefined, false],
            ['remote-encrypted-no-key', 'file#aaaaaaaa', false],
            ['remote-encrypted-no-key', 'file#bbbbbbbb', true],
            ['remote-encrypted-no-key', undefined, true],
        ] as const)('%s with discoveredScopeLabel %s -> defer=%s', (encryptionState, discoveredScopeLabel, expected) => {
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                ...base,
                encryptionState,
                discoveredScopeLabel,
                hasCompletedCycleAgainstLocation: false,
            })).toBe(expected);
        });
    });

    describe('hasAttachmentSyncWork (#1119 follow-up)', () => {
        const SCOPE = JSON.stringify(['file', '/sync']);

        const dataWith = (attachment: Partial<Attachment>): AppData => ({
            ...emptyAppData(),
            tasks: [{
                id: 'task-1',
                title: 'Task',
                status: 'next',
                tags: [],
                contexts: [],
                createdAt: '2026-09-01T00:00:00.000Z',
                updatedAt: '2026-09-01T00:00:00.000Z',
                attachments: [{
                    id: 'attachment-1',
                    kind: 'file',
                    title: 'doc.txt',
                    uri: `${MANAGED_ATTACHMENTS_DIR}doc.txt`,
                    cloudKey: 'attachments/attachment-1.txt',
                    localStatus: 'available',
                    contentMtimeMs: 1000,
                    contentSize: 3,
                    createdAt: '2026-09-01T00:00:00.000Z',
                    updatedAt: '2026-09-01T00:00:00.000Z',
                    ...attachment,
                }],
            }],
        });

        afterEach(() => {
            clearAttachmentPresenceStamp();
        });

        it('reports no work for a settled managed attachment inside the reconciliation interval', async () => {
            markAttachmentPresenceReconciled(SCOPE);
            await expect(__syncServiceTestUtils.hasAttachmentSyncWork(dataWith({}), SCOPE)).resolves.toBe(false);
        });

        it('reports work when the daily presence proof is due', async () => {
            await expect(__syncServiceTestUtils.hasAttachmentSyncWork(dataWith({}), SCOPE)).resolves.toBe(true);
        });

        it.each([
            ['no cloudKey yet', { cloudKey: undefined }],
            ['no local copy', { uri: '' }],
            ['localStatus missing', { localStatus: 'missing' as const }],
            ['localStatus downloading', { localStatus: 'downloading' as const }],
            ['localStatus not yet known', { localStatus: undefined }],
            ['a pending content upload', { pendingContentUpload: true }],

            ['no recorded content mtime', { contentMtimeMs: undefined }],
            ['no recorded content size', { contentSize: undefined }],

            ['an external file reference', { uri: '/home/user/Documents/spec.pdf' }],
        ])('still reports work with %s, even with a fresh stamp', async (_label, overrides) => {
            markAttachmentPresenceReconciled(SCOPE);
            await expect(
                __syncServiceTestUtils.hasAttachmentSyncWork(dataWith(overrides), SCOPE),
            ).resolves.toBe(true);
        });

        it('leaves a file that answered not-found out of the work while its backoff holds', async () => {

            markAttachmentPresenceReconciled(SCOPE);
            const missing = dataWith({ uri: '', localStatus: 'missing' });
            await expect(__syncServiceTestUtils.hasAttachmentSyncWork(missing, SCOPE)).resolves.toBe(true);
            vi.mocked(isAttachmentDownloadBackedOff).mockImplementation((id) => id === 'attachment-1');
            try {
                await expect(__syncServiceTestUtils.hasAttachmentSyncWork(missing, SCOPE)).resolves.toBe(false);
            } finally {
                vi.mocked(isAttachmentDownloadBackedOff).mockReset();
                vi.mocked(isAttachmentDownloadBackedOff).mockReturnValue(false);
            }
        });

        it('reports work for a pending remote delete regardless of the stamp', async () => {
            markAttachmentPresenceReconciled(SCOPE);
            const data = dataWith({});
            data.settings.attachments = {
                pendingRemoteDeletes: [{ cloudKey: 'attachments/attachment-9.txt' }],
            };
            await expect(__syncServiceTestUtils.hasAttachmentSyncWork(data, SCOPE)).resolves.toBe(true);
        });

        it('reports no work at all for a library with no file attachments', async () => {
            markAttachmentPresenceReconciled(SCOPE);
            await expect(__syncServiceTestUtils.hasAttachmentSyncWork(emptyAppData(), SCOPE)).resolves.toBe(false);
        });
    });

    describe('hasCompletedCycleAgainstLocation (#1119 stamp feeding the #1138 posture gate)', () => {
        const FILE_SCOPE = JSON.stringify(['file', '/sync']);

        afterEach(() => {
            clearAttachmentPresenceStamp();
        });

        it('is not established on a fresh file-backend device, so the prepare phase defers', () => {
            const established = __syncServiceTestUtils.hasCompletedCycleAgainstLocation({
                backend: 'file',
                locationScope: FILE_SCOPE,
                fastSyncScope: null,
            });
            expect(established).toBe(false);
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                backend: 'file',
                encryptionState: 'off',
                discoveredScopeLabel: undefined,
                activeScopeLabel: 'file#aaaaaaaa',
                hasCompletedCycleAgainstLocation: established,
            })).toBe(true);
        });

        it('is established once a presence pass completed against this location', () => {
            markAttachmentPresenceReconciled(FILE_SCOPE);
            const established = __syncServiceTestUtils.hasCompletedCycleAgainstLocation({
                backend: 'file',
                locationScope: FILE_SCOPE,
                fastSyncScope: null,
            });
            expect(established).toBe(true);
            expect(__syncServiceTestUtils.shouldDeferAttachmentPrepareUntilRead({
                backend: 'file',
                encryptionState: 'off',
                discoveredScopeLabel: undefined,
                activeScopeLabel: 'file#aaaaaaaa',
                hasCompletedCycleAgainstLocation: established,
            })).toBe(false);
        });

        it('never lets a stamp from another location vouch for this one', () => {
            markAttachmentPresenceReconciled(JSON.stringify(['file', '/other-sync']));
            expect(__syncServiceTestUtils.hasCompletedCycleAgainstLocation({
                backend: 'file',
                locationScope: FILE_SCOPE,
                fastSyncScope: null,
            })).toBe(false);
        });
    });

    it('keeps file watcher ignores active until sync completion after writing the sync file', async () => {
        const getMonotonicNowSpy = vi.spyOn(SyncService as any, 'getMonotonicNow');
        getMonotonicNowSpy.mockReturnValue(9_000);

        await (SyncService as any).markSyncWrite({
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        } satisfies AppData);

        expect((SyncService as any).fileWriteIgnoreActive).toBe(true);
        expect((SyncService as any).ignoreFileEventsUntil).toBe(Number.POSITIVE_INFINITY);

        (SyncService as any).finalizeSyncWriteIgnoreWindow();

        expect((SyncService as any).fileWriteIgnoreActive).toBe(false);
        expect((SyncService as any).ignoreFileEventsUntil).toBe(11_000);
        getMonotonicNowSpy.mockRestore();
    });

    it('finalizes the sync file ignore window when external keep-local writes fail', async () => {
        const getMonotonicNowSpy = vi.spyOn(SyncService as any, 'getMonotonicNow');
        getMonotonicNowSpy.mockReturnValue(9_000);
        const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'save_data') return undefined;
            if (command === 'acquire_file_sync_lease') return 'lease-token';
            if (command === 'release_file_sync_lease') {
                expect(args?.token).toBe('lease-token');
                return undefined;
            }
            if (command === 'write_sync_file') {
                expect(args?.leaseToken).toBe('lease-token');
                throw new Error('disk full');
            }
            throw new Error(`unexpected command: ${command}`);
        });
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
            isTauriRuntime: () => true,
        });
        await __syncServiceTestUtils.persistLocalDataForTests({
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        });
        (SyncService as any).didMigrate = true;
        (SyncService as any).pendingExternalSyncChange = {
            path: '/tmp/mindwtr-sync.json',
            localHash: 'local-hash',
            incomingHash: 'incoming-hash',
        };

        const result = await SyncService.resolveExternalSyncChange('keep-local');

        expect(result).toEqual({ success: false, error: 'disk full' });
        expect((SyncService as any).pendingExternalSyncChange).toEqual({
            path: '/tmp/mindwtr-sync.json',
            localHash: 'local-hash',
            incomingHash: 'incoming-hash',
        });
        expect((SyncService as any).fileWriteIgnoreActive).toBe(false);
        expect((SyncService as any).ignoreFileEventsUntil).toBe(11_000);
        getMonotonicNowSpy.mockRestore();
    });
});

describe('SyncService orchestration', () => {
    const createDeferred = <T = void>() => {
        let resolve!: (value: T | PromiseLike<T>) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new Promise<T>((nextResolve, nextReject) => {
            resolve = nextResolve;
            reject = nextReject;
        });
        return { promise, resolve, reject };
    };

    const countInFlightStarts = (snapshots: Array<ReturnType<typeof SyncService.getSyncStatus>>) => (
        snapshots.reduce((count, snapshot, index) => {
            const previous = snapshots[index - 1];
            if (!previous?.inFlight && snapshot.inFlight) {
                return count + 1;
            }
            return count;
        }, 0)
    );

    it('includes admitted sync-service queue work in its idle gate', async () => {
        const operation = createDeferred();
        const queued = __syncServiceTestUtils.runSyncRestoreExclusiveForTests(() => operation.promise);
        let idleSettled = false;
        const idle = SyncService.waitForSyncIdle(1_000).then((result) => {
            idleSettled = true;
            return result;
        });

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(idleSettled).toBe(false);
        operation.resolve();
        await queued;
        await expect(idle).resolves.toBe(true);
    });

    it('normalizes a native busy File Sync lease into a neutral deferred result', async () => {
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => ({
                fetchData: vi.fn(async () => undefined),
                lastDataChangeAt: 0,
                settings: {},
                setError: vi.fn(),
                updateSettings: vi.fn(async () => undefined),
            }) as any,
            invoke: vi.fn(async (command: string) => {
                if (command === 'acquire_file_sync_lease') {
                    throw new Error('SYNC_FILE_LOCK_BUSY: lock held by another process');
                }
                throw new Error(`unexpected command: ${command}`);
            }) as any,
            isTauriRuntime: () => false,
        });

        const result = await SyncService.performSync({
            manual: true,
            configOverride: { backend: 'file', syncPath: '/tmp/mindwtr-sync/data.json' },
        });

        expect(result).toMatchObject({
            success: true,
            skipped: 'fileSyncLockBusy',
            fileSyncLockDeferred: 'busy',
        });
        expect(result.error).toBeUndefined();
        expect(SyncService.getSyncStatus()).toMatchObject({
            inFlight: false,
            lastResult: null,
            lastResultAt: null,
        });
    });

    it('returns an actionable failure when the native File Sync lease is unavailable', async () => {
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => ({
                fetchData: vi.fn(async () => undefined),
                lastDataChangeAt: 0,
                settings: {},
                setError: vi.fn(),
                updateSettings: vi.fn(async () => undefined),
            }) as any,
            invoke: vi.fn(async (command: string) => {
                if (command === 'acquire_file_sync_lease') {
                    throw new Error('SYNC_FILE_LOCK_UNAVAILABLE: platform lease API failed');
                }
                throw new Error(`unexpected command: ${command}`);
            }) as any,
            isTauriRuntime: () => false,
        });

        const result = await SyncService.performSync({
            manual: true,
            configOverride: { backend: 'file', syncPath: '/tmp/mindwtr-sync/data.json' },
        });

        expect(result).toMatchObject({ success: false, fileSyncLockUnavailable: true });
        expect(result.error).toContain('Safe File Sync locking is unavailable');
    });

    it('normalizes the native lock-open failure into localized File Sync recovery', async () => {
        __syncServiceTestUtils.setDependenciesForTests({
            flushPendingSave: vi.fn(async () => undefined),
            getStoreState: () => ({
                fetchData: vi.fn(async () => undefined),
                lastDataChangeAt: 0,
                settings: {},
                setError: vi.fn(),
                updateSettings: vi.fn(async () => undefined),
            }) as any,
            invoke: vi.fn(async (command: string) => {
                if (command === 'acquire_file_sync_lease') {
                    throw new Error('Failed to open sync lock: permission denied');
                }
                throw new Error(`unexpected command: ${command}`);
            }) as any,
            isTauriRuntime: () => false,
        });

        await expect(SyncService.performSync({
            manual: true,
            configOverride: { backend: 'file', syncPath: '/tmp/mindwtr-sync/data.json' },
        })).resolves.toMatchObject({
            success: false,
            fileSyncLockUnavailable: true,
            error: expect.stringContaining('Safe File Sync locking is unavailable'),
        });
    });

    it('keeps a completed desktop File Sync cycle successful when lease release is deferred', async () => {
        const setupSpy = vi.spyOn(SyncService as any, 'setupDesktopCycle').mockImplementation(async (context: any) => {
            context.backend = 'file';
            context.fileSyncLeaseToken = 'cycle-lease';
            return {
                kind: 'ready',
                backend: 'file',
                fastSyncScope: null,
                io: {
                    readRemote: vi.fn(async () => null),
                    writeRemote: vi.fn(async () => undefined),
                },
            };
        });
        try {
            __syncServiceTestUtils.setDependenciesForTests({
                flushPendingSave: vi.fn(async () => undefined),
                getStoreState: () => ({
                    fetchData: vi.fn(async () => undefined),
                    lastDataChangeAt: 0,
                    settings: {},
                    setError: vi.fn(),
                    updateSettings: vi.fn(async () => undefined),
                }) as any,
                applySyncedDataToStore: vi.fn(),
                performSyncCycle: vi.fn(async () => ({
                    data: { tasks: [], projects: [], sections: [], areas: [], settings: {} },
                    status: 'success',
                    stats: { tasks: {}, projects: {}, sections: {}, areas: {} },
                })) as any,
                invoke: vi.fn(async (command: string) => {
                    if (command === 'release_file_sync_lease') {
                        throw new Error('SYNC_FILE_LOCK_UNAVAILABLE: release failed');
                    }
                    throw new Error(`unexpected command: ${command}`);
                }) as any,
                isTauriRuntime: () => false,
            });

            const result = await SyncService.performSync({ manual: true });

            expect(result).toMatchObject({ success: true, fileSyncLockDeferred: 'cleanup' });
        } finally {
            setupSpy.mockRestore();
        }
    });

    it('restores the File Sync contention retry budget after an ordinary follow-up', async () => {
        let setupAttempt = 0;
        const setupSpy = vi.spyOn(SyncService as any, 'setupDesktopCycle').mockImplementation(async () => {
            setupAttempt += 1;
            if (setupAttempt === 1 || setupAttempt === 3) {
                throw new SyncFileLockBusyError(5);
            }
            return {
                kind: 'ready',
                backend: 'file',
                fastSyncScope: null,
                io: {
                    readRemote: vi.fn(async () => null),
                    writeRemote: vi.fn(async () => ({
                        serverMergedRemoteData: setupAttempt === 2,
                    })),
                },
            };
        });
        try {
            __syncServiceTestUtils.setDependenciesForTests({
                flushPendingSave: vi.fn(async () => undefined),
                getStoreState: () => ({
                    fetchData: vi.fn(async () => undefined),
                    lastDataChangeAt: 0,
                    settings: {},
                    setError: vi.fn(),
                    updateSettings: vi.fn(async () => undefined),
                }) as any,
                getInMemoryAppDataSnapshot: () => emptyAppData(),
                applySyncedDataToStore: vi.fn(),
                performSyncCycle: vi.fn(async (io: any) => {
                    const local = await io.readLocal();
                    await io.writeRemote(local);
                    return {
                        data: local,
                        status: 'success',
                        stats: { tasks: {}, projects: {}, sections: {}, areas: {} },
                    };
                }) as any,
                isTauriRuntime: () => false,
            });

            await expect(SyncService.performSync({ manual: true })).resolves.toMatchObject({
                success: true,
                fileSyncLockDeferred: 'busy',
            });

            await waitForAssertion(() => expect(setupSpy).toHaveBeenCalledTimes(4));
            await waitForAssertion(() => expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
            }));
        } finally {
            setupSpy.mockRestore();
        }
    });

    it('re-runs a queued sync cycle after the in-flight sync finishes', async () => {
        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        let backendCalls = 0;
        backendSpy.mockImplementation(async () => {
            backendCalls += 1;
            if (backendCalls === 1) {
                await firstRun.promise;
            }
            return 'off';
        });
        const snapshots: Array<ReturnType<typeof SyncService.getSyncStatus>> = [];
        const unsubscribe = SyncService.subscribeSyncStatus((status) => {
            snapshots.push({ ...status });
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: false,
            });
        });
        const second = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();

        const [firstResult, secondResult] = await Promise.all([first, second]);
        expect(firstResult.success).toBe(true);
        expect(secondResult.success).toBe(true);
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
            expect(countInFlightStarts(snapshots)).toBe(2);
        });
        unsubscribe();

        expect(snapshots.some((status) => status.queued === true)).toBe(true);
    });

    it('queues an additional follow-up when a new request lands during the queued rerun', async () => {
        const firstRun = createDeferred();
        const secondRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        let backendCalls = 0;
        backendSpy.mockImplementation(async () => {
            backendCalls += 1;
            if (backendCalls === 1) {
                await firstRun.promise;
            } else if (backendCalls === 2) {
                await secondRun.promise;
            }
            return 'off';
        });
        const snapshots: Array<ReturnType<typeof SyncService.getSyncStatus>> = [];
        const unsubscribe = SyncService.subscribeSyncStatus((status) => {
            snapshots.push({ ...status });
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: false,
            });
        });
        const second = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();
        await waitForAssertion(() => {
            expect(backendCalls).toBeGreaterThanOrEqual(2);
            expect(SyncService.getSyncStatus().inFlight).toBe(true);
        });
        const third = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        secondRun.resolve();

        const [firstResult, secondResult, thirdResult] = await Promise.all([first, second, third]);
        expect(firstResult.success).toBe(true);
        expect(secondResult.success).toBe(true);
        expect(thirdResult.success).toBe(true);
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
            expect(countInFlightStarts(snapshots)).toBe(3);
        });
        unsubscribe();
    });

    it('emits queued status updates while a sync is already in flight', async () => {
        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        let backendCalls = 0;
        backendSpy.mockImplementation(async () => {
            backendCalls += 1;
            if (backendCalls === 1) {
                await firstRun.promise;
            }
            return 'off';
        });

        const snapshots: Array<ReturnType<typeof SyncService.getSyncStatus>> = [];
        const unsubscribe = SyncService.subscribeSyncStatus((status) => {
            snapshots.push({ ...status });
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: false,
            });
        });
        const second = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();
        await Promise.all([first, second]);
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
        });
        unsubscribe();

        expect(snapshots.some((status) => status.inFlight === true)).toBe(true);
        expect(snapshots.some((status) => status.queued === true)).toBe(true);
    });

    it('waits for the active cycle and then proves a transient configuration on its own run', async () => {

        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        backendSpy.mockImplementation(async () => {
            await firstRun.promise;
            return 'off';
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus().inFlight).toBe(true);
        });
        let proofSettled = false;
        const proof = SyncService.performSync({
            activationProbe: true,
            configOverride: { backend: 'off' },
            manual: true,
        }).then((result) => {
            proofSettled = true;
            return result;
        });

        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(proofSettled).toBe(false);
        expect(SyncService.getSyncStatus().queued).toBe(false);

        firstRun.resolve();
        await first;
        const proofResult = await proof;
        expect(proofResult).not.toMatchObject({ skipped: 'requeued' });
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
            });
        });

        expect(backendSpy).toHaveBeenCalledTimes(1);
    });

    it('serializes re-entrant sync calls triggered by sync status listeners', async () => {
        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        backendSpy.mockImplementation(async () => {
            await firstRun.promise;
            return 'off';
        });
        const snapshots: Array<ReturnType<typeof SyncService.getSyncStatus>> = [];
        const unsubscribeSnapshots = SyncService.subscribeSyncStatus((status) => {
            snapshots.push({ ...status });
        });

        let triggered = false;
        const unsubscribe = SyncService.subscribeSyncStatus((status) => {
            if (status.inFlight && !triggered) {
                triggered = true;
                void SyncService.performSync().catch(() => undefined);
            }
        });

        const resultPromise = SyncService.performSync();
        await waitForAssertion(() => {
            expect(triggered).toBe(true);
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();
        const result = await resultPromise;
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
            expect(countInFlightStarts(snapshots)).toBe(2);
        });
        unsubscribe();
        unsubscribeSnapshots();

        expect(result.success).toBe(true);
        expect(snapshots.some((status) => status.queued === true)).toBe(true);
    });

    it('uses the latest queued sync options for the follow-up run', async () => {
        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        let backendCalls = 0;
        backendSpy.mockImplementation(async () => {
            backendCalls += 1;
            if (backendCalls === 1) {
                await firstRun.promise;
            }
            return 'off';
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: false,
            });
        });
        const second = SyncService.performSync({ backendOverride: 'cloud' });
        const third = SyncService.performSync({ backendOverride: 'off' });
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();

        const [firstResult, secondResult, thirdResult] = await Promise.all([first, second, third]);
        expect(firstResult.success).toBe(true);
        expect(secondResult.success).toBe(true);
        expect(thirdResult.success).toBe(true);
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
        });

        expect(backendCalls).toBe(1);
    });

    it('runs a queued follow-up sync after an in-flight failure and answers the queued request with it', async () => {
        const firstRun = createDeferred();
        const backendSpy = vi.spyOn(SyncService as any, 'getSyncBackend');
        let backendCalls = 0;
        backendSpy.mockImplementation(async () => {
            backendCalls += 1;
            if (backendCalls === 1) {
                await firstRun.promise;
                throw new Error('temporary backend failure');
            }
            return 'off';
        });

        const first = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: false,
            });
        });
        const second = SyncService.performSync();
        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: true,
                queued: true,
            });
        });
        firstRun.resolve();
        const [firstResult, secondResult] = await Promise.all([first, second]);

        expect(firstResult.success).toBe(false);
        expect(secondResult.success).toBe(true);

        await waitForAssertion(() => {
            expect(SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                queued: false,
                lastResult: 'success',
            });
        });
    });

    it('does not advance the last successful local change marker if sync status persistence fails', async () => {
        const updateSettings = vi.fn(async () => {
            throw new Error('disk full');
        });
        const storeState = {
            lastDataChangeAt: 123,
            updateSettings,
        };
        __syncServiceTestUtils.setDependenciesForTests({
            getStoreState: () => storeState as any,
            logWarn: vi.fn(async () => undefined) as any,
        });

        const persisted = await (SyncService as any).persistSuccessfulSyncStatus(
            'success',
            '2026-04-01T00:00:00.000Z'
        );

        expect(persisted).toBe(false);
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect((SyncService as any).lastSuccessfulSyncLocalChangeAt).toBe(0);
    });

    it('reports pending local changes for desktop auto-sync only after local data changes', () => {
        const storeState = {
            lastDataChangeAt: 0,
        };
        __syncServiceTestUtils.setDependenciesForTests({
            getStoreState: () => storeState as any,
        });

        expect(SyncService.hasPendingLocalChangesForAutoSync()).toBe(false);

        (SyncService as any).lastSuccessfulSyncLocalChangeAt = 100;
        storeState.lastDataChangeAt = 100;
        expect(SyncService.hasPendingLocalChangesForAutoSync()).toBe(false);

        storeState.lastDataChangeAt = 101;
        expect(SyncService.hasPendingLocalChangesForAutoSync()).toBe(true);
    });

    it('refreshes store data without overwriting synced settings after a successful sync', async () => {
        const callOrder: string[] = [];
        const storeState = {
            lastDataChangeAt: 0,
            settings: {},
            fetchData: vi.fn(async () => {
                callOrder.push('fetchData');
            }),
            updateSettings: vi.fn(async () => {
                callOrder.push('updateSettings');
            }),
            setError: vi.fn(),
        };
        const setupSpy = vi.spyOn(SyncService as any, 'setupDesktopCycle').mockImplementation(async (context: any) => {
            context.backend = 'file';
            context.fileSyncLeaseToken = 'cycle-lease';
            return {
                kind: 'ready',
                backend: 'file',
                fastSyncScope: null,
                io: {
                    readRemote: vi.fn(async () => null),
                    writeRemote: vi.fn(async () => undefined),
                },
            };
        });

        try {
            __syncServiceTestUtils.setDependenciesForTests({
                flushPendingSave: vi.fn(async () => undefined),
                invoke: vi.fn(async (command: string, args?: Record<string, unknown>) => {
                    if (command === 'release_file_sync_lease') {
                        expect(args?.token).toBe('cycle-lease');
                        callOrder.push('releaseFileSyncLease');
                        return undefined;
                    }
                    throw new Error(`unexpected command: ${command}`);
                }) as any,
                getStoreState: () => storeState as any,
                applySyncedDataToStore: vi.fn(() => {
                    callOrder.push('applySyncedDataToStore');
                }),
                performSyncCycle: vi.fn(async () => ({
                    data: {
                        tasks: [],
                        projects: [],
                        sections: [],
                        areas: [],
                        settings: {},
                    } satisfies AppData,
                    status: 'success' as const,
                    stats: {
                        tasks: {},
                        projects: {},
                        sections: {},
                        areas: {},
                    } as any,
                })),
            });

            const result = await SyncService.performSync();

            expect(result.success).toBe(true);
            expect(callOrder).toEqual(['applySyncedDataToStore', 'releaseFileSyncLease']);
            expect(storeState.fetchData).not.toHaveBeenCalled();
            expect(storeState.updateSettings).not.toHaveBeenCalled();
        } finally {
            setupSpy.mockRestore();
        }
    });

    it('does not record fast-sync state after post-remote attachment phases change the sync payload', async () => {
        const syncedData: AppData = {
            tasks: [{
                id: 'task-1',
                title: 'Before cleanup',
                status: 'next',
                tags: [],
                contexts: [],

                attachments: [{
                    id: 'attachment-1',
                    kind: 'file',
                    title: 'notes.pdf',
                    uri: '/tmp/notes.pdf',
                    createdAt: '2026-04-01T00:00:00.000Z',
                    updatedAt: '2026-04-01T00:00:00.000Z',
                }],
                createdAt: '2026-04-01T00:00:00.000Z',
                updatedAt: '2026-04-01T00:00:00.000Z',
            }],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };
        const storeState = {
            lastDataChangeAt: 0,
            settings: {},
            fetchData: vi.fn(async () => undefined),
            updateSettings: vi.fn(async () => undefined),
            setError: vi.fn(),
        };
        const readRemoteFingerprint = vi.fn(async () => 'remote-fp-1');

        const setupSpy = vi.spyOn(SyncService as any, 'setupDesktopCycle').mockImplementation(async () => ({
            kind: 'ready',
            backend: 'file',
            fastSyncScope: 'scope-fast-state-test',
            io: {
                readRemote: vi.fn(async () => null),
                writeRemote: vi.fn(async () => undefined),
                readRemoteFingerprint,
                syncAttachments: vi.fn(async (data: AppData) => ({
                    ...data,
                    tasks: [{
                        ...data.tasks[0],
                        title: 'After cleanup',
                    }],
                })),
            },
        }));
        localStorage.removeItem('mindwtr-fast-sync-state-v1');

        try {
            __syncServiceTestUtils.setDependenciesForTests({
                isTauriRuntime: () => true,
                invoke: vi.fn(async (command: string) => (
                    command === 'get_data' ? (syncedData as unknown) : undefined
                )) as any,
                markLocalWrite: vi.fn(),
                markLocalSqliteWrite: vi.fn(),
                applySyncedDataToStore: vi.fn(),
                getExternalCalendars: async () => [],
                setExternalCalendars: vi.fn(),
                flushPendingSave: vi.fn(async () => undefined),
                getStoreState: () => storeState as any,
                performSyncCycle: vi.fn(async () => ({
                    data: syncedData,
                    status: 'success' as const,
                    stats: {
                        tasks: {},
                        projects: {},
                        sections: {},
                        areas: {},
                    } as any,
                })),
            });

            const result = await SyncService.performSync();

            expect(result.success).toBe(true);
            expect(localStorage.getItem('mindwtr-fast-sync-state-v1')).toBeNull();
            expect(readRemoteFingerprint).not.toHaveBeenCalled();
        } finally {
            setupSpy.mockRestore();
            localStorage.removeItem('mindwtr-fast-sync-state-v1');
        }
    });
});
