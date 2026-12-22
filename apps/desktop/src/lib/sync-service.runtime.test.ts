import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearAttachmentPresenceStamp,
    markAttachmentPresenceReconciled,
} from './attachment-presence-scope';
import { computeSyncPayloadFingerprint, type AppData } from '@mindwtr/core';

type MockStoreState = {
    _allTasks: AppData['tasks'];
    _allProjects: AppData['projects'];
    _allSections: AppData['sections'];
    _allAreas: AppData['areas'];
    _allPeople: AppData['people'];
    lastDataChangeAt: number;
    settings: AppData['settings'];
    fetchData: ReturnType<typeof vi.fn>;
    updateSettings: ReturnType<typeof vi.fn>;
    setError: ReturnType<typeof vi.fn>;
};

const emptyStats = {
    tasks: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
    projects: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
    sections: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
    areas: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
};

const entityIds = (tasks: string[] = []) => ({
    tasks,
    projects: [],
    sections: [],
    areas: [],
    people: [],
});

const localData: AppData = {
    tasks: [
        {
            id: 'task-1',
            title: 'Task',
            status: 'inbox',
            tags: [],
            contexts: [],
            attachments: [
                {
                    id: 'att-1',
                    kind: 'file',
                    title: 'doc.txt',
                    uri: '/data/mindwtr/attachments/doc.txt',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            ],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    ],
    projects: [],
    sections: [],
    areas: [],
    people: [],
    settings: {},
};
const LOCAL_ATTACHMENT_HASH = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';

const buildResponse = (
    status: number,
    body: string,
    headers: Record<string, string> = {}
): Response => ({
    status,
    ok: status >= 200 && status < 300,
    headers: {
        get: (name: string) => headers[name.toLowerCase()] ?? null,
    } as Headers,
    text: async () => body,

    arrayBuffer: async () => {
        const bytes = new TextEncoder().encode(body);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    json: async () => {
        try {
            return JSON.parse(body);
        } catch {
            return {};
        }
    },
} as unknown as Response);

const invokeMock = vi.hoisted(() => vi.fn());
const invokeWithFileSyncLeaseMock = vi.hoisted(() => vi.fn());
const markLocalWriteMock = vi.hoisted(() => vi.fn());
const markLocalSqliteWriteMock = vi.hoisted(() => vi.fn());
const flushPendingSaveMock = vi.hoisted(() => vi.fn());
const performSyncCycleMock = vi.hoisted(() => vi.fn());
const getInMemoryAppDataSnapshotMock = vi.hoisted(() => vi.fn());
const applySyncedDataToStoreMock = vi.hoisted(() => vi.fn());
const useTaskStoreGetStateMock = vi.hoisted(() => vi.fn());
const logInfoMock = vi.hoisted(() => vi.fn());
const logWarnMock = vi.hoisted(() => vi.fn());
const logSyncErrorMock = vi.hoisted(() => vi.fn());
const externalCalendarGetMock = vi.hoisted(() => vi.fn());
const externalCalendarSetMock = vi.hoisted(() => vi.fn());
const fsMocks = vi.hoisted(() => ({
    BaseDirectory: { Data: 'data' },
    exists: vi.fn(),
    mkdir: vi.fn(),
    open: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    writeTextFile: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    readDir: vi.fn(),

    stat: vi.fn().mockRejectedValue(new Error('not stubbed')),
}));

const syncFsMocks = vi.hoisted(() => ({
    abandonAttachmentGeneration: vi.fn(),
    exists: vi.fn(),
    mkdir: vi.fn(),
    publishAttachmentGeneration: vi.fn(),
    reserveAttachmentGeneration: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(),
    stat: vi.fn(),
}));
const pathMocks = vi.hoisted(() => ({
    dataDir: vi.fn(),
    dirname: vi.fn(),
    join: vi.fn(),
}));
const storeStateRef = vi.hoisted(() => ({
    current: {
        _allTasks: [],
        _allProjects: [],
        _allSections: [],
        _allAreas: [],
        _allPeople: [],
        lastDataChangeAt: 1,
        settings: {},
        fetchData: vi.fn(),
        updateSettings: vi.fn(),
        setError: vi.fn(),
    } as MockStoreState,
}));

vi.mock('@tauri-apps/plugin-fs', () => fsMocks);

vi.mock('./sync-fs', () => syncFsMocks);

vi.mock('@tauri-apps/api/path', () => pathMocks);

const syncServiceModulePromise = import('./sync-service');

const ESTABLISHED_FILE_LOCATION_SCOPE = JSON.stringify(['file', '/sync/data.json']);

describe('desktop sync-service runtime', () => {
    beforeEach(async () => {
        const syncServiceModule = await syncServiceModulePromise;
        await syncServiceModule.SyncService.resetForTests();

        (syncServiceModule.SyncService as any).didMigrate = true;
        vi.clearAllMocks();
        clearAttachmentPresenceStamp();
        markAttachmentPresenceReconciled(ESTABLISHED_FILE_LOCATION_SCOPE);

        storeStateRef.current = {
            _allTasks: structuredClone(localData.tasks),
            _allProjects: [],
            _allSections: [],
            _allAreas: [],
            _allPeople: [],
            lastDataChangeAt: 1,
            settings: {},
            fetchData: vi.fn().mockResolvedValue(undefined),
            updateSettings: vi.fn().mockResolvedValue(undefined),
            setError: vi.fn(),
        };

        useTaskStoreGetStateMock.mockImplementation(() => storeStateRef.current);
        flushPendingSaveMock.mockResolvedValue(undefined);
        getInMemoryAppDataSnapshotMock.mockImplementation(() => ({
            tasks: structuredClone(storeStateRef.current._allTasks),
            projects: structuredClone(storeStateRef.current._allProjects),
            sections: structuredClone(storeStateRef.current._allSections),
            areas: structuredClone(storeStateRef.current._allAreas),
            people: structuredClone(storeStateRef.current._allPeople),
            settings: structuredClone(storeStateRef.current.settings),
        }));
        applySyncedDataToStoreMock.mockImplementation((data: AppData) => {
            storeStateRef.current = {
                ...storeStateRef.current,
                _allTasks: structuredClone(data.tasks),
                _allProjects: structuredClone(data.projects),
                _allSections: structuredClone(data.sections),
                _allAreas: structuredClone(data.areas),
                _allPeople: structuredClone(data.people ?? []),
                settings: structuredClone(data.settings),
            };
        });
        externalCalendarGetMock.mockResolvedValue([]);
        externalCalendarSetMock.mockResolvedValue(undefined);
        logSyncErrorMock.mockResolvedValue(null);

        fsMocks.exists.mockImplementation(async (path: string) => path === 'mindwtr/attachments/doc.txt');
        fsMocks.mkdir.mockResolvedValue(undefined);
        fsMocks.open.mockImplementation(async (_path: string, options?: { write?: boolean }) => {
            if (options?.write) {
                return {
                    write: vi.fn(async (bytes: Uint8Array) => bytes.byteLength),
                    close: vi.fn().mockResolvedValue(undefined),
                };
            }
            let finished = false;
            return {
                read: vi.fn(async (buffer: Uint8Array) => {
                    if (finished) return null;
                    buffer.set([1, 2, 3]);
                    finished = true;
                    return 3;
                }),
                close: vi.fn().mockResolvedValue(undefined),
            };
        });
        fsMocks.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
        fsMocks.writeFile.mockResolvedValue(undefined);
        fsMocks.writeTextFile.mockResolvedValue(undefined);
        fsMocks.rename.mockResolvedValue(undefined);
        fsMocks.remove.mockResolvedValue(undefined);
        fsMocks.readDir.mockResolvedValue([]);
        syncFsMocks.exists.mockImplementation(async (path: string) => path === 'mindwtr/attachments/doc.txt');
        syncFsMocks.mkdir.mockResolvedValue(undefined);
        syncFsMocks.abandonAttachmentGeneration.mockResolvedValue(undefined);
        syncFsMocks.publishAttachmentGeneration.mockResolvedValue({ status: 'published' });
        syncFsMocks.reserveAttachmentGeneration.mockImplementation(async (
            _leaseToken: string,
            targetPath: string,
        ) => {
            const separatorIndex = Math.max(targetPath.lastIndexOf('/'), targetPath.lastIndexOf('\\'));
            const separator = targetPath.includes('\\') ? '\\' : '/';
            return {
                operationId: 'runtime-publication-1',
                scratchPath: `${targetPath.slice(0, separatorIndex)}${separator}.mindwtr-attachment-generation-runtime-publication-1.tmp`,
            };
        });
        syncFsMocks.rename.mockResolvedValue(undefined);
        syncFsMocks.remove.mockResolvedValue(undefined);
        syncFsMocks.stat.mockResolvedValue({
            mtimeMs: new Date('2026-01-01T00:00:00.000Z').getTime(),
            size: 3,
        });
        pathMocks.dataDir.mockResolvedValue('/data');
        pathMocks.dirname.mockImplementation(async (path: string) => path.replace(/[\\/][^\\/]+$/, ''));
        pathMocks.join.mockImplementation(async (...parts: string[]) => parts.join('/'));

        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localData);
            if (command === 'save_data') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        invokeWithFileSyncLeaseMock.mockImplementation(
            async (command: string, args?: Record<string, unknown>) => {
                if (command === 'acquire_file_sync_lease') return 'runtime-file-sync-lease';
                if (command === 'release_file_sync_lease') return undefined;
                return invokeMock(command, args);
            },
        );

        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            writeLocal: (data: AppData) => Promise<void>;
        }) => {
            const merged = await io.readLocal();
            storeStateRef.current = {
                ...storeStateRef.current,
                lastDataChangeAt: 2,
            };
            await io.writeLocal(merged);
            return { status: 'success', stats: emptyStats, data: merged };
        });

        syncServiceModule.__syncServiceTestUtils.resetDependenciesForTests();
        syncServiceModule.__syncServiceTestUtils.setDependenciesForTests({
            isTauriRuntime: () => true,
            invoke: invokeWithFileSyncLeaseMock as unknown as <T>(
                command: string,
                args?: Record<string, unknown>,
            ) => Promise<T>,
            getStoreState: useTaskStoreGetStateMock as typeof useTaskStoreGetStateMock,
            flushPendingSave: flushPendingSaveMock as typeof flushPendingSaveMock,
            performSyncCycle: performSyncCycleMock as typeof performSyncCycleMock,
            getInMemoryAppDataSnapshot: getInMemoryAppDataSnapshotMock as typeof getInMemoryAppDataSnapshotMock,
            applySyncedDataToStore: applySyncedDataToStoreMock as typeof applySyncedDataToStoreMock,
            markLocalWrite: markLocalWriteMock as typeof markLocalWriteMock,
            markLocalSqliteWrite: markLocalSqliteWriteMock as typeof markLocalSqliteWriteMock,
            reportError: vi.fn(),
            logInfo: logInfoMock as typeof logInfoMock,
            logWarn: logWarnMock as typeof logWarnMock,
            logSyncError: logSyncErrorMock as typeof logSyncErrorMock,
            sanitizeLogMessage: (value: string) => value,
            getExternalCalendars: externalCalendarGetMock as typeof externalCalendarGetMock,
            setExternalCalendars: externalCalendarSetMock as typeof externalCalendarSetMock,
        });
    }, 30_000);

    it('does not publish deferred attachment metadata when local changes abort before post-merge', async () => {
        const syncServiceModule = await syncServiceModulePromise;

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toEqual({ success: true, skipped: 'requeued' });
        expect(invokeWithFileSyncLeaseMock).toHaveBeenCalledWith('acquire_file_sync_lease', {
            path: '/sync/data.json',
        });
        expect(invokeWithFileSyncLeaseMock).toHaveBeenCalledWith('release_file_sync_lease', {
            token: 'runtime-file-sync-lease',
        });
        expect(markLocalWriteMock).toHaveBeenCalledTimes(1);
        expect(markLocalSqliteWriteMock).toHaveBeenCalledTimes(2);
        expect(invokeMock).toHaveBeenCalledWith('save_data', {
            baselineEntities: {
                settings: {},
                tasks: [expect.objectContaining({
                    id: 'task-1',
                    attachments: [expect.objectContaining({ id: 'att-1' })],
                })],
                observedEntityIds: entityIds(['task-1']),
            },
            data: expect.objectContaining({
                tasks: [
                    expect.objectContaining({
                        id: 'task-1',
                        attachments: [
                            expect.objectContaining({
                                id: 'att-1',
                                cloudKey: undefined,
                                localStatus: 'available',
                                pendingContentUpload: undefined,
                            }),
                        ],
                    }),
                ],
            }),
        });
        expect(fsMocks.writeFile).not.toHaveBeenCalled();
        expect(syncFsMocks.rename).not.toHaveBeenCalled();
    });

    describe('fresh join on the file backend (#1138 / #1119 stamp)', () => {
        it('skips the attachment prepare phase until a cycle has completed against this location', async () => {
            const syncServiceModule = await syncServiceModulePromise;
            clearAttachmentPresenceStamp();

            await syncServiceModule.SyncService.performSync();

            expect(logInfoMock).toHaveBeenCalledWith(
                'Attachment pre-sync skipped',
                { scope: 'sync', extra: { backend: 'file', reason: 'encryption-recheck' } },
            );
        });

        it('runs the attachment prepare phase once the presence stamp names this location', async () => {
            const syncServiceModule = await syncServiceModulePromise;

            markAttachmentPresenceReconciled(ESTABLISHED_FILE_LOCATION_SCOPE);

            await syncServiceModule.SyncService.performSync();

            expect(logInfoMock).not.toHaveBeenCalledWith(
                'Attachment pre-sync skipped',
                expect.anything(),
            );
        });

        it('never lets a stamp from another sync folder establish this one', async () => {
            const syncServiceModule = await syncServiceModulePromise;
            clearAttachmentPresenceStamp();
            markAttachmentPresenceReconciled(JSON.stringify(['file', '/some/other/folder/data.json']));

            await syncServiceModule.SyncService.performSync();

            expect(logInfoMock).toHaveBeenCalledWith(
                'Attachment pre-sync skipped',
                { scope: 'sync', extra: { backend: 'file', reason: 'encryption-recheck' } },
            );
        });
    });

    it('treats pending remote write backoff as a skipped sync', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        performSyncCycleMock.mockResolvedValue({
            status: 'skipped',
            skipped: 'pendingRemoteWriteBackoff',
            retryInMs: 5_000,
            message: 'Sync paused briefly after remote write failure. Retry in about 5s.',
            data: localData,
        });

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toEqual({ success: true, skipped: 'pendingRemoteWriteBackoff', remoteWriteDeferred: true });
        expect(storeStateRef.current.setError).not.toHaveBeenCalled();
    });

    it('clears a queued follow-up when the refreshed local snapshot already matches the sync result', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const syncedAttachment = {
            ...localData.tasks[0].attachments?.[0],
            cloudKey: 'attachments/att-1.txt',
            uri: '',
            localStatus: undefined,
        } as NonNullable<AppData['tasks'][number]['attachments']>[number];
        const baseData: AppData = {
            ...structuredClone(localData),
            tasks: [{
                ...localData.tasks[0],
                attachments: [syncedAttachment],
            }],
            settings: {},
        };
        const mergedData: AppData = {
            ...structuredClone(baseData),
            tasks: [{
                ...baseData.tasks[0],
                title: 'Merged from remote',
                updatedAt: '2026-01-01T00:01:00.000Z',
            }],
        };
        const localOnlyMergedData: AppData = {
            ...structuredClone(mergedData),
            tasks: [{
                ...mergedData.tasks[0],
                attachments: [{
                    ...mergedData.tasks[0].attachments?.[0],
                    uri: '/data/mindwtr/attachments/doc.txt',
                    localStatus: 'available',
                } as NonNullable<AppData['tasks'][number]['attachments']>[number]],
            }],
        };
        expect(computeSyncPayloadFingerprint(localOnlyMergedData)).toBe(computeSyncPayloadFingerprint(mergedData));
        let queuedResult: Promise<unknown> | null = null;

        storeStateRef.current = {
            ...storeStateRef.current,
            _allTasks: structuredClone(baseData.tasks),
            settings: {},
            lastDataChangeAt: 1,
        };
        getInMemoryAppDataSnapshotMock.mockImplementation(() => ({
            tasks: structuredClone(storeStateRef.current._allTasks),
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: structuredClone(storeStateRef.current.settings),
        }));
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(baseData);
            if (command === 'read_sync_file') return structuredClone(mergedData);
            if (command === 'save_data') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            writeLocal: (data: AppData) => Promise<void>;
        }) => {
            await io.readLocal();
            await io.writeLocal(mergedData);
            storeStateRef.current = {
                ...storeStateRef.current,
                _allTasks: structuredClone(localOnlyMergedData.tasks),
                settings: structuredClone(localOnlyMergedData.settings),
                lastDataChangeAt: 2,
            };
            queuedResult = syncServiceModule.SyncService.performSync();
            return { status: 'success', stats: emptyStats, data: mergedData };
        });

        const result = await syncServiceModule.SyncService.performSync();
        await queuedResult;
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(result).toEqual({ success: true, stats: emptyStats });
        expect(performSyncCycleMock).toHaveBeenCalledTimes(1);
        expect(syncServiceModule.SyncService.getSyncStatus()).toMatchObject({
            inFlight: false,
            queued: false,
            lastResult: 'success',
        });
    });

    it('never publishes an idle status while a queued follow-up sync takes over', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const syncedAttachment = {
            ...localData.tasks[0].attachments?.[0],
            cloudKey: 'attachments/att-1.txt',
            uri: '',
            localStatus: undefined,
        } as NonNullable<AppData['tasks'][number]['attachments']>[number];
        const baseData: AppData = {
            ...structuredClone(localData),
            tasks: [{
                ...localData.tasks[0],
                attachments: [syncedAttachment],
            }],
            settings: {},
        };
        const mergedData: AppData = {
            ...structuredClone(baseData),
            tasks: [{
                ...baseData.tasks[0],
                title: 'Merged from remote',
                updatedAt: '2026-01-01T00:01:00.000Z',
            }],
        };

        const editedDuringSync: AppData = {
            ...structuredClone(mergedData),
            tasks: [{
                ...mergedData.tasks[0],
                title: 'Edited during sync',
                updatedAt: '2026-01-01T00:02:00.000Z',
            }],
        };
        expect(computeSyncPayloadFingerprint(editedDuringSync)).not.toBe(computeSyncPayloadFingerprint(mergedData));

        const renderedStatuses: Array<{ inFlight: boolean; queued: boolean }> = [];
        let pendingStatus: { inFlight: boolean; queued: boolean } | null = null;
        const unsubscribe = syncServiceModule.SyncService.subscribeSyncStatus((status) => {
            const alreadyScheduled = pendingStatus !== null;
            pendingStatus = { inFlight: status.inFlight, queued: status.queued };
            if (alreadyScheduled) return;
            queueMicrotask(() => {
                if (pendingStatus) renderedStatuses.push(pendingStatus);
                pendingStatus = null;
            });
        });

        storeStateRef.current = {
            ...storeStateRef.current,
            _allTasks: structuredClone(baseData.tasks),
            settings: {},
            lastDataChangeAt: 1,
        };
        getInMemoryAppDataSnapshotMock.mockImplementation(() => ({
            tasks: structuredClone(storeStateRef.current._allTasks),
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: structuredClone(storeStateRef.current.settings),
        }));
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(baseData);
            if (command === 'read_sync_file') return structuredClone(mergedData);
            if (command === 'save_data') return undefined;
            if (command === 'write_sync_file') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        let queuedResult: Promise<unknown> | null = null;
        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            writeLocal: (data: AppData) => Promise<void>;
        }) => {
            const cycle = performSyncCycleMock.mock.calls.length;
            await io.readLocal();
            await io.writeLocal(mergedData);
            if (cycle === 1) {
                storeStateRef.current = {
                    ...storeStateRef.current,
                    _allTasks: structuredClone(editedDuringSync.tasks),
                    settings: structuredClone(editedDuringSync.settings),
                    lastDataChangeAt: 2,
                };
                queuedResult = syncServiceModule.SyncService.performSync();
            }
            return { status: 'success', stats: emptyStats, data: mergedData };
        });

        try {
            await syncServiceModule.SyncService.performSync();
            await queuedResult;
            expect(await syncServiceModule.SyncService.waitForSyncIdle(5000)).toBe(true);
        } finally {
            unsubscribe();
        }

        expect(performSyncCycleMock).toHaveBeenCalledTimes(2);
        const busy = renderedStatuses.map((status) => status.inFlight || status.queued);
        const firstBusy = busy.indexOf(true);
        const lastBusy = busy.lastIndexOf(true);
        expect(firstBusy).toBeGreaterThanOrEqual(0);
        expect(renderedStatuses.slice(firstBusy, lastBusy + 1))
            .not.toContainEqual({ inFlight: false, queued: false });
    });

    it('publishes an idle status when a sync cycle throws before its own idle publish', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localData);
            if (command === 'read_sync_file') return structuredClone(localData);
            if (command === 'save_data') return undefined;
            if (command === 'write_sync_file') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });

        logWarnMock.mockImplementation(() => {
            throw new Error('log sink offline');
        });

        try {
            await expect(syncServiceModule.SyncService.performSync({ activationProbe: true }))
                .rejects.toThrow('log sink offline');
        } finally {
            logWarnMock.mockReset();
        }

        expect(syncServiceModule.SyncService.getSyncStatus()).toMatchObject({
            inFlight: false,
            step: null,
        });
    });

    it('keeps the pending remote marker when local edits abort after remote write succeeds', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const pendingAt = '2026-01-01T00:00:00.000Z';
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localData);
            if (command === 'save_data') return undefined;
            if (command === 'write_sync_file') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        const syncData: AppData = {
            ...structuredClone(localData),
            tasks: [{
                ...localData.tasks[0],
                attachments: [],
            }],
        };
        const editedAfterRemote: AppData = {
            ...structuredClone(syncData),
            tasks: [{
                ...syncData.tasks[0],
                title: 'Edited after remote write',
            }],
            settings: {
                pendingRemoteWriteAt: pendingAt,
            },
        };
        performSyncCycleMock.mockImplementation(async (io: {
            writeLocal: (data: AppData) => Promise<void>;
            writeRemote: (data: AppData) => Promise<void>;
        }) => {
            const pendingData: AppData = {
                ...structuredClone(syncData),
                settings: {
                    pendingRemoteWriteAt: pendingAt,
                },
            };
            await io.writeLocal(pendingData);
            await io.writeRemote({
                ...pendingData,
                settings: {},
            });
            storeStateRef.current = {
                ...storeStateRef.current,
                lastDataChangeAt: 2,
            };
            getInMemoryAppDataSnapshotMock.mockReturnValue(editedAfterRemote);
            await io.writeLocal({
                ...pendingData,
                settings: {},
            });
            throw new Error('Expected final local write to abort');
        });

        const result = await syncServiceModule.SyncService.performSync();
        const saveDataCalls = invokeMock.mock.calls.filter(([command]) => command === 'save_data');
        const savedData = saveDataCalls[saveDataCalls.length - 1]?.[1]?.data as AppData | undefined;

        expect(result).toEqual({ success: true, skipped: 'requeued' });
        expect(saveDataCalls).toHaveLength(1);
        expect(savedData?.settings.pendingRemoteWriteAt).toBe(pendingAt);
    });

    it('uses native Tauri commands for self-hosted Cloud data sync on desktop', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const localCloudData: AppData = {
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };
        const remoteCloudData: AppData = {
            tasks: [{
                id: 'remote-task',
                title: 'Remote',
                status: 'next',
                tags: [],
                contexts: [],
                createdAt: '2026-06-08T00:00:00.000Z',
                updatedAt: '2026-06-08T00:00:00.000Z',
            }],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {},
        };
        const mergedCloudData: AppData = {
            ...structuredClone(remoteCloudData),
            tasks: [{
                ...remoteCloudData.tasks[0],
                title: 'Merged remote',
                updatedAt: '2026-06-08T00:01:00.000Z',
            }],
            settings: { lastSyncStatus: 'success' },
        };
        const httpFetchMock = vi.fn(async () => {
            throw new Error('JS HTTP helper should not perform Cloud data sync');
        });

        storeStateRef.current = {
            ...storeStateRef.current,
            _allTasks: [],
            _allProjects: [],
            _allSections: [],
            _allAreas: [],
            settings: {},
        };
        getInMemoryAppDataSnapshotMock.mockImplementation(() => structuredClone(localCloudData));
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'cloud';
            if (command === 'get_sync_cloud_provider') return 'selfhosted';
            if (command === 'get_cloud_config') return {
                url: 'https://sync.example.com',
                token: 'cloud-token',
                allowInsecureHttp: false,
            };
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localCloudData);
            if (command === 'save_data') return undefined;
            if (command === 'cloud_get_json') return structuredClone(remoteCloudData);
            if (command === 'cloud_put_json') return true;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        syncServiceModule.__syncServiceTestUtils.setDependenciesForTests({
            getTauriFetch: async () => httpFetchMock as unknown as typeof fetch,
        });
        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            readRemote: () => Promise<AppData | null>;
            writeLocal: (data: AppData) => Promise<void>;
            writeRemote: (data: AppData) => Promise<void>;
        }) => {
            await io.readLocal();
            await expect(io.readRemote()).resolves.toEqual(remoteCloudData);
            await io.writeRemote(mergedCloudData);
            await io.writeLocal(mergedCloudData);
            return { status: 'success', stats: emptyStats, data: mergedCloudData };
        });

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toEqual({ success: true, stats: emptyStats });
        expect(invokeMock).toHaveBeenCalledWith('cloud_get_json', undefined);
        expect(invokeMock).toHaveBeenCalledWith('cloud_put_json', {
            data: expect.objectContaining({
                tasks: expect.arrayContaining([
                    expect.objectContaining({
                        id: 'remote-task',
                        title: 'Merged remote',
                    }),
                ]),
            }),
        });
        expect(invokeMock).toHaveBeenCalledWith('save_data', {
            baselineEntities: {
                settings: {},
                observedEntityIds: entityIds(),
            },
            data: expect.objectContaining({
                tasks: expect.arrayContaining([
                    expect.objectContaining({
                        id: 'remote-task',
                        title: 'Merged remote',
                    }),
                ]),
                settings: expect.objectContaining(mergedCloudData.settings),
            }),
        });
        const syncSaves = invokeMock.mock.calls.filter(([command]) => command === 'save_data');
        expect(syncSaves.length).toBeGreaterThan(0);
        for (const [, args] of syncSaves) {
            expect(args.baselineEntities).not.toHaveProperty('mergeOutdatedTaskEdits');
        }
        expect(httpFetchMock).not.toHaveBeenCalledWith(
            'https://sync.example.com/v1/data',
            expect.objectContaining({ method: 'GET' })
        );
        expect(httpFetchMock).not.toHaveBeenCalledWith(
            'https://sync.example.com/v1/data',
            expect.objectContaining({ method: 'PUT' })
        );
    });

    it('does not persist candidate remote data when a desktop activation probe write fails', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        storeStateRef.current = {
            ...storeStateRef.current,
            _allTasks: [],
        };
        const pendingRemote: AppData = {
            tasks: [{
                id: 'remote-only',
                title: 'Remote only',
                status: 'inbox',
                tags: [],
                contexts: [],
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
            }],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {},
        };
        const httpFetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
            if (init?.method === 'PUT') throw new Error('candidate remote write failed');
            return buildResponse(200, JSON.stringify(pendingRemote), { etag: '"pending-read"' });
        });
        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return {
                tasks: [],
                projects: [],
                sections: [],
                areas: [],
                people: [],
                settings: {},
            } satisfies AppData;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        syncServiceModule.__syncServiceTestUtils.setDependenciesForTests({
            getTauriFetch: async () => httpFetchMock as unknown as typeof fetch,
        });
        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            readRemote: () => Promise<AppData | null>;
            writeLocal: (data: AppData) => Promise<AppData | void>;
            writeRemote: (data: AppData) => Promise<void>;
        }) => {
            const local = await io.readLocal();
            const remote = await io.readRemote();
            const candidate = {
                ...local,
                tasks: [...local.tasks, ...(remote?.tasks ?? [])],
            };
            await io.writeLocal(candidate);
            await io.writeRemote(candidate);
            return { status: 'success', stats: emptyStats, data: candidate };
        });

        const result = await syncServiceModule.SyncService.performSync({
            activationProbe: true,
            manual: true,
            configOverride: {
                backend: 'cloud',
                cloud: {
                    url: 'https://pending.example.com/v1/data',
                    token: 'pending-token',
                    allowInsecureHttp: false,
                },
            },
        });

        expect(result).toMatchObject({ success: false, error: expect.stringContaining('candidate remote write failed') });
        expect(invokeMock.mock.calls.some(([command]) => command === 'save_data')).toBe(false);
        expect(applySyncedDataToStoreMock).not.toHaveBeenCalled();
        expect(storeStateRef.current._allTasks.some((task) => task.id === 'remote-only')).toBe(false);
    });

    it('only emits sync payload trace logs when diagnostics logging is enabled', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const syncedData: AppData = {
            tasks: [{
                id: 'task-1',
                title: 'Task',
                status: 'inbox',
                tags: [],
                contexts: [],
                attachments: [{
                    id: 'att-1',
                    kind: 'file',
                    title: 'doc.txt',
                    uri: '/data/mindwtr/attachments/doc.txt',
                    cloudKey: 'attachments/att-1.txt',
                    localStatus: 'available',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                }],
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
            }],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {},
        };
        const hasPayloadTraceLog = () => logInfoMock.mock.calls.some(([message]) =>
            typeof message === 'string' && message.startsWith('Sync trace')
        );
        const configureFileSync = () => {
            invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
                if (command === 'get_sync_backend') return 'file';
                if (command === 'get_sync_path') return '/sync/data.json';
                if (command === 'create_data_snapshot') return undefined;
                if (command === 'get_data') return structuredClone(syncedData);
                if (command === 'read_sync_file') return structuredClone(syncedData);
                if (command === 'save_data') return undefined;
                if (command === 'write_sync_file') return undefined;
                throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
            });
            performSyncCycleMock.mockImplementation(async (io: {
                readLocal: () => Promise<AppData>;
                readRemote: () => Promise<AppData | null>;
                writeLocal: (data: AppData) => Promise<void>;
                writeRemote: (data: AppData) => Promise<void>;
            }) => {
                const local = await io.readLocal();
                await io.readRemote();
                await io.writeLocal(local);
                await io.writeRemote(local);
                return { status: 'success', stats: emptyStats, data: local };
            });
        };

        configureFileSync();
        await syncServiceModule.SyncService.performSync();

        expect(hasPayloadTraceLog()).toBe(false);

        await syncServiceModule.SyncService.resetForTests();
        vi.clearAllMocks();
        configureFileSync();
        storeStateRef.current = {
            ...storeStateRef.current,
            settings: {
                diagnostics: { loggingEnabled: true },
            },
        };

        await syncServiceModule.SyncService.performSync();

        expect(hasPayloadTraceLog()).toBe(true);
    });

    it('preserves local edits that land before a deferred file attachment upload', async () => {
        const syncServiceModule = await syncServiceModulePromise;

        fsMocks.stat.mockResolvedValue({ mtime: new Date('2026-01-01T00:00:00.000Z'), size: 3 });
        performSyncCycleMock.mockResolvedValue({
            status: 'success',
            stats: emptyStats,
            data: structuredClone(localData),
        });
        fsMocks.readFile.mockImplementation(async (path: string) => {
            if (path === 'mindwtr/attachments/doc.txt') {
                storeStateRef.current = {
                    ...storeStateRef.current,
                    _allTasks: storeStateRef.current._allTasks.map((task) =>
                        task.id === 'task-1'
                            ? { ...task, title: 'Edited during attachment sync', updatedAt: '2026-01-02T00:00:00.000Z' }
                            : task
                    ),
                    lastDataChangeAt: 2,
                };
            }
            return new Uint8Array([1, 2, 3]);
        });

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toEqual({ success: true, skipped: 'requeued' });
        expect(performSyncCycleMock).toHaveBeenCalledOnce();
        expect(fsMocks.readFile).toHaveBeenCalledWith('mindwtr/attachments/doc.txt', { baseDir: 'data' });
        expect(fsMocks.open).toHaveBeenCalledWith(
            expect.stringMatching(/^\/sync\/attachments\/\.mindwtr-attachment-generation-.*\.tmp$/),
            { write: true, createNew: true },
        );
        expect(syncFsMocks.reserveAttachmentGeneration).toHaveBeenCalledWith(
            'runtime-file-sync-lease',
            `/sync/attachments/att-1.${LOCAL_ATTACHMENT_HASH}.txt`,
            3,
            LOCAL_ATTACHMENT_HASH,
        );
        expect(syncFsMocks.publishAttachmentGeneration).toHaveBeenCalledWith(
            'runtime-file-sync-lease',
            'runtime-publication-1',
        );
        expect(invokeMock).toHaveBeenCalledWith('save_data', {
            baselineEntities: {
                settings: {},
                tasks: [expect.objectContaining({
                    id: 'task-1',
                    title: 'Task',
                    attachments: [expect.objectContaining({ id: 'att-1' })],
                })],
                observedEntityIds: entityIds(['task-1']),
            },
            data: expect.objectContaining({
                tasks: [expect.objectContaining({
                    id: 'task-1',
                    title: 'Edited during attachment sync',
                    attachments: [expect.objectContaining({
                        id: 'att-1',
                        cloudKey: undefined,
                        localStatus: 'available',
                    })],
                })],
            }),
        });
        expect(storeStateRef.current._allTasks[0]).toMatchObject({
            id: 'task-1',
            title: 'Edited during attachment sync',
            attachments: [expect.objectContaining({
                id: 'att-1',
                cloudKey: undefined,
            })],
        });
    });

    it('splits file backend cloud keys into native path segments for Windows sync folders', async () => {
        const syncServiceModule = await syncServiceModulePromise;

        fsMocks.stat.mockResolvedValue({ mtime: new Date('2026-01-01T00:00:00.000Z'), size: 3 });
        performSyncCycleMock.mockResolvedValue({
            status: 'success',
            stats: emptyStats,
            data: structuredClone(localData),
        });

        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return 'C:\\Users\\Pjuter\\Documents\\Mindwtr_sync\\data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localData);
            if (command === 'save_data') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        pathMocks.join.mockImplementation(async (...parts: string[]) => {
            if (parts.slice(1).some((part) => part.includes('/'))) {
                throw new Error(`Invalid Windows path segment: ${parts.join(' | ')}`);
            }
            const joined = parts.join('\\');
            return joined.startsWith('\\\\?\\') ? joined : `\\\\?\\${joined}`;
        });

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toMatchObject({ success: true });
        expect(result).not.toHaveProperty('skipped');
        expect(performSyncCycleMock).toHaveBeenCalledOnce();
        expect(fsMocks.open).toHaveBeenCalledWith(
            expect.stringMatching(
                /^\\\\\?\\C:\\Users\\Pjuter\\Documents\\Mindwtr_sync\\attachments\\\.mindwtr-attachment-generation-.*\.tmp$/,
            ),
            { write: true, createNew: true },
        );
        expect(syncFsMocks.reserveAttachmentGeneration).toHaveBeenCalledWith(
            'runtime-file-sync-lease',
            `\\\\?\\C:\\Users\\Pjuter\\Documents\\Mindwtr_sync\\attachments\\att-1.${LOCAL_ATTACHMENT_HASH}.txt`,
            3,
            LOCAL_ATTACHMENT_HASH,
        );
        expect(syncFsMocks.publishAttachmentGeneration).toHaveBeenCalledWith(
            'runtime-file-sync-lease',
            'runtime-publication-1',
        );
    });

    it('cleans up the offline listener even when sync error logging fails', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const addEventListenerSpy = vi.spyOn(window, 'addEventListener');
        const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'cloud';
            if (command === 'get_sync_cloud_provider') return 'selfhosted';
            if (command === 'get_cloud_config') return { url: '', token: '' };
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localData);
            if (command === 'save_data') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        performSyncCycleMock.mockRejectedValue(new Error('remote read failed'));
        logSyncErrorMock.mockRejectedValue(new Error('disk full'));

        try {
            const result = await syncServiceModule.SyncService.performSync();

            expect(result).toEqual({
                success: false,
                error: 'Error: remote read failed',
            });
            const addedOfflineListeners = addEventListenerSpy.mock.calls.filter(([eventName]) => eventName === 'offline');
            const removedOfflineListeners = removeEventListenerSpy.mock.calls.filter(([eventName]) => eventName === 'offline');
            expect(addedOfflineListeners.length).toBeGreaterThan(0);
            const addedOfflineHandler = addedOfflineListeners[addedOfflineListeners.length - 1]?.[1];
            expect(removedOfflineListeners.some(([, handler]) => handler === addedOfflineHandler)).toBe(true);
            expect(syncServiceModule.SyncService.getSyncStatus()).toMatchObject({
                inFlight: false,
                lastResult: 'error',
            });
            expect(logWarnMock).toHaveBeenCalledWith(
                'Failed to write sync error log',
                expect.objectContaining({
                    scope: 'sync',
                }),
            );
        } finally {
            addEventListenerSpy.mockRestore();
            removeEventListenerSpy.mockRestore();
        }
    });

    it('skips file-sync writes when remote data only differs by device-local sync history', async () => {
        const syncServiceModule = await syncServiceModulePromise;
        const localSyncedData: AppData = {
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {
                syncPreferences: { appearance: true },
                syncPreferencesUpdatedAt: {
                    appearance: '2026-04-16T00:00:00.000Z',
                    preferences: '2026-04-16T00:00:00.000Z',
                },
                theme: 'dark',
                lastSyncHistory: [
                    {
                        at: '2026-04-16T00:00:00.000Z',
                        status: 'success',
                        conflicts: 0,
                        conflictIds: [],
                        maxClockSkewMs: 0,
                        timestampAdjustments: 0,
                    },
                ],
            },
        };
        const remoteSyncedData: AppData = {
            ...localSyncedData,
            settings: {
                syncPreferences: { appearance: true },
                syncPreferencesUpdatedAt: {
                    appearance: '2026-04-16T00:00:00.000Z',
                    preferences: '2026-04-16T00:00:00.000Z',
                },
                theme: 'dark',
            },
        };

        storeStateRef.current = {
            ...storeStateRef.current,
            _allTasks: [],
            _allProjects: [],
            _allSections: [],
            _allAreas: [],
            settings: structuredClone(localSyncedData.settings),
        };

        invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
            if (command === 'get_sync_backend') return 'file';
            if (command === 'get_sync_path') return '/sync/data.json';
            if (command === 'create_data_snapshot') return undefined;
            if (command === 'get_data') return structuredClone(localSyncedData);
            if (command === 'read_sync_file_versioned') {
                return {
                    data: structuredClone(remoteSyncedData),
                    fingerprint: 'file:v1:sha256=remote-synced-data',
                    source: 'primary',
                    needsRepair: false,
                };
            }
            if (command === 'save_data') return undefined;
            if (command === 'write_sync_file') return undefined;
            throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
        });
        performSyncCycleMock.mockImplementation(async (io: {
            readLocal: () => Promise<AppData>;
            readRemote: () => Promise<AppData | null>;
            writeLocal: (data: AppData) => Promise<void>;
            writeRemote: (data: AppData) => Promise<void>;
        }) => {
            const local = await io.readLocal();
            const remote = await io.readRemote();
            expect(remote).toEqual(remoteSyncedData);
            await io.writeRemote(local);
            await io.writeLocal(local);
            return { status: 'success', stats: emptyStats, data: local };
        });

        const result = await syncServiceModule.SyncService.performSync();

        expect(result).toEqual({ success: true, stats: emptyStats });
        expect(invokeMock.mock.calls.some(([command]) => command === 'write_sync_file')).toBe(false);
    });
});
