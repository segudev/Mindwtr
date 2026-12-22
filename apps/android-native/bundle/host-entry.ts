import {
    DEFAULT_GLOBAL_SEARCH_FILTERS,
    buildNativePomodoroPanel,
    readNativePomodoroPresentation,
    NativeReceiptSqliteAdapter,
    warmTaskRowEntries,
    PENDING_CAPTURES_DIRECTORY,
    PENDING_CAPTURE_LAST_APPLIED_STORAGE_KEY,
    NATIVE_HOST_CONTRACT_VERSION,
    generateUUID,
    NATIVE_REMINDER_STATE_STORAGE_KEY,
    PERSISTENT_CAPTURE_STORAGE_KEY,
    REMINDER_ALARM_MAP_STORAGE_KEY,
    REMINDER_NOTIFICATION_CHANNEL_NAME,
    STATUS_COLORS_BY_THEME,
    type SqliteAdapter,
    getTaskPriorityColors,
    consoleLogger,
    createDiagnosticsLog,
    createFeedbackDiagnosticsBuffer,
    feedbackDiagnosticEntry,
    buildImmediateNotificationDetails,
    buildNativeBackupDocumentFailure,
    buildNativeBackupDocumentResult,
    buildNativeBackupSnapshotRestoreConfirmation,
    buildNativeBackupNoUndoConfirmation,
    commitNativeBackupDocument,
    holdNativeBackupUndoAttachments,
    inspectNativeBackupDocument,
    prepareNativeBackupDocument,
    sortRecoverySnapshotNames,
    taskRevisionOf,
    formatI18nTemplate,
    createNativeHostContract,
    diagnosticsEntryFromLogPayload,
    getGeneralSettingsDeviceWrites,
    getPersistenceStatus,
    runSerializedSyncDocumentWriteOperation,
    setStorageTimeoutMs,
    getStorageTimeoutMs,
    getStorageAdapter,
    isDiagnosticsLoggingEnabled,
    buildLastRouteSnapshot,
    LAST_ROUTE_STORAGE_KEY,
    parseRestorableLastRoute,
    legacyImportMismatch,
    assertNativeLegacyBackupSafe,
    countSqliteCopyRepairs,
    loadNativeRequestReceipts,
    logInfo,
    logWarn,
    planLegacyJsonImport,
    pruneNativeRequestReceipts,
    setNativeReplayTokens,
    setLogger,
    setStorageAdapter,
    splitSqlStatements,
    sqliteHasAnyData,
    themeDescriptor,
    resolveThemeStatusPreset,
    type AppTheme,
    type DiagnosticsLogFile,
    type FocusTaskSectionKey,
    type SqliteClient,
    useTaskStore,
    flushPendingSave,
    type Task,
} from '@mindwtr/core';
import { syncPassphraseBytes } from '../../../packages/core/src/sync-crypto';
import { readShareCard } from './host-share-card';
import { createNativeAppSearch, type AppSearchCall } from './host-app-search';
import { readMarkdownReferences } from './host-markdown-references';
import { enrichAndroidCaptureTitle, enrichAndroidEditorLinkTitles } from './host-link-title';
import { createCalendarFeeds, createNativeCalendar } from './host-calendar';
import { TASK_SQLITE_COLUMNS, taskToSqliteRow } from '../../../packages/core/src/task-sync-schema';
import { normalizeTaskForLoad } from '../../../packages/core/src/task-status';
import { hasRawReadRow, rawReadRow } from '../../../packages/core/src/sqlite-raw-snapshot';
import { taskEditValuesEqual } from '../../../packages/core/src/json-value-equality';
import { stripSensitiveSettings } from '../../../packages/core/src/store-helpers';
import { nativePomodoroOwedTaskIds, drainNativePomodoroLegacyCredits, prepareNativePomodoroTransition, validatePreparedNativePomodoroTransition, MAX_NATIVE_POMODORO_PLAN_BYTES, type NativePomodoroRequest } from '../../../packages/core/src/native-pomodoro-session';
import { NativePomodoroTransitionRefusal } from '../../../packages/core/src/native-request-receipts';
import { applyPomodoroCredit } from '../../../packages/core/src/pomodoro-credit';
import { buildNativePomodoroAlarmIntent, buildNativePomodoroLegacyAlert, NATIVE_POMODORO_LATE_LIMIT_MS } from '../../../packages/core/src/native-pomodoro-alarm';
import { planNativePomodoroAlarmEffects } from '../../../packages/core/src/native-pomodoro-alarm-effects';
import { createNativeReminders } from './host-reminders';
import { createNativeSync, type NativeSync, type NativeSyncBindings } from './host-sync';
import { createWidgetPublisher, type WidgetInputs } from './host-widgets';
import { rowsFromArrayReply } from './host-sql-rows';

type NativeBridge = {
    sqlRun(sql: string, params: string): string | null;
    sqlAll(sql: string, params: string): string;
    sqlAllArrays?(sql: string, params: string): string;
    sqlExec(sql: string): string | null;
    nowMs(): number;
    randomBytes(length: number): string;
    log(line: string): void;
    rnStateCommit(change: string): string | null;

    logFile(operation: string, text: string): string;
    fileList(path: string): string;
    fileRead(path: string): string;
    fileDelete(path: string): string | null;

    kvGet(key: string): string;
    kvSet(key: string, value: string): string | null;
    kvRemove(key: string): string | null;
    kvMultiGet(keysJson: string): string;
    kvMultiSet(pairsJson: string): string | null;
    kvMultiRemove(keysJson: string): string | null;

    hostEvent(json: string): string | null;

    trace?(name: string): void;

    alarmApply?(planJson: string): number | string | null;
    notificationsAllowed?(): boolean | string;
    rnAlarmCleanup?(): number | string;
    reminderReceiverCounts?(): string;
    reminderLedger?(): string;

    widgetInputs?(): string;
    widgetPublish?(payload: string): string | null;
    widgetAppState?(): string;

    bgSyncSchedule?(on: boolean): string | null;

    dataRead?(handle: string): string;
    dataWrite?(handle: string, chunk: string): string | null;
    dataClose?(handle: string): string;

    appSearchInfo?(): string;

    debugProp?(name: string): string;

    memProbe?(label: string): string | null;
};

declare const globalThis: Record<string, unknown> & { MindwtrHost?: unknown; fetch: typeof fetch };
const native = (): NativeBridge => {
    const bridge = globalThis.__mindwtrNative as NativeBridge | undefined;
    if (!bridge) throw new Error('Native bridge unavailable');
    return bridge;
};

const NATIVE_ERROR = '!MindwtrNativeError:';
const checked = <T,>(value: T): T => {
    if (typeof value === 'string' && value.startsWith(NATIVE_ERROR)) throw new Error(value.slice(NATIVE_ERROR.length));
    return value;
};

const channelRead = (handle: string): string => {
    const bridge = native();
    const parts: string[] = [];
    for (;;) {
        const reply = checked(bridge.dataRead!(handle));
        if (reply === 'E') return parts.join('');
        if (reply[0] !== 'D') throw new Error('DATA_IO');
        parts.push(reply.slice(1));
    }
};
const channelClose = (handle: string): { bytes: number; sha256: string } => JSON.parse(checked(native().dataClose!(handle))) as { bytes: number; sha256: string };

const CHANNEL_UNITS = 512 * 1024;

const channelPieces = function* (text: string): Generator<string> {
    for (let start = 0; start < text.length;) {
        let end = Math.min(text.length, start + CHANNEL_UNITS);
        const last = text.charCodeAt(end - 1);
        if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
        yield text.slice(start, end);
        start = end;
    }
};
const channelWrite = (handle: string, text: string): void => {
    const bridge = native();
    for (const piece of channelPieces(text)) checked(bridge.dataWrite!(handle, piece));
};

const base64Pieces = function* (text: string): Generator<string> {
    for (let start = 0; start < text.length; start += 4 * 256 * 1024) yield text.slice(start, start + 4 * 256 * 1024);
};
const channelWriteBase64 = (handle: string, text: string): void => {
    const bridge = native();
    for (const piece of base64Pieces(text)) checked(bridge.dataWrite!(handle, piece));
};

const debugProp = (name: string): string => {
    const read = (globalThis.__mindwtrNative as NativeBridge | undefined)?.debugProp;
    return read ? String(checked(read(name)) ?? '') : '';
};
const debugControl = (name: string): boolean => debugProp('d1c_control') === name || debugProp('d1c_control') === 'pre-d1c' && name === 'no-storage-budget';
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

let fullReads = 0;

const channelWriteFile = async (handle: string, text: string, base64: boolean): Promise<void> => {
    const delay = Number(debugProp('channel_write_delay_ms'));
    if (!(delay > 0)) { if (base64) channelWriteBase64(handle, text); else channelWrite(handle, text); return; }
    const bridge = native();
    let first = true;
    for (const piece of base64 ? base64Pieces(text) : channelPieces(text)) {
        checked(bridge.dataWrite!(handle, piece));
        if (first) { first = false; await pause(delay); }
    }
};

let storageBudget: { baseMs: number; msPerMiB: number } | null = null;
const sizeStorageTimeout = async (adapter: { libraryBytes(): Promise<number> }): Promise<void> => {
    if (!storageBudget || debugControl('no-storage-budget')) return;
    setStorageTimeoutMs(storageBudget.baseMs + Math.ceil(await adapter.libraryBytes() / (1024 * 1024)) * storageBudget.msPerMiB);
};

const channelCode = (error: unknown): string | null =>
    error instanceof Error && /^DATA_[A-Z0-9]+$/u.test(error.message) ? error.message : null;

let tracedStep = false;
const traceStep = (name: string) => {
    const bridge = native();
    if (!bridge.trace) return;
    if (tracedStep) bridge.trace('');
    tracedStep = name !== '';
    if (tracedStep) bridge.trace(name);
};

if ((globalThis.__mindwtrNative as NativeBridge | undefined)?.trace) {
    globalThis.__mindwtrTraceSection = (name: string) => { native().trace?.(name); };
}

const readSqlRows = <T,>(sql: string, params?: unknown[]): T[] => {
    const bridge = native();
    const values = JSON.stringify(params ?? []);
    return bridge.sqlAllArrays ? rowsFromArrayReply<T>(checked(bridge.sqlAllArrays(sql, values))) : JSON.parse(checked(bridge.sqlAll(sql, values))) as T[];
};

const sqlite: SqliteClient = {
    run: async (sql, params) => { checked(native().sqlRun(sql, JSON.stringify(params ?? []))); },
    all: async <T,>(sql: string, params?: unknown[]): Promise<T[]> => {

        if (sql.startsWith('SELECT rowid as _rowid, * FROM tasks WHERE rowid > ?') && params?.[0] === 0) {
            fullReads += 1;
            const delay = Number(debugProp('sql_read_delay_ms'));
            if (delay > 0 && fullReads > (Number(debugProp('sql_read_delay_skip')) || 0)) await pause(delay);
        }
        return readSqlRows<T>(sql, params);
    },
    get: async <T,>(sql: string, params?: unknown[]): Promise<T | undefined> =>
        readSqlRows<T>(sql, params)[0],
    exec: async (sql) => {
        for (const statement of splitSqlStatements(sql)) checked(native().sqlExec(statement));
    },
};

const keyValue = {
    get: async (key: string): Promise<string | null> => (JSON.parse(checked(native().kvGet(key))) as [string | null])[0],
    set: async (key: string, value: string): Promise<void> => { checked(native().kvSet(key, value)); },
    remove: async (key: string): Promise<void> => { checked(native().kvRemove(key)); },
    multiGet: async (keys: readonly string[]): Promise<[string, string | null][]> =>
        JSON.parse(checked(native().kvMultiGet(JSON.stringify(keys)))) as [string, string | null][],
    multiSet: async (pairs: readonly (readonly [string, string])[]): Promise<void> => { checked(native().kvMultiSet(JSON.stringify(pairs))); },
    multiRemove: async (keys: readonly string[]): Promise<void> => { checked(native().kvMultiRemove(JSON.stringify(keys))); },
};

const logFile = (operation: string, text = ''): string => checked(native().logFile(operation, text));
const nativeLogFile: DiagnosticsLogFile = {
    path: async () => logFile('path') || null,
    ensure: async () => logFile('ensure') || null,
    exists: async () => logFile('exists') === '1',
    read: async () => logFile('read'),
    write: async (text) => { logFile('write', text); },
    delete: async () => logFile('delete') === '1',
    append: async (line) => { logFile('append', line); return true; },
    size: async () => Number(logFile('size')),
    moveAside: async () => { logFile('moveAside'); },
};
const diagnosticsFileLog = createDiagnosticsLog({
    isEnabled: () => isDiagnosticsLoggingEnabled(useTaskStore.getState().settings),
    files: [nativeLogFile],
});
const feedbackDiagnosticsBuffer = createFeedbackDiagnosticsBuffer();

