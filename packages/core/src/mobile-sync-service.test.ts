import { describe, expect, it, vi } from 'vitest';

import { createMobileSyncService, type MobileSyncServiceHost } from './mobile-sync-service';
import { syncResultCycleStartChangeAt } from './mobile-sync-triggers';
import { classifySyncFailure } from './mobile-sync-utils';
import { NativeAttachmentCleanupUnconfirmedError } from './native-attachment-cleanup';
import { LocalSyncAbort } from './sync-client-helpers';
import { SyncRemoteWriteConflict } from './sync-run-ports';
import { performSyncCycle } from './sync';
import { createSyncEncryptionStateStore } from './sync-encryption-local-state';
import { SYNC_BACKEND_KEY, CLOUD_PROVIDER_KEY, CLOUD_URL_KEY, CLOUD_TOKEN_KEY } from './sync-storage-keys';
import type { AppData, Attachment } from './types';
import { createAttachmentUploadFailureLedger, recordNeverUploadedAttachmentRefusal } from './attachment-upload-refusal';
import { consoleLogger, setLogger } from './logger';
import { findPendingAttachmentUploads } from './sync-helpers';

const emptyData = (): AppData => ({
  tasks: [],
  projects: [],
  sections: [],
  areas: [],
  people: [],
  settings: {},
} as AppData);

const emptyStats = {
  tasks: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
  projects: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
  sections: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
  areas: { mergedTotal: 0, conflicts: 0, conflictIds: [], maxClockSkewMs: 0, timestampAdjustments: 0 },
};

type FakeOptions = {
  values?: Record<string, string>;
  secrets?: Record<string, string>;
  offline?: boolean;
};

const createFakeHost = (options: FakeOptions = {}) => {
  const values = new Map(Object.entries(options.values ?? {}));
  const secrets = new Map(Object.entries(options.secrets ?? {}));
  const storage = {
    getItem: vi.fn(async (key: string) => values.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { values.delete(key); }),
  };
  const logs: Array<{ level: string; message: string; extra?: Record<string, string>; force?: boolean }> = [];
  const syncErrors: string[] = [];
  const store = {
    lastDataChangeAt: 1,
    settings: {} as AppData['settings'],

    _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
    _tasksById: new Map(), _projectsById: new Map(), _sectionsById: new Map(), _areasById: new Map(), _peopleById: new Map(),
    setError: vi.fn(),
    fetchData: vi.fn(async () => undefined),
  };
  const remote = { data: null as AppData | null, etag: 0 };
  const saved: AppData[] = [];
  const encryption = createSyncEncryptionStateStore({
    storage,
    secureConfig: {
      getSecureConfigValue: async (key) => secrets.get(key) ?? null,
      setSecureConfigValue: async (key, value) => { secrets.set(key, value); },
      deleteSecureConfigValue: async (key) => { secrets.delete(key); },
    },
    readActiveScope: async () => null,
    log: { info: () => undefined, warn: () => undefined },
  });
  const lease = { token: 'lease' };
  const host: MobileSyncServiceHost<typeof lease> = {
    storage,
    getSecureConfigValue: async (key) => secrets.get(key) ?? null,
    network: {
      getState: async () => (options.offline
        ? { isConnected: false, isInternetReachable: false, isAirplaneModeEnabled: false }
        : { isConnected: true, isInternetReachable: true, isAirplaneModeEnabled: false }),
      subscribe: () => ({ remove: () => undefined }),
    },
    localData: {
      getData: async () => emptyData(),
      saveData: async (data) => { saved.push(data); },
      readTokenOf: () => ({ epoch: 0, generation: 0 }),
    },
    log: {
      info: (message, context) => { logs.push({ level: 'info', message, extra: context?.extra, force: context?.force }); },
      warn: (message, context) => { logs.push({ level: 'warn', message, extra: context?.extra }); },
      syncError: async (error, context) => {
        syncErrors.push(`${error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)} ${context.url ?? ''}`);
        return null;
      },
      sanitize: (message) => message,
    },
    externalCalendars: { load: async () => [], save: async () => undefined },
    fetch: vi.fn(async () => { throw new Error('no network in tests'); }) as unknown as typeof fetch,
    crypto: {} as MobileSyncServiceHost<unknown>['crypto'],
    encryption,
    fileSync: {
      readVersioned: async () => ({ data: emptyData(), fingerprint: 'file:v1:absent', needsRepair: true }),
      write: async () => undefined,
      resolveUri: async (uri) => uri,
      acquireLease: async () => lease,
      revalidateLease: async () => undefined,
      releaseLease: async () => undefined,
    },
    attachments: {
      syncCloud: async () => false,
      syncFile: async () => false,
      cleanupTempFiles: async () => undefined,
      hasCompletedPresenceReconciliation: async () => false,
      hasPendingWork: async () => false,
      runCleanup: async ({ appData }) => ({ appData, shouldInvalidateFastSyncState: false }),
    },
    core: {
      useTaskStore: {
        getState: () => store as never,
        setState: vi.fn(),
      },
      flushPendingSave: async () => undefined,
      getInMemoryAppDataSnapshot: () => emptyData(),
      performSyncCycle: vi.fn(async (io) => {
        const local = await io.readLocal();
        const remoteData = await io.readRemote();
        const merged = remoteData ?? local;
        const data = { ...merged, settings: { ...merged.settings, lastSyncStatus: 'success' as const, lastSyncAt: '2026-09-28T12:00:00.000Z' } };
        await io.writeLocal(data);
        await io.writeRemote(data);
        return { status: 'success', stats: emptyStats, data } as never;
      }),
      withRetry: async (operation) => operation(),
      cloudGetJson: vi.fn(async () => remote.data) as never,
      cloudPutJson: vi.fn(async (_url: string, data: AppData) => {
        remote.data = data;
        remote.etag += 1;
        return { etag: `"${remote.etag}"` };
      }) as never,
      cloudHeadJson: vi.fn(async () => ({ exists: remote.data !== null, fingerprint: `cloud:v1:etag="${remote.etag}"`, etag: `"${remote.etag}"` })) as never,
    },
  };
  return { host, values, logs, syncErrors, store, remote, saved, encryption };
};