const REPEATED_RECEIPTS = new Set(['v1.3.7/task-reminder-policy']);
const REPEATED_RECEIPT_INTERVAL_MS = 60_000;
const MAX_TRACKED_RECEIPTS = 256;
const receiptWrittenAt = new Map<string, number>();
const repeatedReceipt = (entry: Parameters<typeof diagnosticsFileLog.append>[0]): boolean => {
    const releaseCheck = entry.context?.releaseCheck;
    if (entry.level !== 'info' || typeof releaseCheck !== 'string' || !REPEATED_RECEIPTS.has(releaseCheck)) return false;
    const receipt = `${entry.message}\n${JSON.stringify(entry.context)}`;
    const now = Date.now(), last = receiptWrittenAt.get(receipt);
    if (last !== undefined && now - last < REPEATED_RECEIPT_INTERVAL_MS) return true;
    if (last !== undefined || receiptWrittenAt.size < MAX_TRACKED_RECEIPTS) receiptWrittenAt.set(receipt, now);
    return false;
};

const diagnosticsLog = {
    ...diagnosticsFileLog,
    append: (...args: Parameters<typeof diagnosticsFileLog.append>) => {
        try {
            if (repeatedReceipt(args[0])) return diagnosticsFileLog.path();
        } catch {                                                                 }
        try {
            const entry = feedbackDiagnosticEntry(args[0]);
            if (entry) feedbackDiagnosticsBuffer.record(entry);
        } catch {                                                                 }
        return diagnosticsFileLog.append(...args);
    },
    clear: () => { receiptWrittenAt.clear(); feedbackDiagnosticsBuffer.clear(); return diagnosticsFileLog.clear(); },
    clearChecked: () => { receiptWrittenAt.clear(); feedbackDiagnosticsBuffer.clear(); return diagnosticsFileLog.clearChecked(); },
};

setLogger((payload) => {
    consoleLogger(payload);
    try {
        void diagnosticsLog.append(diagnosticsEntryFromLogPayload(payload), { force: payload.force });
    } catch {                                                    }
});

const QUEUE = `files/${PENDING_CAPTURES_DIRECTORY}`;
const pendingCaptureQueue = {
    list: async () => JSON.parse(checked(native().fileList(QUEUE))) as string[] | null,
    read: async (name: string) => checked(native().fileRead(`${QUEUE}/${name}`)),
    delete: async (name: string) => { checked(native().fileDelete(`${QUEUE}/${name}`)); },
};
const lastAppliedRecord = {
    read: async () => (JSON.parse(checked(native().kvGet(PENDING_CAPTURE_LAST_APPLIED_STORAGE_KEY))) as [string | null])[0],
    write: async (value: string) => { checked(native().kvSet(PENDING_CAPTURE_LAST_APPLIED_STORAGE_KEY, value)); },
};

type LoadedData = Awaited<ReturnType<SqliteAdapter['getData']>>;
const ENTITY_TABLES = ['tasks', 'projects', 'sections', 'areas', 'people'] as const;
type EntityTable = typeof ENTITY_TABLES[number];

class ValidatedSqliteAdapter extends NativeReceiptSqliteAdapter {
    protected override afterReadNow(loaded: (table: EntityTable) => number, settings: LoadedData['settings']): Promise<void> {
        return this.validate(loaded, settings);
    }

    async verifyActivation(store: Record<EntityTable, readonly { id: string }[]>): Promise<void> {

        const light = await this.readRowBaseline();
        let ids: Record<EntityTable, readonly string[]>;
        if (light) {
            ids = light.ids;
        } else {
            const data = await this.getData();
            ids = Object.fromEntries(ENTITY_TABLES.map((table) => [table, data[table].map((row) => row.id)])) as Record<EntityTable, string[]>;
        }
        for (const table of ENTITY_TABLES) {
            const stored = new Set(ids[table]);
            const seen = new Set<string>();
            for (const { id } of store[table]) {
                if (!stored.has(id) || seen.has(id)) throw new Error(`Incomplete ${table} activation`);
                seen.add(id);
            }
            if (store[table].length !== ids[table].length) throw new Error(`Incomplete ${table} activation`);
        }
        try {
            logInfo('Native Android activation check', {
                scope: 'native-android', category: 'storage',
                context: { releaseCheck: 'v1.3.4/native-startup-activation-check', outcome: light ? 'row-versions' : 'full-read' },
            });
        } catch {                                              }
    }

    private async validate(loaded: (table: EntityTable) => number, settingsLoaded: LoadedData['settings']): Promise<void> {
        for (const table of ENTITY_TABLES) {
            const rows = await sqlite.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
            if (loaded(table) !== rows?.n) throw new Error(`Incomplete ${table} load`);
        }
        const settingsCount = await sqlite.get<{ n: number }>('SELECT COUNT(*) AS n FROM settings WHERE id = 1');
        const settings = await sqlite.get<{ data: string }>('SELECT data FROM settings WHERE id = 1');
        if (![0, 1].includes(settingsCount?.n ?? -1) || (settingsCount?.n === 1) !== Boolean(settings)) {
            throw new Error('Incomplete settings load');
        }
        if (settings) {
            const parsed = JSON.parse(settings.data) as Record<string, unknown>;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid settings load');
            for (const [key, value] of Object.entries(parsed)) {
                if (key !== 'savedFilters' && JSON.stringify(settingsLoaded[key as keyof typeof settingsLoaded]) !== JSON.stringify(value)) {
                    throw new Error('Incomplete settings load');
                }
            }
        }
        const savedFilters = await sqlite.get<{ n: number }>('SELECT COUNT(*) AS n FROM saved_filters');
        if (!Number.isSafeInteger(savedFilters?.n) || savedFilters!.n < 0
            || (savedFilters!.n > 0 && settingsLoaded.savedFilters?.length !== savedFilters!.n)) {
            throw new Error('Incomplete saved filters load');
        }
    }
}

type Pending = { done: boolean; value?: unknown; error?: string; controller: AbortController };
const pending = new Map<number, Pending>();
let nextId = 1;
let nativePomodoroSettlementPending = false;
let nativePomodoroCompletionRevision: { taskId: string; beforeRevision: string; afterRevision: string;
    adapter: ReturnType<typeof getStorageAdapter> } | null = null;

const submit = (work: (signal: AbortSignal) => Promise<unknown>): string => {
    const id = nextId++;
    const slot: Pending = { done: false, controller: new AbortController() };
    pending.set(id, slot);
    const tasks = useTaskStore.getState()._allTasks;
    void work(slot.controller.signal).then(async value => {
        if (tasks !== useTaskStore.getState()._allTasks || nativePomodoroSettlementPending) await reconcileNativePomodoroAfterTaskChange();
        return value;
    }).then(
        (value) => { slot.value = value; },
        (error) => { slot.error = error instanceof Error ? error.message : String(error); },
    ).finally(() => { slot.done = true; });
    return String(id);
};

const nativeSyncBindings: NativeSyncBindings = {
    keyValue,
    secrets: {
        getSecret: (key) => (globalThis.__mindwtrSyncSecrets as HostSecrets).getSecret(key),
        setSecret: (key, value, accessibility) => (globalThis.__mindwtrSyncSecrets as HostSecrets).setSecret(key, value, accessibility),
        deleteSecret: (key) => (globalThis.__mindwtrSyncSecrets as HostSecrets).deleteSecret(key),
    },
    localData: () => {
        if (!bootAdapter) throw new Error('Native storage is not loaded yet');
        return bootAdapter;
    },
    networkState: () => networkState,
    appendLog: async (entry, force) => {
        try { native().log(`${entry.level}: [${entry.scope}] ${entry.message}${entry.context ? ` ${JSON.stringify(entry.context)}` : ''}`); } catch {                             }
        return diagnosticsLog.append(entry, { force });
    },
    translate: (key) => {
        const result = contract.getStrings({ keys: [key] });
        return result.ok ? result.value.strings[key] ?? key : key;
    },
    emit: (event) => { checked(native().hostEvent(JSON.stringify(event))); },
    trace: (line) => { try { native().log(line); } catch {                             } },
    scheduleBackgroundSync: (on) => { const bridge = native(); if (bridge.bgSyncSchedule) checked(bridge.bgSyncSchedule(on)); },
    listRecoverySnapshots: async () => sortRecoverySnapshotNames((JSON.parse(checked(native().fileList('files/snapshots'))) as string[] | null) ?? []),
};

const nativeSync: NativeSync | null = (typeof (globalThis.__mindwtrNative as { kvMultiGet?: unknown } | undefined)?.kvMultiGet === 'function')
    ? createNativeSync(nativeSyncBindings)
    : null;

let networkState: { isConnected: boolean | null; isInternetReachable: boolean | null } = { isConnected: null, isInternetReachable: null };
const requireSync = (): NativeSync => {
    if (!nativeSync) throw new Error('Sync is not available on this host');
    return nativeSync;
};

const widgets = typeof (globalThis.__mindwtrNative as { widgetPublish?: unknown } | undefined)?.widgetPublish === 'function'
    ? createWidgetPublisher({
        ready: () => bootAdapter !== null,
        inputs: () => JSON.parse(checked(native().widgetInputs!())) as WidgetInputs,
        publish: (payload) => { checked(native().widgetPublish!(payload)); },
        active: () => checked(native().widgetAppState!()) === 'active',
    })
    : null;

let todayWidgetFilterHeld = false;

const nativeAppSearch = nativeSync && typeof native().appSearchInfo === 'function'
    ? createNativeAppSearch(native().appSearchInfo!(), globalThis.__mindwtrAppSearchCall as AppSearchCall | undefined, keyValue) : null;

const attachmentsHost = nativeSync?.attachmentsHost;

const persistentCapture = nativeSync ? {
    read: () => (JSON.parse(checked(native().kvGet(PERSISTENT_CAPTURE_STORAGE_KEY))) as [string | null])[0] === 'true',
    write: (enabled: boolean) => {
        if (enabled) checked(native().kvSet(PERSISTENT_CAPTURE_STORAGE_KEY, 'true'));
        else checked(native().kvRemove(PERSISTENT_CAPTURE_STORAGE_KEY));
    },
} : null;

const nativeCalendar = nativeSync && typeof globalThis.__mindwtrCalendarCall === 'function'
    ? createNativeCalendar(keyValue, () => globalThis.__mindwtrCalendarCall as never, () => globalThis.__mindwtrFileCall as never, () => {
        if (!bootAdapter || getStorageAdapter() !== bootAdapter) throw new Error('Native storage is not loaded yet');
        return bootAdapter;
    })
    : null;
const CALENDAR_BACKGROUND_PUSH_MS = 20_000;
const contract = createNativeHostContract({
    reminderPlatform: 'android', get syncSettings() { return nativeSync?.settingsHost; },
    calendar: nativeCalendar ?? undefined,
    attachments: attachmentsHost,
    projectPickerGroups: true,
    compactTaskEditor: true,
    repeatingProjectCompletion: true,
    ...(persistentCapture ? { persistentCapture } : {}) });

const calendarFeeds = nativeCalendar ? createCalendarFeeds({
    load: (input) => contract.loadExternalCalendarFeed(input) as never,
    changed: (slot, feed) => {
        try {

            logInfo('Native Android external calendars loaded', { scope: 'calendar', context: { releaseCheck: 'v1.3.5/native-android-calendar-feeds', slot,
                outcome: feed.status, calendarCount: String(feed.calendars?.length ?? 0), eventCount: String(feed.status === 'ready' ? feed.events.length : 0) } });
            checked(native().hostEvent(JSON.stringify({ type: 'calendarFeed', slot })));
        } catch {                                                  }
    },
}) : null;

const withCalendar = <T,>(input: T): T => (calendarFeeds ? calendarFeeds.calendar(input) : input);
const withReview = <T extends Record<string, unknown>>(slot: 'weeklyReview' | 'dailyReview', input: T): T => (calendarFeeds ? calendarFeeds.review(slot, input) : input);

const reminders = typeof (globalThis.__mindwtrNative as { alarmApply?: unknown } | undefined)?.alarmApply === 'function'
    ? createNativeReminders({
        plan: (input) => contract.planReminderAlarms(input),
        planSnooze: (input) => contract.planReminderSnooze(input),
        readStored: async () => ({ alarms: await keyValue.get(REMINDER_ALARM_MAP_STORAGE_KEY), state: await keyValue.get(NATIVE_REMINDER_STATE_STORAGE_KEY) }),
        permissionGranted: () => checked(native().notificationsAllowed!()) === true,
        apply: (planJson) => Number(checked(native().alarmApply!(planJson)) ?? 0),
        cleanupRn: () => Number(checked(native().rnAlarmCleanup!())),
        receiverCounts: () => JSON.parse(String(checked(native().reminderReceiverCounts!()))) as { dropped: number; notQueued: number },
        ledger: () => JSON.parse(String(checked(native().reminderLedger!()))) as { fired: number[]; shown: number[] },
    })
    : null;
const requireReminders = () => {
    if (!reminders) throw new Error('Reminder alarms are not available on this host');
    return reminders;
};
const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T => {
    if ('error' in result) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};
const editorJson = (json: string): unknown => {
    try { if (json.length <= 2_000_000) return JSON.parse(json); }
    catch {                                                                    }
    throw new Error('Invalid bounded editor request');
};
type MenuCommand = 'activateProject' | 'somedayMove' | 'somedayProjectMove' | 'taskDestinationMove' | 'taskDatesSave' | 'taskSwipeFocus' | 'taskRowChecklistEdit' | 'taskChecklistMove' | 'taskChecklistMoveUndo' | 'somedayUndo' | 'somedayTask' | 'somedaySection' | 'taskListSort' | 'archiveAction' | 'contextsAction' | 'trashAction' | 'reviewAction' | 'reviewTask' | 'calendarAction' | 'calendarCreate' | 'boardAction' | 'boardCreate'
    | 'bulkAction' | 'focusGroup' | 'focusSave' | 'focusCriterion' | 'focusDelete' | 'focusMove' | 'focusReorder' | 'bulkCreate' | 'mindSweepAdd' | 'taskCompletedAt' | 'areaOrder' | 'areaColor' | 'areaRename' | 'itemIcon' | 'projectNextAction' | 'savedSearchDelete' | 'savedSearchSort'
    | 'generalSetting' | 'gtdSetting' | 'manageEditor' | 'manageDelete' | 'somedayRename' | 'somedayReorder' | 'somedayDelete' | 'dataSetting'
    | 'syncPreference' | 'notificationsSetting' | 'calendarSetting' | SyncScreenCommand | CalendarScreenCommand | AttachmentCommand | ProjectDetailCommand | TaskEditorCommand;

type SyncScreenCommand = 'openSyncSettings' | 'closeSyncSettings' | 'selectSyncBackend' | 'saveSyncBackend' | 'syncNow' | 'testSyncConnection'
    | 'pickSyncFolder' | 'runSyncEncryptionAction' | 'answerSyncMissingFiles';

type CalendarScreenCommand = 'calendarFeedAdd';

type AttachmentCommand = 'attachmentAddFile' | 'attachmentLinks' | 'attachmentRemove';

type ProjectDetailCommand = 'projectEdit';

type TaskEditorCommand = 'taskEditorAction';
type Command = 'create' | 'complete' | 'completeUndo' | 'update' | 'saveTaskDraft' | 'resetChecklist' | 'taskFocus' | 'projectFocus' | 'createProject' | 'areaFilter' | 'projectCalendarReferenceCommit'
    | 'saveSearch' | 'inboxCommit' | 'inboxSkip' | 'inboxDecisionUndo' | 'quickCapture' | 'quickCaptureLines' | 'quickCapturePicker' | 'captureModal' | 'captureModalLines' | 'ingest' | 'reminderDone' | 'reminderSnooze' | MenuCommand;
const taskResult = <T>(operation: Command, result: Parameters<typeof unwrap<T>>[0]): T => {
    const meta = {
        scope: 'native-android',
        category: 'storage' as const,
        context: { releaseCheck: 'v1.3.3/native-android-dev-task-command', operation, outcome: result.ok ? 'saved' : 'failed' },
    };
    try {
        const message = 'Native Android task command';
        if (result.ok) logInfo(message, meta);
        else logWarn(message, meta);
    } catch {                                                                  }
    return unwrap(result);
};

type LegacyState = { jsonAhead: boolean; reconciled: boolean; backupVersion: string | null; backupPresent: boolean };

const importLegacyJson = async (adapter: ValidatedSqliteAdapter, loaded: LoadedData, state: LegacyState, backup: string): Promise<void> => {
    const plan = planLegacyJsonImport({
        jsonAhead: state.jsonAhead,
        reconciled: state.reconciled,
        backupVersion: state.backupVersion,
        backupJson: state.backupPresent ? backup : null,
    }, loaded, await adapter.withConnection(() => sqliteHasAnyData(sqlite)));

    if (plan.repairs && countSqliteCopyRepairs(plan.repairs) > 0) logLegacyCopyRepair(plan);
    if (plan.merged && legacyImportMismatch(plan.merged, loaded)) {
        await adapter.saveData(plan.merged);
        const mismatch = legacyImportMismatch(plan.merged, await adapter.getData());
        if (mismatch) throw new Error(`Legacy import not confirmed: ${mismatch}`);
    }
    let rnState = 'unchanged';
    let rnFailure = '';
    if (plan.clearJsonAhead || plan.setReconciled) {
        try {
            checked(native().rnStateCommit(JSON.stringify({ clearJsonAhead: plan.clearJsonAhead, setReconciled: plan.setReconciled })));
            rnState = 'updated';
        } catch (error) {
            rnState = 'failed';
            rnFailure = error instanceof Error ? error.message : String(error);
        }
    }
    if (plan.outcome !== 'none') logLegacyImport(plan, rnState);
    if (rnState === 'failed') throw new Error(`Cannot update the previous app version's saved state: ${rnFailure}`);
};

const logLegacyCopyRepair = (plan: ReturnType<typeof planLegacyJsonImport>): void => {
    const context: Record<string, string> = { releaseCheck: 'v1.3.8/native-legacy-copy-repair', path: plan.path ?? '' };
    for (const [name, count] of Object.entries(plan.repairs ?? {})) context[name] = String(count);
    try {
        logWarn('Native Android legacy JSON copy repaired', {
            scope: 'native-android', category: 'storage', force: true, context,
        });
    } catch {                                                }
};

const logLegacyImport = (plan: ReturnType<typeof planLegacyJsonImport>, rnState: string): void => {
    const extra: Record<string, string> = {
        releaseCheck: 'v1.3.3/native-android-legacy-json-import', outcome: plan.outcome, path: plan.path ?? '', rnState,
    };
    if (plan.reason) extra.reason = plan.reason;
    for (const [name, count] of Object.entries(plan.counts ?? {})) extra[name] = String(count);
    const meta = { scope: 'native-android', category: 'storage' as const, context: extra };
    try {
        const message = 'Native Android legacy JSON import';
        if (rnState === 'failed') logWarn(message, meta);
        else logInfo(message, meta);
    } catch {                                                }
};
const requireSaved = () => {
    const failure = useTaskStore.getState().persistenceFailure;
    if (failure) throw new Error('SAVE_FAILED: Previous changes could not be saved; retry before continuing');
};

type HostSecrets = {
    getSecret(key: string): Promise<string | null>;
    setSecret(key: string, value: string, accessibility?: 'after-first-unlock' | 'when-unlocked'): Promise<void>;
    deleteSecret(key: string): Promise<void>;
};

const INTL_CHECK_OPTIONS = [{ year: 'numeric', month: 'long' }, { month: 'short', day: 'numeric' }, { weekday: 'short', month: 'long', day: 'numeric' },
    { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }, { weekday: 'short', month: 'short', day: 'numeric' },
    { weekday: 'long', month: 'long', day: 'numeric' }, { weekday: 'long' }, { weekday: 'short' }, { weekday: 'narrow' },
    { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' },
    { timeZone: 'asia/tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }, undefined, {}, { hour: 'numeric', minute: '2-digit' },
    { hour: 'numeric', hour12: true }, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }, { dateStyle: 'medium', timeStyle: 'short' },
    { dateStyle: 'full' }, { timeStyle: 'long', timeZone: 'UTC' }, { era: 'short', year: 'numeric', timeZoneName: 'short' }];
const runIntlCheck = () => {
    const times = [Date.UTC(2026, 8, 6, 8, 5, 9), Date.UTC(2026, 0, 1, 0, 30, 0)];
    const cases: { locale?: string; options?: Intl.DateTimeFormatOptions; time: number }[] = [];
    for (const locale of ['en-US', 'de-DE', 'zh-CN', 'ja-JP', undefined]) {
        for (const options of INTL_CHECK_OPTIONS as (Intl.DateTimeFormatOptions | undefined)[]) {
            for (const time of times) cases.push({ locale, options, time });
        }
    }
    const attempt = (work: () => unknown) => {
        try { return work(); } catch (error) { return { error: error instanceof Error ? error.name : String(error) }; }
    };
    cases.forEach(({ locale, options, time }, index) => {
        const date = new Date(time);
        const made = attempt(() => new Intl.DateTimeFormat(locale, options));
        const dtf = made instanceof Intl.DateTimeFormat ? made : null;
        const result = {
            locale, options, time,
            resolved: dtf ? dtf.resolvedOptions() : made,
            format: dtf ? attempt(() => dtf.format(date)) : made,
            parts: dtf ? attempt(() => dtf.formatToParts(date)) : made,
            toLocaleString: attempt(() => date.toLocaleString(locale, options)),
            toLocaleDateString: attempt(() => date.toLocaleDateString(locale, options)),
            toLocaleTimeString: attempt(() => date.toLocaleTimeString(locale, options)),
        };
        native().log(`Native Android intl check ${index + 1}/${cases.length} ${JSON.stringify(result)}`);
    });

    PASSPHRASE_CHECK_CASES.forEach((passphrase, index) => {
        const bytes = attempt(() => Array.from(syncPassphraseBytes(passphrase), (byte) => byte.toString(16).padStart(2, '0')).join(''));
        native().log(`Native Android passphrase check ${index + 1}/${PASSPHRASE_CHECK_CASES.length} ${JSON.stringify({ index, bytes })}`);
    });
};

const PASSPHRASE_CHECK_CASES = ['cafe\u0301 \u00e9t\u00e9', '\u1112\u1161\u11ab\uae00', 'A\u030a \u212b \u00c5 \u212a', 'pass \ud83d\ude00 \u0130 \u1e9b\u0323', '\u00f1\u006e\u0303\ufb01'];

type Reply = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } };

const isNotificationTap = (input: unknown): input is { kind: 'notification'; data?: unknown } => (input as { kind?: unknown } | null)?.kind === 'notification';
const notificationEntry = (input: { data?: unknown }): Reply => {
    const data = (input?.data && typeof input.data === 'object' ? input.data : {}) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const payload = {
        notificationId: text(data.alarmKey) ?? text(data.id), actionIdentifier: 'open', taskId: text(data.taskId), projectId: text(data.projectId),
        context: text(data.context), kind: text(data.kind),
    };
    if (payload.taskId || payload.projectId) reminders?.event();
    const result = contract.routeNotificationOpen(payload);
    if (!result.ok) return result;
    const route = result.value;
    const entry = { version: NATIVE_HOST_CONTRACT_VERSION, route: null as string | null, taskId: null as string | null, projectId: null as string | null,
        search: null, capture: null, captureModal: null, notice: null, contextToken: null as string | null };
    if (route.type === 'review') entry.route = '/review-tab';
    else if (route.type === 'task') Object.assign(entry, { route: '/focus', taskId: route.taskId });
    else if (route.type === 'project') Object.assign(entry, { route: '/projects-screen', projectId: route.projectId });
    else if (route.type === 'contexts') Object.assign(entry, { route: '/contexts', contextToken: route.token });
    else if (route.type === 'daily-review') entry.route = '/daily-review';
    else if (route.type === 'weekly-review') entry.route = '/weekly-review';
    return { ok: true, value: entry };
};

const logEntryPoint = (input: { kind?: unknown }, result: Reply): Reply => {
    const entry = result.ok ? result.value as { route: string | null; taskId: string | null; projectId: string | null; search: unknown; capture: unknown; captureModal: unknown; notice: unknown; contextAutomation?: unknown } : null;
    const outcome = !entry ? 'refused' : entry.contextAutomation ? 'contextAutomation' : entry.captureModal ? 'captureModal' : entry.capture ? 'capture' : entry.notice ? 'notice' : entry.taskId ? 'task' : entry.projectId ? 'project'
        : entry.search ? 'search' : entry.route ? 'screen' : 'nothing';
    const kind = ['link', 'share', 'createNote', 'notification'].includes(input?.kind as string) ? input.kind as string : 'other';
    try {
        logInfo('Native Android entry point', { scope: 'native-android', context: { releaseCheck: 'v1.3.3/native-android-entry-point', kind, outcome } });
    } catch {                                                              }
    return result;
};