const CLOUD_VALUES = {
  [SYNC_BACKEND_KEY]: 'cloud',
  [CLOUD_PROVIDER_KEY]: 'selfhosted',
  [CLOUD_URL_KEY]: 'https://cloud.example.com/v1/data',
};

describe('mobile sync service behind fake ports', () => {

  it('a sync settings change lets an attachment the server refused 3 times upload again', () => {
    const stamp = '2026-12-10T00:00:00.000Z';
    const refused: Attachment = {
      id: 'attachment-refused', kind: 'file', title: 'photo.jpg', uri: '/local/photo.jpg',
      localStatus: 'available', createdAt: stamp, updatedAt: stamp,
    };
    const data = {
      tasks: [{ id: 't-refused', title: 'Task', status: 'inbox', createdAt: stamp, updatedAt: stamp, attachments: [refused] }],
      projects: [], sections: [], areas: [], settings: {},
    } as unknown as AppData;
    const replaced: Attachment = { ...refused, id: 'attachment-replaced', cloudKey: 'attachments/a.jpg', pendingContentUpload: true };
    const ledger = createAttachmentUploadFailureLedger();
    const service = createMobileSyncService(createFakeHost().host);
    const logged: string[] = [];
    setLogger((payload) => { logged.push(JSON.stringify(payload)); });
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        recordNeverUploadedAttachmentRefusal(refused);
        ledger.recordFailure(replaced, 'server_rejected');
      }
      expect(findPendingAttachmentUploads(data)).toEqual([]);
      expect(ledger.mayUpload(replaced)).toBe(false);

      service.clearMobileSyncConfigCache();

      expect(findPendingAttachmentUploads(data).map((upload) => upload.attachmentId)).toEqual(['attachment-refused']);
      expect(ledger.mayUpload(replaced)).toBe(true);
      expect(logged.filter((line) => line.includes('v1.4.0/attachment-give-ups-cleared'))).toHaveLength(1);
      expect(logged.join('\n')).not.toContain('photo');
    } finally {
      setLogger(consoleLogger);
    }
  });

  it('reports each backend configuration from the stored keys', async () => {
    const off = createMobileSyncService(createFakeHost().host);
    await expect(off.getMobileSyncConfigurationStatus()).resolves.toEqual({ backend: 'off', configured: false });

    const cloud = createMobileSyncService(createFakeHost({ values: CLOUD_VALUES, secrets: { [CLOUD_TOKEN_KEY]: 'secret' } }).host);
    await expect(cloud.getMobileSyncConfigurationStatus()).resolves.toMatchObject({ backend: 'cloud', configured: true });

    await expect(off.getMobileSelectedSyncBackend()).resolves.toBe('off');

    const odd = createMobileSyncService(createFakeHost({ values: { [SYNC_BACKEND_KEY]: 'unexpected-backend' } }).host);
    await expect(odd.getMobileSelectedSyncBackend()).rejects.toThrow('Unknown sync backend selection');
  });

  it('reads the token through the keystore, not the plain key-value store', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES, secrets: { [CLOUD_TOKEN_KEY]: 'secret' } });
    const service = createMobileSyncService(fake.host);

    await service.performMobileSync(undefined, { manual: true });

    expect(fake.host.storage.getItem).not.toHaveBeenCalledWith(CLOUD_TOKEN_KEY);
    const probeOptions = vi.mocked(fake.host.core!.cloudGetJson!).mock.calls[0]?.[1];
    expect(probeOptions).toMatchObject({ token: 'secret' });
  });

  it('keeps the stored password out of every log line, the result and the saved status when a server echoes it', async () => {
    const password = 'p@ss';
    const fake = createFakeHost({ values: CLOUD_VALUES, secrets: { [CLOUD_TOKEN_KEY]: password } });
    vi.mocked(fake.host.core!.cloudGetJson!).mockRejectedValue(
      Object.assign(new Error(`403: Authentication rejected: ${password}`), { status: 403 }),
    );
    const service = createMobileSyncService(fake.host);

    const result = await service.performMobileSync(undefined, { manual: true });

    expect(result).toMatchObject({ success: false });
    const text = JSON.stringify({ result, logs: fake.logs, syncErrors: fake.syncErrors, status: fake.values.get('@mindwtr_local_sync_status_v1') });
    expect(fake.values.get('@mindwtr_local_sync_status_v1')).toContain('"lastSyncStatus":"error"');
    expect(text).toContain('Authentication rejected');
    expect(text).not.toContain(password);
  });

  it('stores no echoed password when the remote write fails after the local save (the library\'s lastSyncError too)', async () => {
    const password = 'p@ss';
    const fake = createFakeHost({ values: CLOUD_VALUES, secrets: { [CLOUD_TOKEN_KEY]: password } });
    fake.host.core!.performSyncCycle = performSyncCycle;
    vi.mocked(fake.host.core!.cloudPutJson!).mockRejectedValue(new Error(`403: Authentication rejected: ${password}`));
    const service = createMobileSyncService(fake.host);

    const result = await service.performMobileSync(undefined, { manual: true });

    const stored = fake.saved.map((data) => data.settings);
    expect(stored.some((settings) => settings.lastSyncError?.includes('Authentication rejected'))).toBe(true);
    const storeUpdates = vi.mocked(fake.host.core!.useTaskStore!.setState).mock.calls.map(([update]) => (typeof update === 'function' ? update({ settings: {}, _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
      _tasksById: new Map(), _projectsById: new Map(), _sectionsById: new Map(), _areasById: new Map(), _peopleById: new Map() } as never) : update));
    const text = JSON.stringify({ result, stored, storeUpdates, logs: fake.logs, syncErrors: fake.syncErrors, status: fake.values.get('@mindwtr_local_sync_status_v1') });
    expect(text).not.toContain(password);
  });

  it('classifies a failure on its raw text: a password "403" leaves a 403 an auth failure', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES, secrets: { [CLOUD_TOKEN_KEY]: '403' } });
    vi.mocked(fake.host.core!.cloudGetJson!).mockRejectedValue(new Error('Cloud GET failed (403)'));
    const service = createMobileSyncService(fake.host);

    const result = await service.performMobileSync(undefined, { manual: true });

    expect(result).toMatchObject({ success: false });
    const error = (result as { error?: string }).error ?? '';
    expect(error).not.toMatch(/\b403\b/);
    expect(classifySyncFailure(error)).toBe('auth');
    const status = JSON.parse(fake.values.get('@mindwtr_local_sync_status_v1') ?? '{}') as { lastSyncError?: string };
    expect(classifySyncFailure(status.lastSyncError)).toBe('auth');
  });

  it.each([
    ['The Internet connection appears to be offline.', 'network'],
    ['Network request failed', 'request'],
  ])('reports a request that fails with "%s" as a %s offline skip', async (message, cause) => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    vi.mocked(fake.host.core!.performSyncCycle!).mockRejectedValue(new TypeError(message));
    const service = createMobileSyncService(fake.host);

    await expect(service.performMobileSync(undefined, { manual: true }))
      .resolves.toMatchObject({ success: true, skipped: 'offline', offlineCause: cause });
  });

  it('skips a remote backend while the device is offline, without starting a cycle', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES, offline: true });
    const service = createMobileSyncService(fake.host);

    await expect(service.performMobileSync()).resolves.toEqual({ success: true, skipped: 'offline', offlineCause: 'network' });
    expect(fake.host.core!.performSyncCycle).not.toHaveBeenCalled();
  });

  it('never saves a candidate configuration during its activation probe', async () => {
    const fake = createFakeHost({ values: { [SYNC_BACKEND_KEY]: 'off' } });
    const service = createMobileSyncService(fake.host);

    const result = await service.performMobileSync(undefined, {
      activationProbe: true,
      configOverride: {
        backend: 'cloud', cloudProvider: 'selfhosted',
        cloud: { url: 'https://candidate.example.com/dav', token: 'pw' },
      },
    });

    expect(result).toMatchObject({ success: true });
    expect(vi.mocked(fake.host.core!.cloudPutJson!).mock.calls[0]?.[0]).toBe('https://candidate.example.com/dav/v1/data');

    const writtenKeys = fake.host.storage.setItem.mock.calls.map(([key]) => key);
    expect(writtenKeys).not.toContain(SYNC_BACKEND_KEY);
    expect(writtenKeys).not.toContain(CLOUD_URL_KEY);
    expect(fake.values.get(SYNC_BACKEND_KEY)).toBe('off');
  });

  it('returns requeued for a settings proof that arrives while a cycle runs', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    const original = performSyncCycle.getMockImplementation()!;
    performSyncCycle.mockImplementation(async (io) => {
      await gate;
      return original(io);
    });
    const service = createMobileSyncService(fake.host);

    const active = service.performMobileSync();
    await vi.waitFor(() => expect(performSyncCycle).toHaveBeenCalled());
    const proof = await service.performMobileSync(undefined, {
      configOverride: { backend: 'cloud', cloudProvider: 'selfhosted', cloud: { url: 'https://other.example.com', token: '' } },
    });

    try {
      expect(proof).toEqual({ success: true, skipped: 'requeued' });
      expect(fake.logs).toContainEqual(expect.objectContaining({ force: true,
        extra: expect.objectContaining({ releaseCheck: 'v1.3.5/mobile-sync-follow-up',
          reason: 'busy-request', backend: 'cloud', step: 'read-check', requestClass: 'auto', outcome: 'requested' }),
      }));
    } finally {
      release();
      await active;
      await service.waitForMobileSyncIdle();
    }
  });

  it('answers a request made during a failing cycle with the follow-up cycle that carries it', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    const original = performSyncCycle.getMockImplementation()!;
    performSyncCycle.mockImplementationOnce(async () => {
      await gate;
      throw new Error('Cloud PUT failed (500): write failed');
    });
    performSyncCycle.mockImplementation(original);
    const service = createMobileSyncService(fake.host);

    const active = service.performMobileSync();
    await vi.waitFor(() => expect(performSyncCycle).toHaveBeenCalled());
    const changeAtActiveStart = fake.store.lastDataChangeAt;
    fake.store.lastDataChangeAt += 1;
    const coalesced = service.performMobileSync();
    release();

    await expect(active).resolves.toMatchObject({ success: false, error: expect.stringContaining('500') });
    await expect(coalesced).resolves.toMatchObject({ success: true });
    expect(syncResultCycleStartChangeAt.get(await active)).toBe(changeAtActiveStart);
    expect(syncResultCycleStartChangeAt.get(await coalesced)).toBe(changeAtActiveStart + 1);
    expect(performSyncCycle).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(fake.logs).toContainEqual(expect.objectContaining({ force: true,
      extra: { releaseCheck: 'v1.3.9/sync-queued-result', requestClass: 'auto', outcome: 'success' },
    })));
    await service.waitForMobileSyncIdle();
  });

  it.each([
    ['manual', { manual: true }, 'manual'],
    ['background', { background: true }, 'background'],
    ['automatic', {}, 'auto'],
  ] as const)('answers a %s request that joins a 30 s cycle on the follow-up delay its caller needs', async (_label, options, requestClass) => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    vi.useFakeTimers();
    try {
      const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
      const original = performSyncCycle.getMockImplementation()!;
      performSyncCycle.mockImplementationOnce(async (io) => {
        await new Promise((resolve) => setTimeout(resolve, 30_000));
        return original(io);
      });
      const service = createMobileSyncService(fake.host);

      const active = service.performMobileSync();
      for (let step = 0; step < 50 && performSyncCycle.mock.calls.length === 0; step += 1) {
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(performSyncCycle).toHaveBeenCalledTimes(1);
      const joinedAt = Date.now();
      let answeredAfterMs: number | null = null;
      const joined = service.performMobileSync(undefined, options).then((answer) => {
        answeredAfterMs = Date.now() - joinedAt;
        return answer;
      });

      await vi.advanceTimersByTimeAsync(32_000);
      await expect(active).resolves.toMatchObject({ success: true });
      if (requestClass === 'auto') {
        expect(answeredAfterMs).toBeNull();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(answeredAfterMs).toBeGreaterThanOrEqual(59_000);
      } else {
        expect(answeredAfterMs).toBeGreaterThanOrEqual(30_000);
        expect(answeredAfterMs).toBeLessThanOrEqual(32_000);
      }
      await expect(joined).resolves.toMatchObject({ success: true });
      expect(fake.logs).toContainEqual(expect.objectContaining({ force: true,
        extra: { releaseCheck: 'v1.3.9/sync-queued-result', requestClass, outcome: 'success' },
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a slicing host saves on the token of its own read, carried across the local status merge (D9b W3)', async () => {
    const fake = createFakeHost({ values: { ...CLOUD_VALUES, '@mindwtr_local_sync_status_v1': JSON.stringify({ lastSyncStatus: 'success' }) } });
    fake.host.sliceYield = async () => undefined;
    const read = emptyData();
    const token = { epoch: 7, generation: 3 };
    const getData = vi.fn(async () => read);
    const saveData = vi.fn(async () => undefined);
    fake.host.localData = { getData, saveData, readTokenOf: (data) => (data === read ? token : undefined) };
    const service = createMobileSyncService(fake.host);

    await service.performMobileSync();

    expect(getData).toHaveBeenCalledWith({ onStale: expect.any(Function) });
    expect(saveData.mock.calls[0]?.[1]).toMatchObject({ token, onStale: expect.any(Function) });
  });

  it('a slicing host takes the store snapshot in one read and copies it in slices, never through the deep clone (D9b §2)', async () => {
    const deepClones = async (sliceYield?: () => Promise<void>) => {
      const fake = createFakeHost({ values: CLOUD_VALUES });
      fake.host.sliceYield = sliceYield;
      const read = emptyData();
      fake.host.localData = { getData: async () => read, saveData: async () => undefined, readTokenOf: () => ({ epoch: 0, generation: 0 }) };
      const deep = vi.fn(() => emptyData());
      fake.host.core!.getInMemoryAppDataSnapshot = deep;
      await createMobileSyncService(fake.host).performMobileSync();
      expect(vi.mocked(fake.host.core!.performSyncCycle!)).toHaveBeenCalled();
      return deep.mock.calls.length;
    };

    expect(await deepClones(async () => undefined)).toBe(0);

    expect(await deepClones()).toBeGreaterThan(0);
  });

  it('waits for a quiet period after the last edit before a follow-up on a slicing host (D9b W5)', async () => {
    const delays = async (sliceYield?: () => Promise<void>) => {
      const fake = createFakeHost({ values: CLOUD_VALUES });
      fake.host.sliceYield = sliceYield;
      fake.store.lastDataChangeAt = Date.now() - 500;
      const service = createMobileSyncService(fake.host);
      const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
      performSyncCycle.mockImplementationOnce(async () => {
        service.abortMobileSync();
        throw new Error('aborted');
      });
      await service.performMobileSync();
      await service.waitForMobileSyncIdle();
      return fake.logs.filter((line) => line.message === 'Sync follow-up scheduled').map((line) => Number(line.extra?.delayMs));
    };

    const [sliced] = await delays(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(sliced).toBeGreaterThanOrEqual(1_400);

    expect(await delays()).toEqual([1_000]);
  });

  it('caps the quiet period at 2 s when the clock moved back behind the last edit (D9b W5)', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    fake.host.sliceYield = async () => undefined;
    const service = createMobileSyncService(fake.host);
    vi.mocked(fake.host.core!.performSyncCycle!).mockImplementationOnce(async () => {

      fake.store.lastDataChangeAt = Date.now() + 3_600_000;
      service.abortMobileSync();
      throw new Error('aborted');
    });
    await service.performMobileSync();
    await service.waitForMobileSyncIdle();
    const delays = fake.logs.filter((line) => line.message === 'Sync follow-up scheduled').map((line) => Number(line.extra?.delayMs));
    expect(delays).toEqual([2_000]);
  }, 10_000);

  it('refuses a slicing host without read tokens (D9b W3)', () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    fake.host.sliceYield = async () => undefined;
    fake.host.localData = { getData: async () => emptyData(), saveData: async () => undefined };
    expect(() => createMobileSyncService(fake.host)).toThrow('readTokenOf');
  });

  it('rechecks the quiet period when the follow-up timer fires: an edit during the wait pushes it back (D9b W5)', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    fake.host.sliceYield = () => new Promise((resolve) => setTimeout(resolve, 0));
    fake.store.lastDataChangeAt = Date.now() - 500;
    const service = createMobileSyncService(fake.host);
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    const starts: number[] = [];
    const original = performSyncCycle.getMockImplementation()!;
    performSyncCycle.mockImplementation(async (io) => { starts.push(Date.now()); return original(io); });
    performSyncCycle.mockImplementationOnce(async () => {
      starts.push(Date.now());
      service.abortMobileSync();
      throw new Error('aborted');
    });
    await service.performMobileSync();

    await new Promise((resolve) => setTimeout(resolve, 1_400));
    const editAt = Date.now();
    fake.store.lastDataChangeAt = editAt;
    await vi.waitFor(() => expect(starts).toHaveLength(2), { timeout: 5_000, interval: 50 });
    expect(starts[1] - editAt).toBeGreaterThanOrEqual(1_950);
  }, 10_000);

  it('treats a lifecycle abort as a success and queues a follow-up', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const service = createMobileSyncService(fake.host);
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    performSyncCycle.mockImplementationOnce(async () => {
      expect(service.abortMobileSync()).toBe(true);
      throw new Error('aborted');
    });

    const result = await service.performMobileSync();

    expect(result).toEqual({ success: true });
    expect(fake.logs.some((line) => line.message === 'Sync aborted by app lifecycle transition')).toBe(true);
    expect(fake.logs).toContainEqual(expect.objectContaining({ force: true,
      extra: expect.objectContaining({ releaseCheck: 'v1.3.5/mobile-sync-follow-up',
        reason: 'lifecycle', backend: 'cloud', requestClass: 'auto', outcome: 'requested' }),
    }));
    await service.waitForMobileSyncIdle();
  });

  it('keeps lifecycle follow-up work when the forced diagnostic cannot be written', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const originalInfo = fake.host.log.info;
    fake.host.log.info = (message, context) => {
      if (message === 'Mobile sync follow-up decision') return Promise.reject(new Error('log unavailable'));
      return originalInfo(message, context);
    };
    const service = createMobileSyncService(fake.host);
    const cycle = vi.mocked(fake.host.core!.performSyncCycle!);
    cycle.mockImplementationOnce(async () => {
      service.abortMobileSync();
      throw new Error('aborted');
    });
    await expect(service.performMobileSync()).resolves.toEqual({ success: true });
    await service.waitForMobileSyncIdle();
  });

  it('ends a cycle the background run abandons at its deadline as a failure, with no follow-up', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const service = createMobileSyncService(fake.host);
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    performSyncCycle.mockImplementationOnce(async () => {
      expect(service.abortMobileSync('deadline')).toBe(true);
      throw new Error('aborted');
    });

    const result = await service.performMobileSync();

    expect(result.success).toBe(false);
    expect(fake.logs.some((line) => line.message === 'Sync aborted at the background run\'s deadline')).toBe(true);
    await service.waitForMobileSyncIdle();

    expect(performSyncCycle).toHaveBeenCalledTimes(1);
  });

  it('keeps a deadline stop through the app opening and closing during its cleanup: no follow-up, no second cycle (review S4a 1)', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const service = createMobileSyncService(fake.host);
    const performSyncCycle = vi.mocked(fake.host.core!.performSyncCycle!);
    let joined: Promise<unknown> | null = null;
    performSyncCycle.mockImplementationOnce(async () => {

      expect(service.abortMobileSync('deadline')).toBe(true);

      joined = service.performMobileSync();

      service.abortMobileSync();
      throw new Error('aborted');
    });

    const result = await service.performMobileSync();
    await joined;

    expect(result.success).toBe(false);
    expect(fake.logs.some((line) => line.message === 'Sync aborted at the background run\'s deadline')).toBe(true);
    expect(fake.logs.some((line) => line.message === 'Sync aborted by app lifecycle transition')).toBe(false);
    await service.waitForMobileSyncIdle();
    expect(performSyncCycle).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('quarantines queued syncs and idle waiters after cleanup refusal (unsubscribe throws: %s)', async (unsubscribeThrows) => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    fake.host.core!.performSyncCycle = vi.fn(performSyncCycle);
    fake.remote.data = {
      ...emptyData(),
      tasks: [{ id: 'remote-task', title: 'Remote', status: 'inbox', tags: [], contexts: [],
        createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }],
    };
    const fatal = new NativeAttachmentCleanupUnconfirmedError();
    const remove = vi.fn(() => { if (unsubscribeThrows) throw new Error('unsubscribe unavailable'); });
    fake.host.network.subscribe = vi.fn(() => ({ remove }));

    const ports = [
      fake.host.storage.getItem, fake.host.storage.setItem, fake.host.storage.removeItem,
      vi.spyOn(fake.host, 'getSecureConfigValue'),
      vi.spyOn(fake.host.network, 'getState'), fake.host.network.subscribe,
      vi.spyOn(fake.host.localData, 'getData'), vi.spyOn(fake.host.localData, 'saveData'),
      vi.spyOn(fake.host.log, 'info'), vi.spyOn(fake.host.log, 'warn'),
      vi.spyOn(fake.host.log, 'syncError'), vi.spyOn(fake.host.log, 'sanitize'),
      vi.spyOn(fake.host.externalCalendars, 'load'), vi.spyOn(fake.host.externalCalendars, 'save'),
      vi.spyOn(fake.host.encryption, 'loadSyncEncryptionLocalState'),
      vi.spyOn(fake.host.encryption, 'logSyncEncryptionEvent'),
      vi.spyOn(fake.host.core!.useTaskStore!, 'getState'), fake.host.core!.useTaskStore!.setState,
      fake.store.setError, fake.store.fetchData, vi.spyOn(fake.host.core!, 'flushPendingSave'),
      vi.spyOn(fake.host.core!, 'getInMemoryAppDataSnapshot'), fake.host.core!.performSyncCycle,
      fake.host.core!.cloudGetJson, fake.host.core!.cloudPutJson, fake.host.core!.cloudHeadJson,
      fake.host.fetch,
      vi.spyOn(fake.host.attachments, 'syncCloud'), vi.spyOn(fake.host.attachments, 'cleanupTempFiles'),
      vi.spyOn(fake.host.attachments, 'hasPendingWork'), vi.spyOn(fake.host.attachments, 'hasCompletedPresenceReconciliation'),
      vi.spyOn(fake.host.fileSync, 'releaseLease'),
    ];
    const calls = () => ports.map((port) => vi.mocked(port!).mock.calls.length);
    const durableAndLogs = () => JSON.stringify({
      values: [...fake.values], saved: fake.saved, remote: fake.remote, settings: fake.store.settings,
      logs: fake.logs, syncErrors: fake.syncErrors,
    });
    let entered!: () => void;
    const paused = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let boundaryCalls: number[] = [];
    let boundaryState = '';
    fake.host.attachments.runCleanup = vi.fn(async () => {
      entered();
      await gate;
      boundaryCalls = calls();
      boundaryState = durableAndLogs();
      throw fatal;
    });
    const service = createMobileSyncService(fake.host);
    const activity: string[] = [];
    service.subscribeMobileSyncActivityState((state) => activity.push(state));
    const active = service.performMobileSync(undefined, { manual: true });
    await paused;
    expect(fake.saved.some((data) => data.tasks.some((task) => task.id === 'remote-task'))).toBe(true);
    const queued = service.performMobileSync(undefined, { manual: true });
    const waiter = service.waitForMobileSyncIdle();

    await expect(service.performMobileSync(undefined, {
      configOverride: { backend: 'cloud', cloudProvider: 'selfhosted', cloud: { url: 'https://other.example.com', token: '' } },
    })).resolves.toEqual({ success: true, skipped: 'requeued' });
    const settled = Promise.allSettled([active, queued, waiter]);
    vi.useFakeTimers();
    try {
      release();
      const outcomes = await settled;
      for (const outcome of outcomes) {
        expect(outcome.status).toBe('rejected');
        if (outcome.status === 'rejected') expect(outcome.reason).toBe(fatal);
      }
      expect(remove).toHaveBeenCalledTimes(1);
      expect(activity).toEqual(['idle', 'syncing']);
      expect(service.abortMobileSync()).toBe(false);
      service.clearMobileSyncConfigCache();
      await expect(service.performMobileSync()).rejects.toBe(fatal);
      await expect(service.getMobileSyncConfigurationStatus()).rejects.toBe(fatal);
      await expect(service.waitForMobileSyncIdle()).rejects.toBe(fatal);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(calls()).toEqual(boundaryCalls);
      expect(durableAndLogs()).toBe(boundaryState);
      expect(fake.host.core!.performSyncCycle).toHaveBeenCalledTimes(1);
      expect(fake.host.attachments.runCleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    fake.host.network.subscribe = () => ({ remove: () => undefined });
    fake.host.attachments.runCleanup = async ({ appData }) => ({ appData, shouldInvalidateFastSyncState: false });

    const fresh = createMobileSyncService(fake.host);
    await expect(fresh.performMobileSync(undefined, { manual: true })).resolves.toMatchObject({ success: true });
  });

  it.each(['completed', 'rejected'])('holds the File Sync lease and idle waiters through an aborted %s provider write', async (outcome) => {
    const fake = createFakeHost();
    const events: string[] = [];
    let entered!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    let complete!: () => void;
    let reject!: (reason: unknown) => void;
    const gate = new Promise<void>((resolve, fail) => { complete = resolve; reject = fail; });
    fake.host.fileSync.write = async () => {
      events.push('write-enter');
      entered();
      try { await gate; } finally { events.push('write-settled'); }
    };
    const release = vi.spyOn(fake.host.fileSync, 'releaseLease').mockImplementation(async () => { events.push('lease-release'); });
    const service = createMobileSyncService({ ...fake.host, allowQueuedFollowUp: false });
    const active = service.performMobileSync(undefined, {
      manual: true, configOverride: { backend: 'file', syncPath: 'file:///sync/data.json' },
    });
    let activeSettled = false;
    void active.then(() => { activeSettled = true; }, () => { activeSettled = true; });
    await reached;
    const idle = service.waitForMobileSyncIdle();
    let idleSettled = false;
    void idle.then(() => { idleSettled = true; }, () => { idleSettled = true; });
    try {
      expect(service.abortMobileSync()).toBe(true);
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      expect(activeSettled).toBe(false);
      expect(idleSettled).toBe(false);
      expect(release).not.toHaveBeenCalled();
      expect(events).toEqual(['write-enter']);
      if (outcome === 'rejected') reject(new Error('Provider write unavailable'));
      else complete();
      await Promise.allSettled([active, idle]);
      expect(activeSettled).toBe(true);
      expect(idleSettled).toBe(true);
      expect(release).toHaveBeenCalledTimes(1);
      expect(events).toEqual(['write-enter', 'write-settled', 'lease-release']);
    } finally {
      complete();
      await Promise.allSettled([active, idle]);
      service.__mobileSyncTestUtils.reset();
    }
  });

  it('withholds an acquired File Sync lease after fatal cleanup and preserves earlier merge writes', async () => {
    const fake = createFakeHost();
    const fatal = new NativeAttachmentCleanupUnconfirmedError();
    const acquire = vi.spyOn(fake.host.fileSync, 'acquireLease');
    const release = vi.spyOn(fake.host.fileSync, 'releaseLease');
    const fileWrite = vi.spyOn(fake.host.fileSync, 'write');
    let savedAtRefusal = '';
    fake.host.attachments.runCleanup = vi.fn(async () => {
      savedAtRefusal = JSON.stringify({ saved: fake.saved, values: [...fake.values], logs: fake.logs });
      throw fatal;
    });
    const service = createMobileSyncService(fake.host);
    await expect(service.performMobileSync(undefined, {
      manual: true, configOverride: { backend: 'file', syncPath: 'file:///sync/data.json' },
    })).rejects.toBe(fatal);
    await expect(service.waitForMobileSyncIdle()).rejects.toBe(fatal);
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(fileWrite).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    expect(fake.saved.length).toBeGreaterThan(0);
    expect(JSON.stringify({ saved: fake.saved, values: [...fake.values], logs: fake.logs })).toBe(savedAtRefusal);
    expect(service.abortMobileSync()).toBe(false);
  });

  it('does not log or announce idle when a scheduled queued cycle refuses cleanup', async () => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const fatal = new NativeAttachmentCleanupUnconfirmedError();
    const remove = vi.fn();
    fake.host.network.subscribe = () => ({ remove });
    let entered!: () => void;
    const paused = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let boundaryState = '';
    const state = () => JSON.stringify({ saved: fake.saved, values: [...fake.values], logs: fake.logs, syncErrors: fake.syncErrors });
    fake.host.attachments.runCleanup = vi.fn()
      .mockImplementationOnce(async ({ appData }) => {
        entered();
        await gate;
        return { appData, shouldInvalidateFastSyncState: false };
      })
      .mockImplementationOnce(async () => {
        boundaryState = state();
        throw fatal;
      });
    const service = createMobileSyncService(fake.host);
    const activity: string[] = [];
    service.subscribeMobileSyncActivityState((value) => activity.push(value));
    const active = service.performMobileSync(undefined, { manual: true });
    await paused;
    const queued = service.performMobileSync(undefined, { manual: true }).then(() => 'answered', (error: unknown) => error);
    const idleResult = service.waitForMobileSyncIdle().then(() => 'idle', (error: unknown) => error);
    vi.useFakeTimers();
    try {
      release();
      await vi.advanceTimersByTimeAsync(20);
      await expect(active).resolves.toMatchObject({ success: true });

      fake.remote.data = { ...fake.remote.data!, tasks: [{
        id: 'queued-remote-task', title: 'Changed remotely', status: 'inbox', tags: [], contexts: [],
        createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z',
      }] };
      fake.remote.etag += 1;
      await vi.advanceTimersByTimeAsync(1_100);
      expect(await idleResult).toBe(fatal);
      expect(await queued).toBe(fatal);
      expect(fake.host.attachments.runCleanup).toHaveBeenCalledTimes(2);
      expect(fake.host.core!.performSyncCycle).toHaveBeenCalledTimes(2);
      expect(remove).toHaveBeenCalledTimes(2);

      expect(activity).toEqual(['idle', 'syncing', 'idle', 'syncing']);
      expect(boundaryState).not.toBe('');
      await vi.advanceTimersByTimeAsync(300_000);
      expect(state()).toBe(boundaryState);
      expect(fake.host.core!.performSyncCycle).toHaveBeenCalledTimes(2);
      await expect(service.performMobileSync()).rejects.toBe(fatal);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])('leaves syncing while a queued follow-up waits unless an edit landed mid-cycle (edit=%s) (#1435)', async (edited) => {
    const fake = createFakeHost({ values: CLOUD_VALUES });
    let entered!: () => void;
    const paused = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    fake.host.attachments.runCleanup = vi.fn()
      .mockImplementationOnce(async ({ appData }) => {
        entered();
        await gate;
        return { appData, shouldInvalidateFastSyncState: false };
      })
      .mockImplementation(async ({ appData }) => ({ appData, shouldInvalidateFastSyncState: false }));
    const service = createMobileSyncService(fake.host);
    const activity: string[] = [];
    service.subscribeMobileSyncActivityState((value) => activity.push(value));
    const active = service.performMobileSync(undefined, { manual: true });
    await paused;
    void service.performMobileSync(undefined, { manual: true });
    if (edited) fake.store.lastDataChangeAt += 1;
    vi.useFakeTimers();
    try {
      release();
      await expect(active).resolves.toMatchObject({ success: true });
      expect(activity).toEqual(edited ? ['idle', 'syncing'] : ['idle', 'syncing', 'idle']);
      expect(fake.logs.filter((line) => line.message === 'Sync activity idle while a follow-up waits')).toHaveLength(edited ? 0 : 1);
      await vi.advanceTimersByTimeAsync(300_000);
      await service.waitForMobileSyncIdle();
      expect(activity[activity.length - 1]).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['ordinary-same-name', 'local-abort'])('keeps %s cleanup failures recoverable and releases the File Sync lease', async (kind) => {
    const fake = createFakeHost();
    const error = kind === 'local-abort'
      ? new LocalSyncAbort()
      : Object.assign(new Error('ordinary cleanup error'), { name: 'NativeAttachmentCleanupUnconfirmedError' });
    const release = vi.spyOn(fake.host.fileSync, 'releaseLease');
    fake.host.attachments.runCleanup = vi.fn()
      .mockRejectedValueOnce(error)
      .mockImplementation(async ({ appData }) => ({ appData, shouldInvalidateFastSyncState: false }));
    const service = createMobileSyncService(fake.host);
    const activity: string[] = [];
    service.subscribeMobileSyncActivityState((value) => activity.push(value));
    const options = { manual: true, configOverride: { backend: 'file' as const, syncPath: 'file:///sync/data.json' } };

    const result = await service.performMobileSync(undefined, options);

    expect(result).toMatchObject(kind === 'local-abort' ? { success: true, skipped: 'requeued' } : { success: false });
    await expect(service.waitForMobileSyncIdle()).resolves.toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
    expect(activity).toEqual(['idle', 'syncing', 'idle']);
    expect(fake.logs.some((line) => line.message === (kind === 'local-abort' ? 'Sync cycle requeued' : 'Sync failed'))).toBe(true);
    await expect(service.performMobileSync(undefined, options)).resolves.toMatchObject({ success: true });
    expect(release).toHaveBeenCalledTimes(2);
  });
});

describe('caller-owned sync follow-up', () => {
  for (const reason of ['remote-cas-conflict'] as const) {
    it.each([false, true])(`settles ${reason} without a delayed cycle (manual: %s)`, async (manual) => {
      vi.useFakeTimers();
      const fake = createFakeHost({ values: CLOUD_VALUES });
      vi.mocked(fake.host.core!.cloudPutJson!).mockRejectedValueOnce(new SyncRemoteWriteConflict());
      const service = createMobileSyncService({ ...fake.host, allowQueuedFollowUp: false });
      try {
        const result = await service.performMobileSync(undefined, { manual });
        expect(result).toMatchObject({ success: true, skipped: 'requeued' });
        const at = JSON.stringify({
          reads: fake.host.storage.getItem.mock.calls,
          cycles: vi.mocked(fake.host.core!.performSyncCycle!).mock.calls.length,
          saves: fake.saved, logs: fake.logs,
        });
        await vi.advanceTimersByTimeAsync(300_001);
        expect(JSON.stringify({
          reads: fake.host.storage.getItem.mock.calls,
          cycles: vi.mocked(fake.host.core!.performSyncCycle!).mock.calls.length,
          saves: fake.saved, logs: fake.logs,
        })).toBe(at);
        let idle = false;
        void service.waitForMobileSyncIdle().then(() => { idle = true; });
        await Promise.resolve();
        expect(idle).toBe(true);
        expect(fake.logs.some((line) => line.message === 'Sync follow-up scheduled')).toBe(false);
      } finally {
        service.__mobileSyncTestUtils.reset();
        vi.useRealTimers();
      }
    });
  }

  it.each(['stored', 'session-config'] as const)('refuses to queue a concurrent %s request or return the active cycle as its proof', async (kind) => {
    vi.useFakeTimers();
    const fake = createFakeHost({ values: CLOUD_VALUES });
    let entered!: () => void, release!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const cycle = vi.mocked(fake.host.core!.performSyncCycle!);
    const original = cycle.getMockImplementation()!;
    cycle.mockImplementationOnce(async (io) => { entered(); await gate; return original(io); });
    const service = createMobileSyncService({ ...fake.host, allowQueuedFollowUp: false });
    const active = service.performMobileSync(undefined, { manual: false });
    await reached;
    const options = kind === 'session-config'
      ? { manual: true, configOverride: { backend: 'cloud' as const, cloudProvider: 'selfhosted' as const, cloud: { url: 'https://other.example.invalid', token: '' } } }
      : { manual: true };
    const concurrent = service.performMobileSync(undefined, options);
    let returned: unknown;
    void concurrent.then((result) => { returned = result; });
    try {
      await Promise.resolve(); await Promise.resolve();
      expect(returned).toEqual({ success: true, skipped: 'requeued' });
      release();
      await expect(active).resolves.toMatchObject({ success: true });
      await expect(concurrent).resolves.toEqual({ success: true, skipped: 'requeued' });
      let idle = false;
      void service.waitForMobileSyncIdle().then(() => { idle = true; });
      await Promise.resolve();
      expect(idle).toBe(true);
      await vi.advanceTimersByTimeAsync(300_001);
      expect(cycle).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fake.host.core!.cloudGetJson!).mock.calls.map(([url]) => url)).not.toContain('https://other.example.invalid');
    } finally {
      release();
      await Promise.allSettled([active, concurrent]);
      service.__mobileSyncTestUtils.reset();
      vi.useRealTimers();
    }
  });

  it('does not schedule the usual lifecycle follow-up under caller-owned policy', async () => {
    vi.useFakeTimers();
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const service = createMobileSyncService({ ...fake.host, allowQueuedFollowUp: false });
    const cycle = vi.mocked(fake.host.core!.performSyncCycle!);
    cycle.mockImplementationOnce(async () => {
      expect(service.abortMobileSync()).toBe(true);
      throw new Error('Synthetic lifecycle abort');
    });
    try {
      await expect(service.performMobileSync()).resolves.toEqual({ success: true });
      await vi.advanceTimersByTimeAsync(300_001);
      expect(cycle).toHaveBeenCalledTimes(1);
      let idle = false;
      void service.waitForMobileSyncIdle().then(() => { idle = true; });
      await Promise.resolve();
      expect(idle).toBe(true);
    } finally {
      service.__mobileSyncTestUtils.reset(); vi.useRealTimers();
    }
  });

  it('retains fatal cleanup quarantine with caller-owned follow-up disabled', async () => {
    vi.useFakeTimers();
    const fake = createFakeHost({ values: CLOUD_VALUES });
    const fatal = new NativeAttachmentCleanupUnconfirmedError();
    fake.host.attachments.runCleanup = vi.fn(async () => { throw fatal; });
    const service = createMobileSyncService({ ...fake.host, allowQueuedFollowUp: false });
    try {
      await expect(service.performMobileSync(undefined, { manual: true })).rejects.toBe(fatal);
      const at = JSON.stringify({ saved: fake.saved, logs: fake.logs, reads: fake.host.storage.getItem.mock.calls });
      await expect(service.waitForMobileSyncIdle()).rejects.toBe(fatal);
      await expect(service.performMobileSync()).rejects.toBe(fatal);
      await vi.advanceTimersByTimeAsync(300_001);
      expect(JSON.stringify({ saved: fake.saved, logs: fake.logs, reads: fake.host.storage.getItem.mock.calls })).toBe(at);
      expect(fake.host.attachments.runCleanup).toHaveBeenCalledTimes(1);
    } finally {
      service.__mobileSyncTestUtils.reset(); vi.useRealTimers();
    }
  });
});