const MENU_READS: Record<string, (input: never) => Reply> = {
    more: () => contract.getMoreMenu(),
    projects: (input) => contract.getFilteredProjects(input),
    projectTaskOrderView: (input) => contract.getProjectTaskOrderView(input),
    projectDetailFilterView: (input) => contract.getProjectDetailFilterView(input),
    projectDetailFilterOptions: (input) => contract.getProjectDetailFilterOptions(input),

    projectTaskSortOptions: (input) => contract.getProjectTaskSortOptions(input),

    projectAreaManager: () => contract.getProjectAreaManager(),
    waiting: (input) => contract.getWaitingView(input),
    someday: (input) => contract.getSomedayView(input),
    reference: (input) => contract.getReferenceView(input),
    done: (input) => contract.getDoneView(input),
    collection: (input) => contract.getMenuViewCollection(input),
    moveDialog: (input) => contract.getSomedayMoveDialog(input),

    taskDestination: (input) => contract.getTaskDestinationPicker(input),
    taskDates: (input) => contract.getTaskDatesSheet(input),
    taskRowChecklist: (input) => contract.getTaskRowChecklist(input),
    checklistTargets: (input) => contract.getChecklistMoveTargets(input),
    history: (input) => contract.getHistoryView(input),
    archive: (input) => contract.getArchiveView(input),
    contexts: (input) => contract.getContextsView(input),
    trash: (input) => contract.getTrashView(input),
    review: (input) => contract.getReviewOverview(input),
    weekly: (input) => contract.getWeeklyReview(withReview('weeklyReview', input)),
    weeklyReview: (input) => contract.getWeeklyReview(withReview('weeklyReview', input)),
    weeklyList: (input) => contract.getWeeklyReviewList(withReview('weeklyReview', input)),
    daily: (input) => contract.getDailyReview(withReview('dailyReview', input)),
    dailyReview: (input) => contract.getDailyReview(withReview('dailyReview', input)),
    calendar: (input) => (calendarFeeds ? calendarFeeds.calendarView(input, (read) => contract.getCalendarView(read)) : contract.getCalendarView(input)),
    calendarSheet: (input) => contract.getCalendarItemSheet(withCalendar(input)),

    calendarEvent: (input) => {
        const id = (input as { eventId?: unknown } | null)?.eventId;
        const found = calendarFeeds && typeof id === 'string' ? calendarFeeds.event(id) : null;
        if (!found) return { ok: false, error: { code: 'TASK_NOT_FOUND', message: 'The event is no longer shown' } };
        const sheet = contract.getCalendarItemSheet(found);
        return sheet.ok ? { ok: true, value: { ...sheet.value, event: found.event } } : sheet;
    },
    calendarComposer: (input) => contract.openCalendarComposer(withCalendar(input)),
    calendarEdit: (input) => contract.editCalendarComposer(withCalendar(input)),
    board: (input) => contract.getBoardView(input),
    boardList: (input) => contract.getBoardList(input),

    inbox: (input) => contract.getInboxView(input),
    inboxTokens: (input) => contract.getInboxFilterTokens(input),
    archiveTokens: (input) => contract.getArchiveFilterTokens(input),
    bulk: (input) => contract.getBulkActions(input),
    focus: ({ todayWidgetFilter, ...input }: Parameters<typeof contract.getFocus>[0] & { todayWidgetFilter?: unknown }) => {
        const reply = contract.getFocus(input);
        return reply;
    },
    focusList: (input) => contract.getFocusControlsList(input),
    focusControls: (input) => contract.getFocusControlsList(input),

    settingsMenu: (input) => contract.getSettingsMenu(input),
    syncBadge: () => ({ ok: true, value: nativeSync?.badgeView() ?? { state: 'hidden', color: null, accessibilityLabel: null, icon: null } }),

    generalSettings: (input) => contract.getGeneralSettings({ ...(input as Parameters<typeof contract.getGeneralSettings>[0]),
        ...(nativeAppSearch ? { appSearch: nativeAppSearch.device() } : {}),
        fetchLinkTitlesRow: true }),
    gtdSettings: (input) => contract.getGtdSettings(input),
    manageSettings: (input) => contract.getManageSettings(input),
    manageList: (input) => contract.getManageSettingsList(input),
    manageCheck: (input) => contract.checkManageEditor(input),
    somedaySections: (input) => contract.getSomedaySections(input),
    dataSettings: (input) => contract.getDataSettings(input),

    archiveRetentionReview: (input) => contract.getArchiveRetentionReview(input),

    projectNextActionPrompt: (input) => contract.getProjectNextActionPrompt(input),

    completedAtPicker: (input) => contract.getCompletedAtPicker(input),
    pickedCompletedAtLabel: (input) => contract.getPickedCompletedAtLabel(input),

    aboutInstallerSource: (input) => contract.getAboutInstallerSource(input),
    aboutSettings: (input) => contract.getAboutSettings(input),
    aboutFeedbackCheck: (input) => contract.checkAboutFeedback(input),

    notificationsSettings: () => contract.getNotificationsSettings(),
    persistentCaptureNotification: () => contract.getPersistentCaptureNotification(),

    dataBackup: () => contract.getDataBackup(),
    dataCsvExport: () => contract.getDataBackup('csv'),

    syncSettings: (input) => contract.getSyncSettings(input),

    calendarSettings: (input) => contract.getCalendarSettings(input),
    calendarSettingsClose: () => {
        const closed = contract.closeCalendarSettings();
        return closed.ok ? { ok: true, value: {} } : closed;
    },

    mindSweep: (input) => contract.getMindSweep(input),
    savedSearch: (input) => contract.getSavedSearchView(input),

    widgetList: (input) => contract.getWidgetListView(input),

    entryPoint: (input) => logEntryPoint(input, isNotificationTap(input) ? notificationEntry(input) : contract.resolveNativeEntryPoint(input)),

    captureModalOpen: (input) => contract.openCaptureModal(input),
    captureModalView: (input) => contract.getCaptureModalView(input),
    captureModalEdit: (input) => contract.editCaptureModal(input),
    captureModalDiscard: (input) => contract.discardCaptureModal(input),

    attachmentList: (input) => contract.getAttachmentList(input),
    attachmentLinkCheck: (input) => contract.getAttachmentLinkCheck(input),
    attachmentUpdate: (input) => {
        const applied = contract.applyAttachmentUpdate(input);
        return applied.ok ? { ok: true, value: { attachments: applied.value } } : applied;
    },

    projectStatusOptions: (input) => contract.getProjectStatusOptions(input),

    projectFlowOptions: (input: { projectId: string }) => contract.getProjectFlowOptions({ ...input, flowMode: true }),
    projectNotesOptions: (input) => contract.getProjectNotesEditOptions(input),
    projectAreaOptions: (input) => contract.getProjectAreaOptions(input),
    projectTagsOptions: (input) => contract.getProjectTagsEditOptions(input),
    projectDateOptions: (input) => contract.getProjectDateOptions(input),
    projectRepeatOptions: (input) => contract.getProjectRepeatOptions(input),
    projectSectionOrderOptions: (input: { projectId: string }) => contract.getProjectSectionOrderOptions({ ...input, sectionFlow: true }),
    projectNotesPreview: (input) => contract.getProjectNotesPreview(input),

    projectToSectionOptions: (input) => contract.getProjectToSectionOptions(input),
    projectSectionMoveToProjectOptions: (input) => contract.getSectionMoveToProjectOptions(input),
    weeklyProjectCompletion: (input) => {
        const read = contract.getWeeklyReviewProjectCompletion(input);
        return read.ok ? { ok: true, value: { completion: read.value } } : read;
    },

    taskShare: (input) => contract.getTaskShare(input),

    taskChecklistProjectBlock: (input) => contract.getTaskChecklistProjectBlock(input),

    markdownToolbarActions: () => contract.getMarkdownToolbarActions(),
    markdownToolbarApply: (input) => contract.applyMarkdownToolbar(input),
    markdownTextChange: (input) => contract.applyMarkdownTextChange(input),
    markdownReferences: (input) => readMarkdownReferences(input, useTaskStore.getState(), (keys) => {
        const read = contract.getStrings({ keys });
        return read.ok ? read.value.strings : {};
    }),

    shareCard: (input) => readShareCard(input, contract),
    focusRowMenus: (input) => contract.getFocusRowMenus(input),
};

const draftOnly = (input: never, command: () => Promise<Reply>): Promise<Reply> => ((input as { owner?: { kind?: unknown } } | null)?.owner?.kind === 'task'
    ? command()
    : Promise.resolve({ ok: false, error: { code: 'INVALID_INPUT', message: 'Only a task draft attachment command runs here' } }));
const ATTACHMENT_REQUESTS: Record<string, (input: never) => Promise<Reply>> = {

    draftAddFile: (input) => draftOnly(input, () => contract.addAttachmentFile(input)),
    draftLinks: (input) => draftOnly(input, () => contract.submitAttachmentLinks(input)),
    draftRemove: (input) => draftOnly(input, () => contract.removeAttachment(input)),
    downloadAttachment: (input) => contract.downloadAttachment(input),
    openAttachment: (input) => contract.openAttachment(input),
    settleTaskDraftAttachments: async (input) => {
        const reply = await contract.settleTaskDraftAttachments(input);
        if (reply.ok) enrichAndroidEditorLinkTitles(input);
        return reply;
    },

    prepareSharedFiles: (input) => contract.prepareSharedFiles(input),
};

const CALENDAR_REQUESTS: Record<string, (input: never) => Promise<Reply> | Reply> = {
    openCalendarSettings: () => contract.openCalendarSettings(),
    grantDeviceCalendarAccess: () => contract.grantDeviceCalendarAccess(),
    testCalendarFeeds: () => contract.testCalendarFeeds(),
    refreshCalendarPushTargets: () => contract.refreshCalendarPushTargets(),
    refreshCalendarFeed: (input) => {
        const slot = (input as { slot?: unknown } | null)?.slot;
        if (!calendarFeeds || (slot !== 'calendar' && slot !== 'weeklyReview' && slot !== 'dailyReview')) {
            return { ok: false, error: { code: 'INVALID_INPUT', message: 'A screen slot is required' } };
        }
        const started = calendarFeeds.refresh(slot);

        if (started.started) {
            try { checked(native().hostEvent(JSON.stringify({ type: 'calendarFeed', slot }))); } catch {                                         }
        }
        return { ok: true, value: started };
    },
};

const MENU_COMMANDS: Record<MenuCommand, (input: never) => Reply | Promise<Reply>> = {
    activateProject: (input) => contract.activateProject(input),

    somedayMove: (input) => contract.moveSomedayTasksToSection(input),

    somedayProjectMove: (input) => contract.moveSomedayProjectToSection(input),

    taskDestinationMove: (input) => contract.moveTaskToDestination(input),
    taskDatesSave: (input) => contract.saveTaskDates(input),
    taskSwipeFocus: (input) => contract.setTaskSwipeFocus(input),
    taskRowChecklistEdit: (input) => contract.editTaskRowChecklist(input),
    taskChecklistMove: (input) => contract.moveTaskToChecklist(input),
    taskChecklistMoveUndo: (input) => contract.undoMoveTaskToChecklist(input),
    somedayUndo: (input) => contract.undoSomedaySectionMove(input),
    somedayTask: (input) => contract.addSomedaySectionTask(input),
    somedaySection: (input) => contract.createSomedaySection(input),
    taskListSort: (input) => contract.setTaskListSort(input),
    archiveAction: (input) => contract.runArchiveAction(input),
    contextsAction: (input) => contract.runContextsAction(input),
    trashAction: (input) => contract.runTrashAction(input),
    reviewAction: (input) => contract.runReviewAction(input),

    reviewTask: (input) => contract.runReviewAction(input),

    calendarAction: (input) => contract.runCalendarAction(withCalendar(input)),
    calendarCreate: (input) => contract.runCalendarAction(withCalendar(input)),
    boardAction: (input) => contract.runBoardAction(input),
    boardCreate: (input) => contract.runBoardAction(input),

    bulkAction: (input) => contract.runBulkAction(input),
    focusGroup: (input) => contract.setFocusGroupBy(input),
    focusSave: (input) => contract.saveFocusFilter(input),
    focusCriterion: (input) => contract.removeFocusFilterCriterion(input),
    focusDelete: (input) => contract.deleteFocusFilter(input),
    focusMove: (input) => contract.moveFocusFilter(input),
    focusReorder: (input) => contract.reorderFocus(input),

    bulkCreate: (input) => contract.createBulkOrganizeDestination(input),
    mindSweepAdd: (input) => contract.addMindSweepItem(input),
    projectNextAction: (input) => contract.runProjectNextAction(input),
    taskCompletedAt: (input) => contract.setTaskCompletedAt(input),
    savedSearchDelete: (input) => contract.deleteSavedSearch(input),

    savedSearchSort: (input) => contract.setSavedSearchSort(input),

    generalSetting: (input) => contract.setGeneralSetting(input),
    gtdSetting: (input) => contract.setGtdSetting(input),
    manageEditor: (input) => contract.saveManageEditor(input),
    manageDelete: (input) => contract.deleteManageItem(input),
    somedayRename: (input) => contract.renameSomedaySection(input),
    somedayReorder: (input) => contract.reorderSomedaySections(input),
    somedayDelete: (input) => contract.deleteSomedaySection(input),

    dataSetting: (input) => contract.setDataSetting(input),

    notificationsSetting: (input) => contract.setNotificationsSetting(input),

    syncPreference: (input) => contract.setSyncPreference(input),
    openSyncSettings: () => contract.openSyncSettings(),
    closeSyncSettings: () => contract.closeSyncSettings(),
    selectSyncBackend: (input) => contract.selectSyncBackend(input),
    saveSyncBackend: (input) => contract.saveSyncBackend(input),
    syncNow: (input) => contract.syncNow(input),
    testSyncConnection: (input) => contract.testSyncConnection(input),
    pickSyncFolder: (input) => contract.pickSyncFolder(input),
    runSyncEncryptionAction: (input) => contract.runSyncEncryptionAction(input),
    answerSyncMissingFiles: (input) => contract.answerSyncMissingFiles(input),

    calendarSetting: (input) => contract.setCalendarSetting(input),
    calendarFeedAdd: (input) => contract.addCalendarFeed(input),

    attachmentAddFile: (input) => contract.addAttachmentFile(input),
    attachmentLinks: (input) => contract.submitAttachmentLinks(input),
    attachmentRemove: (input) => contract.removeAttachment(input),

    projectEdit: (input) => contract.runProjectEdit(input),

    areaOrder: (input) => contract.runAreaOrder(input),

    areaColor: (input) => contract.runAreaColor(input),

    areaRename: (input) => contract.runAreaRename(input),

    itemIcon: (input) => contract.runItemIcon(input),

    taskEditorAction: (input) => contract.runTaskEditorAction(input),
};

let bootAdapter: ValidatedSqliteAdapter | null = null;

let saveWarmTasks: readonly Task[] | null = null;
let saveWarmFrom = 0;

const withHostConnection = <T,>(work: () => Promise<T>): Promise<T> => (bootAdapter ? bootAdapter.withConnection(work, { write: true }) : work());

const savedSettingsIfSettled = async (settingsReference: unknown): Promise<Record<string, unknown> | null> => {
    const before = getPersistenceStatus();
    if (!bootAdapter || before.failed || before.queued || before.inFlight || before.immediate || before.retrying) return null;
    const row = await bootAdapter.withConnection(() => sqlite.get<{ data: string }>('SELECT data FROM settings WHERE id = 1'));
    let saved: unknown = {};
    if (row) {
        try { saved = JSON.parse(row.data); }
        catch { throw new Error('Invalid settings load'); }
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid settings load');
    const after = getPersistenceStatus();
    return useTaskStore.getState().settings === settingsReference && after.generation === before.generation
        && !after.failed && !after.queued && !after.inFlight && !after.immediate && !after.retrying
        ? saved as Record<string, unknown> : null;
};
const activateAndVerify = async (adapter: ValidatedSqliteAdapter, recoveryLoad = false) => {
    traceStep('js:activate');
    unwrap(await contract.activate(recoveryLoad ? { writeSafetyReady: true, recoveryLoad: true } : { writeSafetyReady: true }));
    traceStep('js:flushPendingSave');
    await flushPendingSave();
    traceStep('js:verifyActivation');
    const loaded = useTaskStore.getState();
    await adapter.verifyActivation({
        tasks: loaded._allTasks, projects: loaded._allProjects, sections: loaded._allSections, areas: loaded._allAreas, people: loaded._allPeople,
    });
    // Android renders Inbox through menuRead. Activation and recovery only
    // need the verified store, not a second projection of its first 50 rows.
    traceStep('');
return {};
};
const boot = (legacyState: string, legacyBackup: string, recoveryLoad = false, journaled = false, budgetJSON = ''): string => submit(async () => {
    if (budgetJSON && !debugControl('no-storage-budget')) {
        const budget = JSON.parse(budgetJSON) as { baseMs: number; msPerMiB: number; storageTimeoutMs: number };
        storageBudget = { baseMs: budget.baseMs, msPerMiB: budget.msPerMiB };
        setStorageTimeoutMs(budget.storageTimeoutMs);
    }

    setNativeReplayTokens(journaled ? 'required' : 'optional');
    const adapter = new ValidatedSqliteAdapter(sqlite, { rejectConcurrentWrites: true });

    setStorageAdapter(adapter);

    traceStep('js:receipts');
    if (journaled) await adapter.withConnection(() => loadNativeRequestReceipts(sqlite), { write: true });
    else await adapter.withConnection(() => loadNativeRequestReceipts(sqlite, { durableCommands: [...([]), 'appLock', 'notificationSetting', 'aiRequestTimeout', 'aiReasoningEffort', 'aiGeminiThinkingBudget', 'deviceCalendarSetting', 'calendarSubscriptionSetting', 'calendarSubscriptionAdd', 'reminderComplete', 'reminderSnooze', 'taskCompletion', 'taskCompletionUndo', 'boardTaskCompletion', 'boardTaskCompletionUndo', 'boardTaskReactivate', 'boardTaskOrder', 'archivedTaskRestore', 'archivedTasksRestore', 'trashItemsRestore', 'trashItemsPurge', 'doneTasksMove', 'doneTasksAddTag', 'doneTasksRemoveTag', 'archivedTasksDelete', 'archivedTasksDeleteUndo', 'doneTasksDelete', 'doneTasksDeleteUndo', 'referenceTasksDelete', 'referenceTasksDeleteUndo', 'inboxTasksDelete', 'inboxTasksDeleteUndo', 'referenceTasksMove', 'inboxTasksMove', 'inboxTasksAddTag', 'inboxTasksRemoveTag', 'inboxTasksOrganize', 'inboxOrganizeDestinationCreate', 'inboxPreparedCommit', 'inboxUndo', 'referenceTasksAddTag', 'referenceTasksRemoveTag', 'preparedProjectLifecycle', 'preparedTaskDelete', 'preparedProjectDelete', 'preparedTaskDeleteUndo', 'doneTaskStatus', 'referenceTaskNext', 'referenceTaskStatus', 'referenceTaskCompletion', 'referenceTaskCompletionUndo', 'referenceTaskBackdate', 'referenceTaskDestination', 'referenceProjectNextAction', 'doneTaskCompletedAt', 'archiveTaskCompletedAt', 'data', 'backupDocument', 'pomodoroTransition', 'appleReminderImportItem'] }), { write: true });
    traceStep('js:schema');

    let loaded: LoadedData | null = legacyState ? await adapter.getData() : null;
    if (!legacyState) await adapter.ensureSchema();
    traceStep('');
    if (loaded) await importLegacyJson(adapter, loaded, JSON.parse(legacyState) as LegacyState, legacyBackup);
    loaded = null;
    const result = await activateAndVerify(adapter, recoveryLoad);
    bootAdapter = adapter;
    return result;
});

const backupAdapter = (newWork = false) => {
    if (!bootAdapter) {
        throw new Error('NOT_READY: Backup requires validated storage in a stable personal workspace');
    }
    if (newWork) { requireSaved(); unwrap(contract.getDataSettings()); }
    return bootAdapter;
};
const backupJson = (json: string): unknown => {
    try { return JSON.parse(json) as unknown; }
    catch { throw new Error('INVALID_INPUT: Invalid backup document input'); }
};

const inspectBackup = (read: () => string, metadataJSON: string, format: string) => {
    backupAdapter(true);
    const pending = getPersistenceStatus();
    if (pending.queued || pending.inFlight || pending.immediate || pending.retrying || pending.failed) {
        throw new Error('NOT_READY: Backup inspection is unavailable while saving is pending');
    }
    if (format !== 'json' && format !== 'json-restore' && format !== 'csv' && format !== 'todoist' && format !== 'ticktick' && format !== 'dgt' && format !== 'omnifocus') throw new Error('INVALID_INPUT: Invalid backup document input');
    return inspectNativeBackupDocument(read(), backupJson(metadataJSON) as Parameters<typeof inspectNativeBackupDocument>[1], backupTranslate, format);
};

let pomodoroWarmAdmission: { planJSON: string; assertCurrent: () => void } | null = null;
const pomodoroJSON = (json: string, maximum = MAX_NATIVE_POMODORO_PLAN_BYTES): unknown => {
    if (typeof json !== 'string' || json.length > maximum || new TextEncoder().encode(json).byteLength > maximum)
        throw new Error('INVALID_INPUT: Invalid Pomodoro transport');
    try { return JSON.parse(json) as unknown; } catch { throw new Error('INVALID_INPUT: Invalid Pomodoro transport'); }
};
const pomodoroAdapter = () => {

    if (!bootAdapter || getStorageAdapter() !== bootAdapter
        || !bootAdapter.concurrentWritesGuarded)
        throw new Error('NOT_READY: Pomodoro requires current validated personal storage');
    return bootAdapter;
};
const readSavedNativePomodoro = async () => {
    const adapter = pomodoroAdapter();
    const ready = () => {
        requireSaved(); unwrap(contract.getDataSettings());
        const status = getPersistenceStatus();
        if (status.failed || status.queued || status.inFlight || status.immediate || status.retrying)
            throw new Error('NOT_READY: Pomodoro presentation waits for saved data');
    };
    ready();
    const before = useTaskStore.getState();
    const requireBaseline = async () => {
        if (!await adapter.readRowBaseline())
            throw new Error('STALE_REVISION: Pomodoro saved data changed; reload before reading');
    };
    await requireBaseline();
    const session = await adapter.readPomodoroSession();
    await requireBaseline();
    ready();
    const current = useTaskStore.getState();
    if (pomodoroAdapter() !== adapter || current.tasks !== before.tasks || current.settings !== before.settings)
        throw new Error('STALE_REVISION: Pomodoro presentation changed; read again');
    return { raw: session.raw, current };
};
const preparePomodoroRequest = async (requestJSON: string) => {
    pomodoroWarmAdmission = null;
    const adapter = pomodoroAdapter();
    const stale = () => new Error('STALE_REVISION: Pomodoro preparation is no longer current');
    const ready = () => {
        if (pomodoroAdapter() !== adapter) throw stale();
        requireSaved(); unwrap(contract.getDataSettings());
        const status = getPersistenceStatus();
        if (status.failed || status.queued || status.inFlight || status.immediate || status.retrying
            || useTaskStore.getState().editLockCount > 0 || useTaskStore.getState().isLoading) throw stale();
        return status;
    };
    ready();
    const supplied = pomodoroJSON(requestJSON) as NativePomodoroRequest;
    const adopted = supplied.action === 'adoptLegacy' ? await drainNativePomodoroLegacyCredits(supplied, async credit => {
        await applyPomodoroCredit(credit);
    }) : null;
    ready();
    const status = ready(), state = useTaskStore.getState();
    const references = [state._allTasks, state._allProjects, state._allSections, state._allAreas, state._allPeople, state.settings];
    const frozen = JSON.parse(JSON.stringify(references)) as unknown;
    const assertCurrent = () => {
        if (ready().generation !== status.generation) throw stale();
        const current = useTaskStore.getState();
        const values = [current._allTasks, current._allProjects, current._allSections, current._allAreas, current._allPeople, current.settings];
        if (current.lastDataChangeAt !== state.lastDataChangeAt || !values.every((value, index) => value === references[index])
            || !taskEditValuesEqual(values, frozen)) throw stale();
    };
    assertCurrent();
    if (!await adapter.readRowBaseline()) throw stale();
    assertCurrent();
    const data = await adapter.getData({ rawTasks: true });
    assertCurrent();
    const canonical = [data.tasks, data.projects, data.sections ?? [], data.areas ?? [], data.people ?? [], stripSensitiveSettings(data.settings)];
    if (!taskEditValuesEqual(references, canonical)
        && !taskEditValuesEqual(references, [data.tasks.map((task) => normalizeTaskForLoad(task)), ...canonical.slice(1)])) throw stale();
    const session = await adapter.readPomodoroSession();
    assertCurrent();
    let request: NativePomodoroRequest;
    const parsed = adopted ?? supplied;
    request = parsed.action === 'adoptLegacy' ? parsed : pomodoroJSON(requestJSON, 8192) as NativePomodoroRequest;
    if (request.action === 'watch') throw new Error('INVALID_INPUT: Watch timer requires its source owner');
    const legacy = request.action === 'adoptLegacy' && typeof request.legacy?.sessionRaw === 'string'
        ? JSON.parse(request.legacy.sessionRaw) as { selectedTaskId?: unknown } | null : null;
    const selected = request.action === 'adoptLegacy'
        ? typeof legacy?.selectedTaskId === 'string' ? legacy.selectedTaskId : undefined
        : session.state?.session.selectedTaskId;
    const before = (id: string) => {
        const matches = data.tasks.filter((task) => task.id === id);
        if (matches.length > 1 || (matches.length === 1 && !hasRawReadRow(matches[0]))) throw stale();
        const row = matches.length === 1 ? [...rawReadRow(matches[0], taskToSqliteRow(matches[0])).row] as (string | number | null)[] : null;
        if (row && row.length !== TASK_SQLITE_COLUMNS.length) throw stale();
        return { id, row };
    };
    const plan = prepareNativePomodoroTransition({ request, session, target: selected ? before(selected) : null,
        owed: nativePomodoroOwedTaskIds(request, session).map(before),
        deviceId: request.action === 'initialize' ? null : typeof data.settings.deviceId === 'string' ? data.settings.deviceId : null });
    assertCurrent();
    if (!plan) return { kind: 'noop' };
    const planJSON = JSON.stringify(validatePreparedNativePomodoroTransition(plan));
    pomodoroWarmAdmission = { planJSON, assertCurrent };
    return { kind: 'prepared', planJSON };
};
const reconcileNativePomodoroAfterTaskChange = async () => {
    if (!bootAdapter || getStorageAdapter() !== bootAdapter) return;
    nativePomodoroSettlementPending = true;
    try {
        const session = await pomodoroAdapter().readPomodoroSession();
        const selectedTaskId = session.state?.session.selectedTaskId;
        if (!selectedTaskId) { nativePomodoroSettlementPending = false; return; }
        const selected = useTaskStore.getState()._allTasks.find(task => task.id === selectedTaskId);
        if (!selected || (!selected.deletedAt && selected.status !== 'done' && selected.status !== 'archived')) {
            nativePomodoroSettlementPending = false; return;
        }
        const now = new Date(), options = useTaskStore.getState().settings.gtd?.pomodoro;
        const request: NativePomodoroRequest = { action: 'reconcile', requestId: generateUUID(),
            observedAtMs: now.getTime(), localDayKey: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
            autoStart: { autoStartFocus: options?.autoStartFocus === true, autoStartBreaks: options?.autoStartBreaks === true } };
        const prepared = await preparePomodoroRequest(JSON.stringify(request));
        if (prepared.kind === 'prepared' && prepared.planJSON) {
            const plan = validatePreparedNativePomodoroTransition(pomodoroJSON(prepared.planJSON));
            const saved = await pomodoroAdapter().savePomodoroTransitionWithReceipt(plan);
            const current = useTaskStore.getState()._tasksById.get(selectedTaskId);
            if (selected && current && plan.taskPatch && saved.projectionReloaded) {
                nativePomodoroSettlementPending = false;
                nativePomodoroCompletionRevision = { taskId: selectedTaskId, beforeRevision: taskRevisionOf(selected),
                    afterRevision: taskRevisionOf(current), adapter: getStorageAdapter() };
                return nativePomodoroCompletionRevision;
            }
        }
        nativePomodoroSettlementPending = false;
    } catch {
        try { logWarn('Native Pomodoro task completion settlement deferred', { scope: 'storage' }); } catch {}
    }
};
const backupTranslate = (key: string, values?: Record<string, number | string>): string => {
    const template = unwrap(contract.getStrings({ keys: [key] })).strings[key];
    if (typeof template !== 'string') throw new Error('INVALID_INPUT: Backup translation is unavailable');
    return values ? formatI18nTemplate(template, values) : template;
};

globalThis.MindwtrHost = {

    legacyCheck(legacyState: string, legacyBackup: string): string {
        return submit(async () => {
            const state = JSON.parse(legacyState) as LegacyState;
            assertNativeLegacyBackupSafe({ jsonAhead: state.jsonAhead, backupJson: state.backupPresent ? legacyBackup : null });
            return null;
        });
    },
    poll(idText: string): string | null {
        const id = Number(idText);
        const slot = pending.get(id);
        if (!slot?.done) return null;
        pending.delete(id);
        return JSON.stringify(slot.error === undefined
            ? { ok: true, value: slot.value }
            : { ok: false, error: slot.error });
    },

    boot(legacyState: string, legacyBackup: string, writeJournal = '', budgetJSON = ''): string {
        return boot(legacyState, legacyBackup, false, writeJournal === 'journaled', budgetJSON);
    },

    bootRecovery(legacyState: string, legacyBackup: string, writeJournal = '', budgetJSON = ''): string {
        return boot(legacyState, legacyBackup, true, writeJournal === 'journaled', budgetJSON);
    },

    resumeActivation(): string {
        return submit(async () => {
            if (!bootAdapter) throw new Error('Native recovery adapter unavailable');

            if (!debugControl('no-activation-storage')) await sizeStorageTimeout(bootAdapter);
            return activateAndVerify(bootAdapter);
        });
    },
    window(offset: number, limit: number, revision: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getInboxWindow({ offset, limit, revision: revision || undefined }));
        });
    },

    focus(limit: number, controls = '', controlEdit = '', folds = ''): string {
        return submit(async () => {
            const { todayWidgetFilter, ...edit } = controlEdit ? JSON.parse(controlEdit) : {};
            if (todayWidgetFilter === 'hold' || todayWidgetFilter === 'release') todayWidgetFilterHeld = todayWidgetFilter === 'hold';
            requireSaved();
            const focus = unwrap(contract.getFocus({ limit, ...(controls ? { controls: JSON.parse(controls) } : {}), ...(Object.keys(edit).length ? { controlEdit: edit } : {}),
                ...(folds ? { collapsedGroupIds: JSON.parse(folds) } : {}) }));
            if (!todayWidgetFilterHeld) widgets?.focusFilter(focus.controls?.widgetFilter);
            return focus;
        });
    },

    focusWindow(key: string, offset: number, limit: number, revision: string, controls = '', folds = ''): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getFocusSectionWindow({ key: key as FocusTaskSectionKey, offset, limit, revision, ...(controls ? { controls: JSON.parse(controls) } : {}),
                ...(folds ? { collapsedGroupIds: JSON.parse(folds) } : {}) }));
        });
    },
    pomodoroTasks(json: string): string {
        return submit(async () => {
            requireSaved();
            const input = editorJson(json) as Parameters<typeof contract.getPomodoroTaskWindow>[0];
            const page = unwrap(contract.getPomodoroTaskWindow(input));
            
            return page;
        });
    },

    taskView(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getTaskView(editorJson(json) as Parameters<typeof contract.getTaskView>[0]));
        });
    },

    editorModel(id: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getTaskEditorModel({ id }));
        });
    },

    editChecklist(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.editTaskChecklist(JSON.parse(json)));
        });
    },

    resetChecklist(json: string): string {
        return submit(async () => taskResult('resetChecklist', await contract.resetTaskChecklist(JSON.parse(json))));
    },

    editDraft(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.editTaskDraft(JSON.parse(json)));
        });
    },

    editorSuggestions(id: string, field: string, query: string, limit: number): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getTaskEditorSuggestions({ id, field: field as 'contexts' | 'tags' | 'assignedTo', query, limit }));
        });
    },

    setLocale(system: string): string {
        return submit(async () => unwrap(contract.setSystemLocale({ systemLocale: system || null })));
    },

    widgetsRefresh(mode = ''): string {
        return submit(async () => ({ published: (mode === 'leave' ? widgets?.flush() : widgets?.publish()) ?? false }));
    },

    saveWarm(count: number): string {
        return submit(async () => {
            const adapter = bootAdapter;
            if (!adapter) return { done: true };
            const slice = Math.max(1, Math.min(2_000, Number(count) || 0));
            const tasks = useTaskStore.getState()._allTasks;
            if (saveWarmTasks !== tasks) { saveWarmTasks = tasks; saveWarmFrom = 0; }
            if (saveWarmFrom < tasks.length) {
                saveWarmFrom = warmTaskRowEntries(tasks, saveWarmFrom, slice);
                return { done: false };
            }
            const done = adapter.warmReadFingerprints(slice);

            if (done) saveWarmTasks = null;
            return { done };
        });
    },

    strings(keysJson: string): string {
        return submit(async () => unwrap(contract.getStrings({ keys: JSON.parse(keysJson) as string[] })));
    },

    swipeTrays(): string {
        return submit(async () => unwrap(contract.getTaskRowSwipeTrays()));
    },
    theme(stored: string): string {
        return submit(async () => {
            const state = useTaskStore.getState();
            const synced = state.settings?.theme;
            const mode = typeof synced === 'string' && synced ? synced : (stored || 'system');
            const descriptor = themeDescriptor(mode);
            const preset = descriptor?.statusPreset ?? null;
            const lightPreset = resolveThemeStatusPreset(mode as AppTheme, 'light');
            const darkPreset = resolveThemeStatusPreset(mode as AppTheme, 'dark');

            let deviceWrites: ReturnType<typeof getGeneralSettingsDeviceWrites> = [];
            const generation = getPersistenceStatus().generation;
            const saved = await savedSettingsIfSettled(state.settings);
            const raw = saved?.theme;
            const after = getPersistenceStatus();
            if (raw === synced && typeof raw === 'string' && (raw === 'system' || themeDescriptor(raw))
                && useTaskStore.getState().settings === state.settings && after.generation === generation
                && !after.failed && !after.queued && !after.inFlight && !after.immediate && !after.retrying) {
                deviceWrites = getGeneralSettingsDeviceWrites({ type: 'theme', value: raw as AppTheme });
            }
            return {
                mode,
                deviceWrites,
                preset: preset ?? 'default',
                presets: {
                    light: lightPreset ?? 'default',
                    dark: darkPreset ?? 'default',
                },
                material: mode === 'material3-light' || mode === 'material3-dark',
                scheme: descriptor?.scheme === 'system' ? null : descriptor?.scheme ?? null,

                status: {
                    light: STATUS_COLORS_BY_THEME[lightPreset ?? 'light'],
                    dark: STATUS_COLORS_BY_THEME[darkPreset ?? 'dark'],
                },
                priority: getTaskPriorityColors(preset),
            };
        });
    },

    projects(): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getProjects());
        });
    },

    projectList(tagFilter = '__all__'): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getFilteredProjects({ tagFilter, moves: true }));
        });
    },

    projectCalendarReferencePrepare(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.prepareProjectCalendarReference(JSON.parse(json)));
        });
    },
    projectCalendarReferenceValidate(json: string): string {
        return submit(async () => unwrap(contract.validatePreparedProjectCalendarReference(JSON.parse(json))));
    },
    projectCalendarReferenceCommit(json: string): string {
        return submit(async () => taskResult('projectCalendarReferenceCommit', await contract.commitPreparedProjectCalendarReference(JSON.parse(json))));
    },

    projectDetail(id: string, offset: number, limit: number, revision: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getProjectDetail({ projectId: id, offset, limit, revision: revision || undefined }));
        });
    },

    update(json: string): string {
        return submit(async () => taskResult('update', await contract.updateTask(JSON.parse(json))));
    },

    saveDraft(json: string): string {
        return submit(async () => taskResult('saveTaskDraft', await contract.saveTaskDraft({ ...JSON.parse(json), mergeSyncedChanges: true })));
    },

    captureOpen(): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.openQuickCapture());
        });
    },

    captureOpenContext(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.openQuickCapture(JSON.parse(json)));
        });
    },

    captureView(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getQuickCaptureView(JSON.parse(json)));
        });
    },

    captureAutocomplete(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getQuickCaptureAutocomplete(JSON.parse(json)));
        });
    },

    captureEdit(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.editQuickCapture(JSON.parse(json)));
        });
    },

    captureSubmit(json: string): string {
        return submit(async () => {
            const input = JSON.parse(json);
            const result = taskResult('quickCapture', await contract.submitQuickCapture(input));
            if (result.kind === 'saved' && input.openAfterSave !== true) enrichAndroidCaptureTitle(result.taskId, input.text);
            return result;
        });
    },

    pomodoroPanelRead(json: string): string {
        return submit(async () => {
            const presentation = readNativePomodoroPresentation(pomodoroJSON(json, 8192));
            const { raw, current } = await readSavedNativePomodoro();
            const t = (key: string) => unwrap(contract.getStrings({ keys: [key] })).strings[key] ?? key;
            const panel = buildNativePomodoroPanel({ ...presentation, raw, settings: current.settings,
                liveTasks: current.tasks, nowMs: Date.now(), t });
            if (new TextEncoder().encode(JSON.stringify(panel)).byteLength > 1_000_000)
                throw new Error('INVALID_INPUT: Pomodoro presentation exceeds the bounded native read');
            
            return panel;
        });
    },

    pomodoroAlarmPlan(granted: boolean, raw: string | null, scope: string, pendingJSON: string, deliveredJSON: string): string {

        raw ??= null;
        return submit(async () => {
            if (typeof granted !== 'boolean') throw new Error('INVALID_INPUT: Invalid Pomodoro permission');
            const settings = useTaskStore.getState().settings;

            const session = !granted || settings.gtd?.pomodoro?.completionAlert === false
                ? null : (await pomodoroAdapter().readPomodoroSession()).raw;
            const nowMs = Date.now();
            const intent = buildNativePomodoroAlarmIntent({ raw: session, settings, nowMs,
                t: (key) => unwrap(contract.getStrings({ keys: [key] })).strings[key] ?? key });
            const plan = planNativePomodoroAlarmEffects({ intent, granted, raw, scope, nowMs,
                pending: pomodoroJSON(pendingJSON, 4 * 1024 * 1024), delivered: pomodoroJSON(deliveredJSON, 4 * 1024 * 1024),
                android: { deliveryLedger: true, lateLimitMs: NATIVE_POMODORO_LATE_LIMIT_MS } });

            if (!plan.schedule) return plan;
            const details = plan.schedule.details as { data?: Record<string, string> };
            return { ...plan, schedule: { ...plan.schedule, details: { ...details, channelName: REMINDER_NOTIFICATION_CHANNEL_NAME,
                data: { ...details.data, endsAtMs: String(plan.schedule.fireAtMs) } } } };
        });
    },

    pomodoroAlarmSaved(outcome: string): string {
        return submit(async () => {
            if (!['scheduled', 'retained', 'cancelled', 'uncertain', 'uninitialized', 'legacy-shown'].includes(outcome))
                throw new Error('INVALID_INPUT: Invalid Pomodoro alarm outcome');
            logInfo('Native Android Pomodoro alarm reconciliation saved', { scope: 'native-android', force: true,
                context: { releaseCheck: 'v1.3.8/native-pomodoro-alarm', outcome } });
            return {};
        });
    },

    pomodoroLegacyAlert(raw: string | null, upgradedAtMs: number): string {

        raw ??= null;
        return submit(async () => {
            pomodoroAdapter();
            if ((raw !== null && typeof raw !== 'string') || !Number.isSafeInteger(upgradedAtMs) || upgradedAtMs <= 0)
                throw new Error('INVALID_INPUT: Invalid RN Pomodoro record');
            const alert = buildNativePomodoroLegacyAlert({ raw, settings: useTaskStore.getState().settings, nowMs: Date.now(), upgradedAtMs,
                t: (key) => unwrap(contract.getStrings({ keys: [key] })).strings[key] ?? key });
            return alert.kind === 'show' ? { ...alert, details: { ...alert.details, channelName: REMINDER_NOTIFICATION_CHANNEL_NAME } } : alert;
        });
    },
    pomodoroTransitionPrepare(requestJSON: string): string {
        return submit(() => preparePomodoroRequest(requestJSON));
    },
    
    pomodoroTransitionCommit(planJSON: string, replayOnly: boolean): string {
        return submit(async () => {

            if (typeof replayOnly !== 'boolean') throw new Error('INVALID_INPUT: Invalid Pomodoro replay authority');
            const plan = validatePreparedNativePomodoroTransition(pomodoroJSON(planJSON));
            if (!replayOnly && pomodoroWarmAdmission?.planJSON === planJSON) {
                pomodoroWarmAdmission.assertCurrent();
                pomodoroWarmAdmission = null;
            }
            const adapter = pomodoroAdapter();
            try { return await adapter.savePomodoroTransitionWithReceipt(plan, { replayOnly }); }
            catch (error) {
                if (error instanceof NativePomodoroTransitionRefusal)
                    throw new Error(error.code === 'staleBaseline' ? 'STALE_REVISION: Pomodoro baseline changed before mutation'
                        : 'NOT_READY: Pomodoro storage refused before mutation');
                throw new Error('Pomodoro transition could not be proven');
            }
        });
    },

    captureSnapshotFile(handle: string): string {
        return submit(async () => {
            const snapshot = unwrap(await contract.createQuickCaptureSnapshot());
            if (!snapshot) return { snapshot: null };
            try {
                await channelWriteFile(handle, snapshot.contents, false);
                return { snapshot: { fileName: snapshot.fileName, ...channelClose(handle) } };
            } catch (error) {
                if (channelCode(error)) throw new Error('SAVE_FAILED: The recovery snapshot could not be written');
                throw error;
            }
        });
    },

    dataExportFile(format: string, handle: string, maxBytes: number): string {
        return submit(async () => runSerializedSyncDocumentWriteOperation(async () => {
            if (format !== 'json' && format !== 'csv' && format !== 'tasknotes') throw new Error('INVALID_INPUT: Unsupported export format');
            const settled = () => {
                const pending = getPersistenceStatus();
                return !(pending.queued || pending.inFlight || pending.immediate || pending.retrying || pending.failed);
            };
            if (!settled()) throw new Error('NOT_READY: Backup export is unavailable while saving is pending');
            const stamp = useTaskStore.getState().lastDataChangeAt;
            if (await backupAdapter().libraryBytes() > Number(maxBytes)) throw new Error('TOO_LARGE: The library exceeds the transfer limit');
            if (!settled() || useTaskStore.getState().lastDataChangeAt !== stamp) throw new Error('NOT_READY: The library changed while the export was checked');
            const file = unwrap(contract.getDataBackup(format));
            try {
                await channelWriteFile(handle, file.content, file.encoding === 'base64');
                return { fileName: file.fileName, bytes: channelClose(handle).bytes };
            } catch (error) {
                if (channelCode(error)) throw new Error('SAVE_FAILED: The export file could not be written');
                throw error;
            }
        }));
    },

    dataChannelRoundTrip(readHandle: string, writeHandle: string): string {
        return submit(async () => {
            const text = channelRead(readHandle);
            channelClose(readHandle);
            channelWrite(writeHandle, text);
            return channelClose(writeHandle);
        });
    },

    captureLines(json: string): string {
        return submit(async () => taskResult('quickCaptureLines', await contract.submitQuickCaptureLines(JSON.parse(json))));
    },

    capturePicker(json: string): string {
        return submit(async () => taskResult('quickCapturePicker', await contract.submitQuickCapturePickerQuery(JSON.parse(json))));
    },

    captureModalSubmit(json: string): string {
        return submit(async () => {
            const input = JSON.parse(json);
            const result = taskResult('captureModal', await contract.submitCaptureModal(input));
            if (result.kind === 'saved' && input.openAfterSave !== true) enrichAndroidCaptureTitle(result.taskId, input.draft.text);
            return result;
        });
    },

    captureModalLines(json: string): string {
        return submit(async () => taskResult('captureModalLines', await contract.submitCaptureModalLines(JSON.parse(json))));
    },

    complete(id: string, taskRevision = ''): string {
        return submit(async () => {
            const result = taskResult('complete', await contract.completeTask({ id, taskRevision: taskRevision || undefined }));
            const settlement = await reconcileNativePomodoroAfterTaskChange();
            return result.undo && settlement?.taskId === result.id && settlement.beforeRevision === result.undo.taskRevision
                ? { ...result, undo: { ...result.undo, taskRevision: settlement.afterRevision } } : result;
        });
    },

    completeUndo(json: string): string {
        return submit(async () => {
            if (nativePomodoroSettlementPending) {
                await reconcileNativePomodoroAfterTaskChange();
                if (nativePomodoroSettlementPending) throw new Error('NOT_READY: Pomodoro work settlement is pending');
            }
            const input = JSON.parse(json);
            const proof = nativePomodoroCompletionRevision;
            const current = proof ? useTaskStore.getState()._tasksById.get(proof.taskId) : undefined;
            if (proof && proof.adapter === getStorageAdapter() && current && input?.id === proof.taskId && input.taskRevision === proof.beforeRevision
                && taskRevisionOf(current) === proof.afterRevision) input.taskRevision = proof.afterRevision;
            return taskResult('completeUndo', await contract.undoTaskCompletion(input));
        });
    },

    taskFocus(id: string, focused: boolean, taskRevision = ''): string {
        return submit(async () => taskResult('taskFocus', await contract.setTaskFocus({ id, focused, taskRevision: taskRevision || undefined })));
    },
    projectFocus(id: string, focused: boolean, projectRevision = ''): string {
        return submit(async () => taskResult('projectFocus', await contract.setProjectFocus({ id, focused, projectRevision: projectRevision || undefined })));
    },

    createProject(title: string, areaId: string, requestId: string): string {
        return submit(async () => taskResult('createProject', await contract.createProject({ title, areaId: areaId || null, requestId })));
    },
    areaFilter(): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getAreaFilter());
        });
    },

    setAreaFilter(json: string): string {
        return submit(async () => taskResult('areaFilter', await contract.setAreaFilter(JSON.parse(json))));
    },

    search(json: string): string {
        return submit(async () => {
            requireSaved();
            const input = JSON.parse(json);
            return unwrap(await contract.searchTasks({ ...input, filters: input.filters ?? DEFAULT_GLOBAL_SEARCH_FILTERS }));
        });
    },

    saveSearch(json: string): string {
        return submit(async () => taskResult('saveSearch', await contract.saveSearch(JSON.parse(json))));
    },

    inboxStart(mode: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.startInboxProcessing({ mode: mode as 'guided' | 'quick', mergeSyncedChanges: true }));
        });
    },

    inboxStep(json: string): string {
        return submit(async () => {
            requireSaved();
            return unwrap(contract.getInboxProcessingStep(JSON.parse(json)));
        });
    },

    inboxCommit(json: string): string {
        return submit(async () => taskResult('inboxCommit', await contract.commitInboxProcessingStep(JSON.parse(json))));
    },

    inboxDecisionUndo(json: string): string {
        return submit(async () => taskResult('inboxDecisionUndo', await contract.undoInboxDecision(JSON.parse(json))));
    },

    inboxSkip(json: string): string {
        return submit(async () => taskResult('inboxSkip', await contract.skipInboxProcessingTask(JSON.parse(json))));
    },

    inboxEnd(sessionId: string): string {
        return submit(async () => {
            unwrap(contract.endInboxProcessing({ sessionId }));
            return {};
        });
    },

    backupDocumentInspectFile(handle: string, metadataJSON: string, format = 'json'): string {
        return submit(async () => inspectBackup(() => {
            try {
                const text = channelRead(handle);
                channelClose(handle);
                return text;
            } catch (error) {
                if (channelCode(error) === 'DATA_UTF8') return '';
                if (channelCode(error)) throw new Error('SAVE_FAILED: The selected file could not be read');
                throw error;
            }
        }, metadataJSON, format));
    },

    backupDocumentPrepareFile(sourceHandle: string, inputJSON: string, recoveryHandle: string, planHandle: string): string {
        return submit(async () => {
            const input = backupJson(inputJSON) as Parameters<typeof prepareNativeBackupDocument>[1];
            let text: string;
            let sourceBytes: number;
            try {
                text = channelRead(sourceHandle);
                sourceBytes = channelClose(sourceHandle).bytes;
            } catch (error) {
                if (channelCode(error) === 'DATA_UTF8') throw new Error('INVALID_INPUT: Backup file is not valid UTF-8');
                if (channelCode(error)) throw new Error('SAVE_FAILED: The selected file could not be read');
                throw error;
            }
            native().memProbe?.('prepare:read');
            if (input && typeof input === 'object' && input.admission && input.admission.sourceBytes !== sourceBytes) {
                throw new Error('INVALID_INPUT: Invalid backup document input');
            }
            const written = (write: () => void) => {
                try { write(); } catch (error) {
                    if (channelCode(error) === 'DATA_CAP') throw new Error('TOO_LARGE: The prepared backup exceeds the transfer limit');
                    if (channelCode(error)) throw new Error('SAVE_FAILED: The prepared backup could not be written');
                    throw error;
                }
            };

            const owned = { ...input, text };
            text = '';
            const result = await prepareNativeBackupDocument(backupAdapter(true), owned, {
                recovery: (recovery) => written(() => {
                    if (!recoveryHandle) throw new Error('INVALID_INPUT: Invalid backup document input');
                    channelWrite(recoveryHandle, recovery);
                }),
                plan: (part) => written(() => channelWrite(planHandle, part)),
            });
            native().memProbe?.('prepare:done');
            let plan: { bytes: number; sha256: string } | undefined;
            let recovery: { bytes: number; sha256: string } | null = null;
            written(() => {
                plan = channelClose(planHandle);
                if (result.recovery) recovery = channelClose(recoveryHandle);
            });

            return { plan: plan!, recovery, ...(result.undo === false ? { noUndo: buildNativeBackupNoUndoConfirmation(backupTranslate) } : {}) };
        });
    },

    backupDocumentCommit(referenceJSON: string, planJSON: string, snapshotName: string, budgetMs?: number): string {
        return submit(async () => {

            const before = getStorageTimeoutMs();
            if (typeof budgetMs === 'number' && budgetMs > 0 && !debugControl('no-commit-storage') && !debugControl('no-storage-budget')) setStorageTimeoutMs(budgetMs);
            const source = { take: () => {
                try {
                    const text = channelRead(planJSON);
                    channelClose(planJSON);
                    native().memProbe?.('commit:read');
                    return text;
                } catch (error) {
                    if (channelCode(error) === 'DATA_MISMATCH') throw new Error('INVALID_INPUT: Backup operation files do not match');
                    if (channelCode(error)) throw new Error('SAVE_FAILED: Backup plan could not be read');
                    throw error;
                }
            } };
            try {
                const presence = attachmentsHost?.getLocalAttachmentPresence;
                return await commitNativeBackupDocument(backupAdapter(), backupJson(referenceJSON) as Parameters<typeof commitNativeBackupDocument>[1], source, snapshotName,
                    presence ? { getLocalAttachmentPresence: (uri) => presence(uri) } : {});
            } finally {
                native().memProbe?.('commit:done');
                if (debugControl('no-activation-storage')) setStorageTimeoutMs(before);
                else if (typeof budgetMs === 'number' && budgetMs > 0) await sizeStorageTimeout(backupAdapter()).catch(() => undefined);
            }
        });
    },

    backupUndoHold(snapshotHandle: string, snapshotName: string): string {
        return submit(async () => {
            let text: string;
            try {
                text = channelRead(snapshotHandle);
                channelClose(snapshotHandle);
            } catch (error) {
                if (channelCode(error)) throw new Error('SAVE_FAILED: The recovery snapshot could not be read');
                throw error;
            }
            return { held: holdNativeBackupUndoAttachments(text, snapshotName) };
        });
    },

    sessionRestoreRead(): string {
        return submit(async () => ({ route: parseRestorableLastRoute(await keyValue.get(LAST_ROUTE_STORAGE_KEY), Date.now()) }));
    },

    sessionRestoreWrite(pathname: string, paramsJSON: string, ageMs = 0): string {
        return submit(async () => {
            
            const params = JSON.parse(paramsJSON || '{}') as Record<string, unknown>;
            const text = buildLastRouteSnapshot(pathname, params, null, Date.now() - Math.max(0, Number(ageMs) || 0));
            if (text !== null) await keyValue.set(LAST_ROUTE_STORAGE_KEY, text);
            return { stored: text !== null };
        });
    },
    backupDocumentResultModel(replyJSON: string): string {
        return submit(async () => buildNativeBackupDocumentResult(backupJson(replyJSON) as Parameters<typeof buildNativeBackupDocumentResult>[0], backupTranslate));
    },

    backupDocumentFailureModel(operation: string, error: string, limitMb: number): string {
        return submit(async () => buildNativeBackupDocumentFailure(String(operation), String(error), backupTranslate, Number(limitMb) || 0));
    },

    backupLibraryBytes(): string {
        return submit(async () => ({ bytes: await backupAdapter().libraryBytes() }));
    },

    backupSnapshotRestoreModel(snapshotName: string, mode = 'undo'): string {
        return submit(async () => {
            if (mode !== 'undo' && mode !== 'restore') throw new Error('INVALID_INPUT: Invalid backup document input');
            return buildNativeBackupSnapshotRestoreConfirmation(snapshotName, backupTranslate, mode === 'undo');
        });
    },

    logShare(): string {
        return submit(async () => {
            
            return { path: await diagnosticsLog.serialize(() => diagnosticsLog.ensurePath()) };
        });
    },

    logClear(): string {
        return submit(async () => {
            await diagnosticsLog.clear();
            return {};
        });
    },

    menuRead(name: string, json: string): string {
        return submit(async () => {

            if (name !== 'more') requireSaved();
            if (name === 'projectCalendarReferenceOptions') return unwrap(await contract.getProjectCalendarReferenceOptions(JSON.parse(json)));
            const read = MENU_READS[name];
            if (!read) throw new Error(`INVALID_INPUT: no menu read ${name}`);
            return unwrap(read(JSON.parse(json) as never));
        });
    },

    syncStart(appState: string): string {
        return submit(async () => {
            const state = requireSync().start(appState);

            void nativeCalendar?.startPush();
            return state;
        });
    },

    calendarPushSnapshot(): string {
        return submit(async () => ({ token: !nativeCalendar ? null : nativeCalendar.snapshot() }));
    },

    calendarPushBackground(token: string): string {
        return submit(async () => {
            if (!nativeCalendar || typeof token !== 'string') return { outcome: 'unavailable' };
            let limit: ReturnType<typeof setTimeout> | undefined;
            const outcome = await Promise.race([nativeCalendar.pushChanged(token),
                new Promise<'timeout'>((done) => { limit = setTimeout(() => done('timeout'), CALENDAR_BACKGROUND_PUSH_MS); })]).finally(() => clearTimeout(limit));
            return { outcome };
        });
    },

    syncAppState(appState: string): string {
        return submit(async () => {
            return requireSync().appState(appState);
        });
    },

    syncNetwork(json: string): string {
        return submit(async () => {
            const next = JSON.parse(json) as { isConnected?: unknown; isInternetReachable?: unknown };
            networkState = {
                isConnected: typeof next.isConnected === 'boolean' ? next.isConnected : null,
                isInternetReachable: typeof next.isInternetReachable === 'boolean' ? next.isInternetReachable : null,
            };
            return requireSync().network(networkState);
        });
    },

    archiveRetention(editorOpen: boolean): string {
        return submit(async () => {
            const selectedBackend = editorOpen ? 'off' : await Promise.resolve().then(() => requireSync().selectedBackend())
                .then((backend): string | null => backend, () => null);
            return unwrap(await contract.runArchiveRetention({ editorOpen, selectedBackend }));
        });
    },

    syncState(): string {
        return submit(async () => requireSync().state());
    },

    backgroundSync(trigger: string, stored: number, deadlineMs: number): string {
        return submit(async () => {
            if (trigger !== 'scheduled' && trigger !== 'capture') throw new Error(`INVALID_INPUT: no background sync trigger ${trigger}`);
            const count = (value: number) => (Number.isInteger(value) && value > 0 ? value : 0);
            return requireSync().backgroundSync(trigger, count(stored), count(deadlineMs));
        });
    },

    pullSync(): string {
        return submit(async () => requireSync().pullSync());
    },

    ingest(requestId: string): string {
        return submit(async () => taskResult('ingest', await contract.ingestPendingCaptures({ requestId, queue: pendingCaptureQueue, lastApplied: lastAppliedRecord,
            onTextCaptureSaved: enrichAndroidCaptureTitle })));
    },

    contextAutomation(json: string): string {
        return submit(async () => {
            const { notification } = unwrap(contract.runContextAutomation(JSON.parse(json)));
            if (!notification) return { notification: null };
            return { notification: { ...buildImmediateNotificationDetails(notification.title, notification.message, notification.data), channelName: REMINDER_NOTIFICATION_CHANNEL_NAME } };
        });
    },

    remindersStart(): string {
        return submit(async () => requireReminders().start());
    },

    appSearchStart(): string {
        return submit(async () => { void nativeAppSearch?.start(); return { started: Boolean(nativeAppSearch) }; });
    },

    appSearchApply(): string {
        return submit(async () => { await nativeAppSearch?.apply(); return { applied: Boolean(nativeAppSearch) }; });
    },

    appSearchIds(): string {
        return submit(async () => ({ ids: nativeAppSearch ? await nativeAppSearch.ids() : [] }));
    },

    remindersCycle(mode: string, key: string): string {
        return submit(async () => (mode === 'fired' && key ? requireReminders().fired(key)
            : mode === 'background' && (key === 'capture' || key === 'sync') ? requireReminders().background(key)
            : requireReminders().cycle(mode === 'rebuild')));
    },

    reminderDone(requestId: string, taskId: string): string {
        return submit(async () => taskResult('reminderDone', await contract.completeReminderTask({ requestId, taskId })));
    },

    reminderSnooze(json: string): string {
        return submit(async () => {
            const result = await contract.snoozeReminder(JSON.parse(json));
            if (result.ok) await requireReminders().snooze(result.value);
            return taskResult('reminderSnooze', result);
        });
    },
    logLinkHandoff(outcome: string, surface: string, scheme = 'upnote'): string {
        return submit(async () => {
            if (!['opened', 'failed'].includes(outcome) || !['markdown', 'attachment'].includes(surface)
                || !['upnote', 'obsidian'].includes(scheme)) return {};
            const meta = { scope: 'links', force: true, context: { outcome, surface, scheme,
            } };
            const noteApp = scheme === 'upnote' ? 'UpNote' : 'Obsidian';
            if (outcome === 'failed') logWarn(`Native ${noteApp} handoff failed`, meta);
            else logInfo(`Native ${noteApp} handoff accepted`, meta);
            return {};
        });
    },
    logLine(message: string, contextJson: string): string {
        return submit(async () => {
            try {
                logInfo(message, { scope: 'native-android', context: JSON.parse(contextJson) as Record<string, string> });
            } catch {                                                    }
            return {};
        });
    },

    pruneReceipts(): string {
        return submit(async () => ({ pruned: await withHostConnection(() => pruneNativeRequestReceipts(sqlite)) }));
    },

    calendarRequest(name: string, json: string): string {
        return submit(async () => {
            requireSaved();
            const request = CALENDAR_REQUESTS[name];
            if (!request) throw new Error(`INVALID_INPUT: no calendar request ${name}`);
            return unwrap(await request(JSON.parse(json) as never));
        });
    },

    attachmentRequest(name: string, json: string): string {
        return submit(async () => {
            requireSaved();
            const request = ATTACHMENT_REQUESTS[name];
            if (!request) throw new Error(`INVALID_INPUT: no attachment request ${name}`);
            const input = JSON.parse(json) as never;
            const answer = unwrap(await request(input));
            return answer;
        });
    },

    cancel(idText: string): null {
        (globalThis.__cancelHostCalls as (message: string) => void)('The host operation timed out');
        pending.get(Number(idText))?.controller.abort(Object.assign(new Error('The host operation timed out'), { name: 'AbortError' }));
        return null;
    },

    menuCommand(name: string, json: string): string {
        return submit(async () => {
            const command = MENU_COMMANDS[name as MenuCommand];
            if (!command) throw new Error(`INVALID_INPUT: no menu command ${name}`);
            return taskResult(name as MenuCommand, await command(JSON.parse(json) as never));
        });
    },
};

if (globalThis.__mindwtrIntlCheck === true) {
    try { runIntlCheck(); } catch (error) { native().log(`Native Android intl check failed: ${error instanceof Error ? error.message : String(error)}`); }
}

native().trace?.('');
