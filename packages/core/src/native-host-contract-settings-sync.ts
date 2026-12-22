import { getDocsGuideUrl } from './docs-guidance';
import { createDateFormatter } from './date';
import type { Language } from './i18n';
import type { SyncConfigurationPort } from './sync-configuration-transaction';
import { NATIVE_HOST_CONTRACT_VERSION, type NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord, isText } from './native-host-contract-menu-views';
import { createNativeRequestReceipts, runStoreWrite, settleWrite } from './native-request-receipts';
import { NativeAttachmentCleanupUnconfirmedError } from './native-attachment-cleanup';
import { formatRecoverySnapshotLabel } from './recovery-snapshot-names';
import { useTaskStore } from './store';
import { isSyncEncryptionCleanupDeferredError } from './sync-encryption-service';
import type { SyncEncryptionState, SyncEncryptionStatus, SyncEncryptionTransitionKind, SyncEncryptionTransitionProgress } from './sync-encryption';
import {
    createSyncEncryptionCard,
    getSyncEncryptionCardMessages,
    isSyncEncryptionUpgradeAvailable,
    type SyncEncryptionCard,
    type SyncEncryptionCardFlow,
    type SyncEncryptionCardHost,
    type SyncEncryptionPassphraseField,
} from './sync-encryption-card';
import {
    buildSyncConflictLines,
    buildSyncHistoryLines,
    buildSyncPreferenceRows,
    buildSyncPreferencesUpdate,
    createSyncSettingsTranslator,
    formatSyncClockSkew,
    redactSyncText,
    getSyncBackendCurrentLabel,
    getSyncBackendGroups,
    getSyncBackendOptionLabel,
    getSyncBackendOptions,
    getSyncFailureMessage,
    getSyncFolderLabel,
    getSyncLastErrorText,
    getSyncLastStatusLine,
    getSyncLastStatusSummary,
    getSyncPreferenceValues,
    getSyncSelfHostedFormState,
    isSyncBackendOptionSelected,
    resolveSyncBackendSelection,
    SYNC_PREFERENCE_KEYS,
    type SyncPreferenceKey,
    type SyncSettingsBackendOption,
} from './sync-settings-model';
import {
    createSyncSettingsTransport,
    type SyncSettingsCancel,
    type SyncSettingsSelfHostedFields,
    type SyncSettingsToast,
    type SyncSettingsTransport,
    type SyncSettingsTransportHost,
    type SyncSettingsTransportParams,
    SyncSettingsWriteError,
} from './sync-settings-transport';
import { isValidCloudSyncToken } from './cloud';
import {
    CLOUD_ALLOW_INSECURE_HTTP_KEY,
    CLOUD_PROVIDER_KEY,
    CLOUD_TOKEN_KEY,
    CLOUD_URL_KEY,
    SYNC_BACKEND_KEY,
    SYNC_PATH_BOOKMARK_KEY,
    SYNC_PATH_KEY,
} from './sync-storage-keys';
import { deterministicHash128Hex, generateUUID } from './uuid';
import type { ActivationMissingAttachment } from './sync-run-ports';
import { formatActivationMissingAttachments } from './unreachable-attachments';

type Translate = (key: string) => string;

export type NativeSyncSettingsHost = {
    beforeActivation?: SyncConfigurationPort['beforeActivation'];
    platform: {
        os: 'android' | 'ios';

    };

    storage: SyncSettingsTransportHost['storage'];

    secrets: SyncSettingsTransportHost['secrets'];

    performSync: SyncSettingsTransportHost['performSync'];

    answersMissingFilesQuestion?: boolean;
    defersMissingFilesQuestion?: boolean;
    clearSyncConfigCache(): void;

    reconcileBackgroundSync(): Promise<unknown>;
    encryption: {

        getStatus(): Promise<SyncEncryptionStatus>;
        getIncompleteTransition(): Promise<SyncEncryptionTransitionKind | null>;

        isBackendPending(): Promise<boolean>;

        transitions?: Pick<SyncEncryptionCardHost, 'enable' | 'upgrade' | 'change' | 'disable' | 'provide' | 'decline' | 'abandon' | 'recheck' | 'randomBytes'>;
    };

    log: { info(message: string, context: { scope: string; extra: Record<string, string>; force?: boolean }): unknown; error(error: unknown): void };
    addBreadcrumb?(message: string): void;

    pickSyncFolder?(): Promise<{ uri: string; bookmark?: string | null } | null>;

    reportEncryptionProgress?(progress: SyncEncryptionTransitionProgress): void;

    listRecoverySnapshots?(): Promise<string[]>;
};

export const NATIVE_SYNC_SETTINGS_UNJOURNALED_COMMANDS = [
    'openSyncSettings',
    'closeSyncSettings',
    'selectSyncBackend',
    'saveSyncBackend',
    'syncNow',
    'testSyncConnection',
    'pickSyncFolder',
    'runSyncEncryptionAction',
    'answerSyncMissingFiles',
] as const;

export type NativeSyncSettingsSettlement = { pending: boolean; uncertain: boolean };

export type SyncSettingsDeps = {
    registerRetirementStatus?: (read: () => NativeSyncSettingsSettlement) => void;
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    t: () => Translate;
    language: () => Language;

    systemLocale: () => string | null;
    dataRevision: () => string;
    requestIdPattern: RegExp;
    host: () => NativeSyncSettingsHost | null;
};

export type NativeSyncToast = { title: string; message: string; tone: SyncSettingsToast['tone']; durationMs: number | null };

export type NativeSyncAction = { label: string; description: string | null; enabled: boolean; tinted: boolean; busy: boolean };

export type NativeSyncLastSyncCard = {
    title: string;
    status: string;

    lines: string[];

    error: string | null;

    history: { closed: string; open: string; entries: string[] } | null;
};

type NativeTextField = { label: string; placeholder: string | null; value: string };

export type NativeSyncPanel =
    | {
        kind: 'selfhosted';
        url: NativeTextField & { hints: string[]; invalid: string | null };
        allowInsecureHttp: { label: string; hint: string; value: boolean };
        token: { label: string; placeholder: string; mask: string; hint: string; invalid: string | null };
        save: NativeSyncAction;
        syncNow: NativeSyncAction;
        test: NativeSyncAction;
        lastSync: NativeSyncLastSyncCard;
    }
    | {
        kind: 'file';
        help: { title: string; text: string; tip: string };
        title: string;
        folder: { label: string; value: string; select: NativeSyncAction };
        syncNow: NativeSyncAction;

        lastSync: NativeSyncLastSyncCard;
    };

export type NativeSyncEncryptionSubmitFlow = Exclude<SyncEncryptionCardFlow, 'none'> | 'upgrade-trusted-local';

export type NativeSyncEncryptionAction =
    | { type: 'open'; flow: Exclude<SyncEncryptionCardFlow, 'none'> }
    | { type: 'submit'; flow: NativeSyncEncryptionSubmitFlow }
    | { type: 'cancel' }
    | { type: 'generate' }
    | { type: 'reveal' }
    | { type: 'decline' }
    | { type: 'retry' }
    | { type: 'recheck' };

export type NativeSyncEncryptionRow =
    | { kind: 'text'; text: string; tone: 'label' | 'description' | 'warning' | 'danger' }

    | { kind: 'field'; field: SyncEncryptionPassphraseField; label: string; secure: boolean; maxLength: number; tooLong: string }
    | { kind: 'reveal'; label: string; revealed: boolean; action: NativeSyncEncryptionAction }
    | { kind: 'action'; label: string; action: NativeSyncEncryptionAction; enabled: boolean; busy: boolean };

export type NativeSyncEncryptionCard = {
    title: string;
    guide: { title: string; description: string; url: string } | null;
    rows: NativeSyncEncryptionRow[];
};

export type NativeSyncSettings = {
    version: typeof NATIVE_HOST_CONTRACT_VERSION;
    revision: string;

    configRevision: string;
    title: string;

    backend: {
        title: string;
        current: string;
        hint: string;

        options: { option: SyncSettingsBackendOption; label: string; selected: boolean }[];
        group: { title: string; description: string } | null;
    };
    guide: { title: string; description: string; url: string };
    off: { title: string; description: string } | null;
    panel: NativeSyncPanel | null;

    encryption: NativeSyncEncryptionCard | null;
    preferences: { title: string; description: string; rows: { key: SyncPreferenceKey; label: string; value: boolean }[] };
    recoverySnapshots: {
        title: string; description: string; empty: string; snapshots: string[];

        rows: { name: string; label: string; accessibilityLabel: string; accessibilityHint: string }[];
        restoreLabel: string; loading: string; enabled: boolean;
    };

    disclosure: { closed: string; open: string };
    busy: { syncing: boolean; testing: boolean;  encryption: boolean };

    missingFiles: NativeSyncMissingFilesPrompt | null;
};

export type NativeSyncMissingFilesPrompt = { questionId: string; title: string; message: string; continueLabel: string; cancelLabel: string };

export type NativeSyncSelfHostedFields = { url: string; token: string | null; allowInsecureHttp: boolean };
export type NativeSyncCommandResult = { toasts: NativeSyncToast[] };

type Screen = {
    host: NativeSyncSettingsHost;
    transport: SyncSettingsTransport;
    card: SyncEncryptionCard | null;
    cardCancels: (() => void)[];

    edgeRefresh: (() => void) | null;
    lastBusy: boolean;
    lastBackend: string;
    effectsQueued: boolean;

    opening: boolean;
    snapshots: string[];
    cancels: (() => void)[];
    pending: Set<Promise<unknown>>;
    generation: number;
    configRevision: string;
    retirementUncertain: boolean;
    unsubscribe: () => void;

    question: { id: string; files: ActivationMissingAttachment[]; answer: (accepted: boolean) => void; deferred?: true } | null;
};

const MISSING_FILES_COMMAND_BUDGET_MS = 28 * 60 * 1000;

const MONTH_FIRST_LOCALE = /^en(?:[-_]US)?$/i;

const TO_LOCALE_STRING_OPTIONS: Intl.DateTimeFormatOptions = {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
};
const PASSWORD_DOTS = '••••••••';
const PASSPHRASE_FIELDS = new Set<string>(['current', 'next', 'confirm']);
const FLOWS = new Set<string>(['enable', 'change', 'disable', 'unlock', 'abandon', 'upgrade']);
const SUBMIT_FLOWS = new Set<string>(['enable', 'change', 'disable', 'unlock', 'abandon', 'upgrade', 'upgrade-trusted-local']);

export const SYNC_ENCRYPTION_PASSPHRASE_MAX_LENGTH = 1000;

const fingerprint = (value: unknown): string => deterministicHash128Hex(JSON.stringify(value));

const secretPrint = (secret: string | null | undefined) => (secret === null || secret === undefined ? null : fingerprint(['secret', secret]));

const CONFIGURATION_KEYS = [
    SYNC_BACKEND_KEY,
    SYNC_PATH_KEY,
    SYNC_PATH_BOOKMARK_KEY,
    CLOUD_PROVIDER_KEY,
    CLOUD_URL_KEY,
    CLOUD_ALLOW_INSECURE_HTTP_KEY,
];

const readConfigRevision = async (host: NativeSyncSettingsHost): Promise<string> => {
    const token = await host.secrets.get(CLOUD_TOKEN_KEY);
    const entries = await host.storage.multiGet(CONFIGURATION_KEYS);
    return fingerprint([entries, secretPrint(token)]);
};

const fieldsPrint = (fields: NativeSyncSelfHostedFields | null) => fields && { ...fields, token: secretPrint(fields.token) };

const readSelfHostedFields = (value: unknown): NativeSyncSelfHostedFields | null => (
    isObjectRecord(value) && Object.keys(value).every((key) => ['url', 'token', 'allowInsecureHttp'].includes(key))
        && isText(value.url, 2000) && (value.token === null || isText(value.token, 2000)) && typeof value.allowInsecureHttp === 'boolean'
        ? value as NativeSyncSelfHostedFields
        : null
);

export function createSyncSettingsMethods(deps: SyncSettingsDeps) {
    const durableSave = async (): Promise<NativeHostResult<null>> => {
        try {
            if (useTaskStore.getState().persistenceFailure) await useTaskStore.getState().retryPersistence();
        } catch (error) {
            if (error instanceof NativeAttachmentCleanupUnconfirmedError) throw error;
            return fail('SAVE_FAILED', error instanceof Error ? error.message : String(error));
        }
        return deps.save();
    };
    const receipts = createNativeRequestReceipts({ save: durableSave });
    const toasts: NativeSyncToast[] = [];
    let screen: Screen | null = null;
    const closedRetirementScreens = new Set<Screen>();

    const takeToasts = (): NativeSyncToast[] => toasts.splice(0, toasts.length);

    const logError = (host: NativeSyncSettingsHost, error: unknown) => {
        host.log.error(screen?.host === host
            ? screen.transport.redactError(error)
            : new Error(redactSyncText(error instanceof Error ? error.message : String(error))));
    };

    const params = (host: NativeSyncSettingsHost): SyncSettingsTransportParams => {
        const t = deps.t();
        const tr = createSyncSettingsTranslator(t);
        const settings = useTaskStore.getState().settings;

        const push = (toast: SyncSettingsToast) => {
            toasts.push({ title: toast.title, message: toast.message, tone: toast.tone, durationMs: toast.durationMs ?? null });
        };
        return {
            getSyncFailureToastMessage: (error) => getSyncFailureMessage(error, t),
            lastSyncStats: settings.lastSyncStats ?? null,
            lastSyncStatus: settings.lastSyncStatus,
            tr,
            resetSyncStatusForBackendSwitch: () => {
                useTaskStore.getState().updateSettings({
                    lastSyncStatus: 'idle',
                    lastSyncError: undefined,
                }).catch((error) => logError(host, error));
            },
            showSettingsErrorToast: (title, message, durationMs = 4200) => push({ title, message, tone: 'error', durationMs }),
            showSettingsWarning: (title, message, durationMs = 4200) => push({ title, message, tone: 'warning', durationMs }),
            showToast: push,
            t,

            ...(host.answersMissingFilesQuestion ? { confirmActivationWithoutFiles: (files: ActivationMissingAttachment[]) => new Promise<boolean>((resolve) => {
                logMissingFilesAsked(host, files.length);
                const current = screen;
                if (!current || current.host !== host) {
                    resolve(false);
                    return;
                }
                current.question?.answer(false);
                const id = generateUUID();
                const startedAt = Math.min(Date.now(), ...[...running.values()].map((action) => action.startedAt));
                const timer = setTimeout(() => current.question?.id === id && current.question.answer(false),
                    Math.max(0, startedAt + MISSING_FILES_COMMAND_BUDGET_MS - Date.now()));
                current.question = {
                    id,
                    files,
                    answer: (accepted) => {
                        clearTimeout(timer);
                        if (current.question?.id === id) current.question = null;
                        current.generation += 1;
                        resolve(accepted);
                    },
                };
                current.generation += 1;
            }) } : {}),
            ...(host.defersMissingFilesQuestion ? {
                confirmActivationWithoutFiles: async (files: ActivationMissingAttachment[]) => {
                    logMissingFilesAsked(host, files.length);
                    const current = screen;
                    if (!current || current.host !== host) return false;
                    const id = generateUUID();
                    current.question = {
                        id,
                        files,
                        deferred: true,
                        answer: () => {
                            if (current.question?.id === id) current.question = null;
                            current.generation += 1;
                        },
                    };
                    current.generation += 1;
                    return false;
                },
            } : {}),
        };
    };

    const logMissingFilesAsked = (host: NativeSyncSettingsHost, count: number) => {
        Promise.resolve().then(() => host.log.info('Sync activation asked to continue without attachment files', {
            scope: 'native-sync', force: true, extra: { releaseCheck: 'v1.4.0/sync-missing-files-asked', count: String(count) },
        })).catch(() => undefined);
    };

    const logPlaintextLocationChoice = (host: NativeSyncSettingsHost, choice: 'encrypt' | 'turn-off', after: SyncEncryptionState | null) => {
        Promise.resolve().then(() => host.log.info('Plaintext sync location choice ran', {
            scope: 'native-sync', force: true,
            extra: { releaseCheck: 'v1.4.0/sync-switch-encryption-choice', outcome: choice, stateAfter: after ?? 'unavailable' },
        })).catch(() => undefined);
    };

    const missingFilesPrompt = (question: NonNullable<Screen['question']>): NativeSyncMissingFilesPrompt => {
        const t = deps.t();
        const tr = createSyncSettingsTranslator(t);
        return {
            questionId: question.id,
            title: tr('settings.syncMissingFilesTitle'),
            message: tr('settings.syncMissingFilesBody', {
                files: formatActivationMissingAttachments(question.files, (count) => tr('settings.syncMissingFilesMore', { count })),
            }),
            continueLabel: tr('settings.syncMissingFilesContinue'),
            cancelLabel: t('common.cancel'),
        };
    };

    const unavailable = (what: string) => async (): Promise<never> => {
        throw new Error(`${what} is not available on this host yet`);
    };

    const createTransport = (host: NativeSyncSettingsHost, uncertain: () => void) => createSyncSettingsTransport({
        ...(host.beforeActivation ? { beforeActivation: host.beforeActivation } : {}),
        params: () => params(host),
        storage: host.storage,
        secrets: host.secrets,
        platform: { os: () => host.platform.os },
        logInfo: (message, context) => host.log.info(message, context),
        logSettingsError: (error) => { uncertain(); host.log.error(error); },
        performSync: (syncPathOverride, options) => host.performSync(syncPathOverride, options),
        clearSyncConfigCache: () => host.clearSyncConfigCache(),
        reconcileBackgroundSync: () => host.reconcileBackgroundSync(),
        pickSyncFolder: async () => {
            if (!host.pickSyncFolder) throw new Error('The folder picker is not available on this host yet');
            const picked = await host.pickSyncFolder();
            return picked ? { __fileUri: picked.uri, __fileBookmark: picked.bookmark ?? undefined } : null;
        },
        encryption: { getStatus: () => host.encryption.getStatus(), getIncompleteTransition: () => host.encryption.getIncompleteTransition() },
        core: host.addBreadcrumb ? { addBreadcrumb: (message) => host.addBreadcrumb?.(message) } : undefined,
    });

    const createCard = (current: Screen): SyncEncryptionCard => {
        const { host } = current;
        const transitions = host.encryption.transitions;
        const missing = unavailable('Sync encryption');
        const reported = <T extends { onProgress?: (progress: SyncEncryptionTransitionProgress) => void }>(options: T): T => ({
            ...options,
            onProgress: (progress: SyncEncryptionTransitionProgress) => {
                options.onProgress?.(progress);
                try {
                    host.reportEncryptionProgress?.({ phase: progress.phase, completed: progress.completed, total: progress.total });
                } catch { }
            },
        });
        return createSyncEncryptionCard({
            getStatus: () => host.encryption.getStatus(),
            isBackendPending: () => host.encryption.isBackendPending(),
            enable: transitions ? (passphrase, options) => transitions.enable(passphrase, reported(options)) : missing,
            upgrade: transitions ? (passphrase, options) => transitions.upgrade(passphrase, reported(options)) : missing,
            change: transitions ? (current, next, options) => transitions.change(current, next, reported(options)) : missing,
            disable: transitions ? (options) => transitions.disable(reported(options)) : missing,
            provide: transitions ? (passphrase) => transitions.provide(passphrase) : missing,
            decline: transitions ? () => transitions.decline() : missing,
            abandon: transitions ? () => transitions.abandon() : missing,
            recheck: transitions ? () => transitions.recheck() : missing,
            isCleanupDeferredError: (error): error is Error & { cleanupKind?: string; outcome?: unknown } => isSyncEncryptionCleanupDeferredError(error),
            randomBytes: (length) => {
                if (!transitions) throw new Error('Sync encryption is not available on this host yet');
                return transitions.randomBytes(length);
            },

            appData: () => null,
            logSettingsError: (error) => { current.retirementUncertain = true; host.log.error(current.transport.redactError(error)); },
        });
    };

    const track = (current: Screen, promise: Promise<unknown>) => {
        current.pending.add(promise);
        void promise.then(
            () => { current.pending.delete(promise); },
            () => { current.retirementUncertain = true; current.pending.delete(promise); },
        );
    };

    const settle = async (current: Screen) => {
        while (current.pending.size > 0) await Promise.allSettled(Array.from(current.pending));
    };

    const startRead = (current: Screen, read: SyncSettingsCancel | ((() => void) & { done: Promise<void> })) => {
        current.cancels.push(read);
        track(current, read.done);
    };

    const syncCard = (current: Screen) => {
        const state = current.transport.getState();
        const selection = resolveSyncBackendSelection({
            syncBackend: state.syncBackend,
        });
        const busy = state.isSyncing || state.isTestingConnection;
        if (!selection.isEncryptionCapableBackend) {
            if (current.card) {
                for (const cancel of current.cardCancels.splice(0)) cancel();
                current.card = null;
                current.edgeRefresh = null;
            }
            current.lastBusy = busy;
            return;
        }
        if (!current.card) {
            current.card = createCard(current);
            current.card.subscribe(() => { current.generation += 1; });
            const read = current.card.refresh();
            current.cardCancels.push(read);
            track(current, read.done);
            current.lastBusy = busy;
            return;
        }
        if (busy !== current.lastBusy) {
            current.edgeRefresh?.();
            current.edgeRefresh = null;
        }
        if (current.lastBusy && !busy) {
            const read = current.card.refresh();
            current.cardCancels.push(read);
            current.edgeRefresh = read;
            track(current, read.done);
        }
        current.lastBusy = busy;
    };

    const openScreen = async (host: NativeSyncSettingsHost): Promise<Screen> => {
        closeScreen();
        const transport = createTransport(host, () => { current.retirementUncertain = true; });
        const current: Screen = {
            host, transport, card: null, cardCancels: [], edgeRefresh: null, lastBusy: false, lastBackend: 'off', effectsQueued: false, opening: true,
            snapshots: [], cancels: [], pending: new Set(), generation: 0, configRevision: '', retirementUncertain: false, unsubscribe: () => undefined,
            question: null,
        };
        screen = current;

        current.unsubscribe = transport.subscribe(() => {
            current.generation += 1;
            if (current.effectsQueued) return;
            current.effectsQueued = true;
            track(current, Promise.resolve().then(() => {
                current.effectsQueued = false;
                if (screen !== current) return;
                syncCard(current);
                const { syncBackend } = transport.getState();

                current.lastBackend = syncBackend;
            }));
        });
        startRead(current, transport.load());
        if (host.listRecoverySnapshots) {
            track(current, host.listRecoverySnapshots()
                .then((names) => { current.snapshots = names; })
                .catch((error) => { current.retirementUncertain = true; host.log.error(transport.redactError(error)); }));
        }
        await settle(current);
        current.configRevision = await readConfigRevision(host).catch(() => { current.retirementUncertain = true; return ''; });
        current.opening = false;
        return current;
    };

    function closeScreen() {
        if (!screen) return;
        screen.question?.answer(false);
        if (deps.registerRetirementStatus) closedRetirementScreens.add(screen);
        screen.unsubscribe();
        for (const cancel of [...screen.cancels, ...screen.cardCancels]) cancel();
        screen.card?.closeFlow();
        screen = null;
    }

    const formatDateTime = (iso: string): string => {

        const locale = deps.systemLocale();
        const date = new Date(iso);
        if (typeof Intl === 'object' && typeof Intl.DateTimeFormat === 'function' && !Number.isNaN(date.getTime())) {
            try {
                return new Intl.DateTimeFormat(locale ?? undefined, TO_LOCALE_STRING_OPTIONS).format(date);
            } catch {

            }
        }
        const monthFirst = !locale || MONTH_FIRST_LOCALE.test(locale);
        return createDateFormatter({ language: 'en', dateFormat: 'system' })(iso, monthFirst ? 'M/d/yyyy, h:mm:ss a' : 'd/M/yyyy, HH:mm:ss');
    };

    const lastSyncCard = (t: Translate, redact: (text: string) => string): NativeSyncLastSyncCard => {
        const state = useTaskStore.getState();
        const settings = state.settings;
        const summary = getSyncLastStatusSummary(settings);
        const conflictLines = buildSyncConflictLines(summary.lastSyncStats, {
            tasks: state._allTasks,
            projects: state._allProjects,
            sections: state._allSections,
            areas: state._allAreas,
            people: state._allPeople,
        }, t);
        const lines: string[] = [];
        if (summary.showLastSyncStats) {
            lines.push(`${t('settings.lastSyncConflicts')}: ${summary.conflictCount}`);
            if (summary.maxClockSkewMs > 0) lines.push(`${t('settings.lastSyncSkew')}: ${formatSyncClockSkew(summary.maxClockSkewMs)}`);
            if (summary.timestampAdjustments > 0) lines.push(`${t('settings.lastSyncAdjusted')}: ${summary.timestampAdjustments}`);
            lines.push(...conflictLines);
            if (conflictLines.length === 0 && summary.conflictIds.length > 0) {
                lines.push(`${t('settings.lastSyncConflictIds')}: ${summary.conflictIds.join(', ')}`);
            }
        }
        const error = getSyncLastErrorText(settings.lastSyncError, t, redact);
        const entries = buildSyncHistoryLines(settings.lastSyncHistory, t, formatDateTime, redact);
        const toggle = `${t('settings.syncHistory')} (${entries.length})`;
        return {
            title: t('settings.lastSync'),
            status: getSyncLastStatusLine(settings, t, formatDateTime),
            lines,
            error: settings.lastSyncStatus === 'error' && error ? error : null,
            history: entries.length > 0 ? { closed: `${toggle} ▸`, open: `${toggle} ▾`, entries } : null,
        };
    };

    const action = (label: string, description: string | null, enabled: boolean, tinted: boolean, busy = false): NativeSyncAction => (
        { label, description, enabled, tinted, busy }
    );

    type Draft = { url?: string; token?: string | null };

    const buildPanel = (current: Screen, draft: Draft): NativeSyncPanel | null => {
        const t = deps.t();
        const tr = createSyncSettingsTranslator(t);
        const host = current.host;
        const state = current.transport.getState();
        const { isSyncing, isTestingConnection } = state;
        if (state.syncBackend === 'file') {
            const hasPath = Boolean(state.syncPath);
            return {
                kind: 'file',
                help: {
                    title: tr('settings.syncMobile.howToSync'),
                    text: host.platform.os === 'ios' ? t('settings.fileSyncHowToIos') : t('settings.fileSyncHowToAndroid'),
                    tip: t('settings.fileSyncTip'),
                },
                title: t('settings.syncSettings'),
                folder: {
                    label: t('settings.syncFolderLocation'),
                    value: getSyncFolderLabel(state.syncPath, t) ?? '',
                    select: action(t('settings.selectFolder'), null, true, true),
                },
                syncNow: action(t('settings.syncNow'), t('settings.syncReadMergeFolder'), !isSyncing && hasPath, hasPath, isSyncing),
                lastSync: lastSyncCard(t, current.transport.redactText),
            };
        }
        if (state.syncBackend === 'cloud') {
            const url = draft.url ?? state.cloudUrl;
            const token = draft.token ?? state.cloudToken;
            const form = getSyncSelfHostedFormState(url, token, isValidCloudSyncToken);
            return {
                kind: 'selfhosted',
                url: {
                    label: t('settings.cloudUrl'),
                    placeholder: t('settings.cloudUrlPlaceholder'),
                    value: state.cloudUrl,
                    hints: [t('settings.cloudHint'), t('settings.cloudBaseUrlHint')],
                    invalid: form.urlError ? t('settings.invalidUrlHttp') : null,
                },
                allowInsecureHttp: { label: t('settings.allowInsecureHttp'), hint: t('settings.allowInsecureHttpHint'), value: state.cloudAllowInsecureHttp },
                token: {
                    label: t('settings.cloudToken'),
                    placeholder: PASSWORD_DOTS,
                    mask: '•'.repeat(state.cloudToken.length),
                    hint: t('settings.cloudTokenHint'),
                    invalid: form.tokenError ? t('settings.cloudTokenInvalid') : null,
                },
                save: action(t('settings.cloudSave'), t('settings.cloudUrl'), form.canUseActions, form.canUseActions),
                syncNow: action(t('settings.syncNow'), t('settings.syncReadMergeSelfHosted'), !isSyncing && form.canUseActions, form.canUseActions, isSyncing),
                test: action(
                    t('settings.testConnection'), t('settings.cloudTestHint'),
                    !isSyncing && !isTestingConnection && form.canUseActions, form.canUseActions, isTestingConnection,
                ),
                lastSync: lastSyncCard(t, current.transport.redactText),
            };
        }
        return null;
    };

    const canUpgrade = (current: Screen) => {
        const card = current.card?.getState();
        return card !== undefined && isSyncEncryptionUpgradeAvailable(card);
    };
    const buildEncryption = (current: Screen): NativeSyncEncryptionCard | null => {
        const card = current.card?.getState();
        if (!card) return null;
        const t = deps.t();
        const rows: NativeSyncEncryptionRow[] = [];
        const text = (value: string, tone: 'label' | 'description' | 'warning' | 'danger' = 'description') => rows.push({ kind: 'text', text: value, tone });
        const act = (label: string, target: NativeSyncEncryptionAction, disabled = false) => {
            rows.push({ kind: 'action', label, action: target, enabled: !(disabled || card.busy), busy: card.busy });
        };
        const field = (label: string, name: SyncEncryptionPassphraseField) => {
            rows.push({ kind: 'field', field: name, label, secure: !card.revealed,
                maxLength: SYNC_ENCRYPTION_PASSPHRASE_MAX_LENGTH, tooLong: t('settings.syncEncryptionPassphraseTooLong') });
        };
        const reveal = () => {
            rows.push({ kind: 'reveal', label: t('settings.syncEncryptionShowPassphrase'), revealed: card.revealed, action: { type: 'reveal' } });
        };
        const { errorMessage, reconciliationSummary, progressLabel, warningMessage } = getSyncEncryptionCardMessages(card, t);
        const error = () => {
            if (errorMessage) text(errorMessage, 'danger');
        };
        const generated = () => {
            if (card.generated) text(t('settings.syncEncryptionGeneratedHint'));
        };
        const enableFlow = (submitLabel: string) => {
            text(t('settings.syncEncryptionWarningLost'), 'warning');
            text(t('settings.syncEncryptionWarningDevices'), 'warning');
            if (card.pendingFirstSync) text(t('settings.syncEncryptionEnableBeforeFirstSyncHint'));
            field(t('settings.syncEncryptionPassphrase'), 'next');
            field(t('settings.syncEncryptionPassphraseConfirm'), 'confirm');
            error();
            reveal();
            act(t('settings.syncEncryptionGenerate'), { type: 'generate' });
            generated();
            act(submitLabel, { type: 'submit', flow: 'enable' }, !card.nextPassphrase || !card.confirmPassphrase);
            act(t('common.cancel'), { type: 'cancel' });
        };
        if (card.state === null) {
            if (!card.stateUnavailable) return null;
            text(t('settings.syncEncryptionStateUnavailable'), 'danger');
            act(t('settings.syncEncryptionRetry'), { type: 'retry' });
            return { title: t('settings.syncEncryption'), guide: null, rows };
        }
        if (card.state === 'off' && card.partlyEncrypted) {

            text(t('settings.syncEncryptionDesc'));
            text(t('settings.syncEncryptionPartlyEncrypted'), 'danger');
            act(t('settings.syncEncryptionRecheck'), { type: 'recheck' });
        } else if (card.state === 'off') {
            text(t('settings.syncEncryptionDesc'));
            if (card.flow === 'none') {
                act(t('settings.syncEncryptionEnable'), { type: 'open', flow: 'enable' });
            } else if (card.flow === 'enable') {
                enableFlow(t('settings.syncEncryptionEnable'));
            }
        }
        if (card.state === 'enabled' || card.state === 'remote-plaintext') {
            text(t('settings.syncEncryptionStatusOn'), 'label');
            text(card.state === 'remote-plaintext' ? t('settings.syncEncryptionRemotePlaintextDesc') : t('settings.syncEncryptionDesc'));
            if (card.flow === 'none') {

                if (card.state === 'enabled') act(t('settings.syncEncryptionChange'), { type: 'open', flow: 'change' });
                if (card.state === 'remote-plaintext') act(t('settings.syncEncryptionEncryptLocation'), { type: 'open', flow: 'enable' });
                act(t('settings.syncEncryptionDisable'), { type: 'open', flow: 'disable' });
            }
            if (card.state === 'remote-plaintext' && card.flow === 'enable') {
                enableFlow(t('settings.syncEncryptionEncryptLocation'));
            }
            if (card.flow === 'change') {
                field(t('settings.syncEncryptionCurrentPassphrase'), 'current');
                field(t('settings.syncEncryptionNewPassphrase'), 'next');
                field(t('settings.syncEncryptionPassphraseConfirm'), 'confirm');
                error();
                reveal();
                act(t('settings.syncEncryptionGenerate'), { type: 'generate' });
                generated();
                act(
                    t('settings.syncEncryptionChange'), { type: 'submit', flow: 'change' },
                    !card.currentPassphrase || !card.nextPassphrase || !card.confirmPassphrase,
                );
                act(t('common.cancel'), { type: 'cancel' });
            }
            if (card.flow === 'disable') {
                text(t(card.pendingFirstSync
                    ? 'settings.syncEncryptionDisableWarningNoBackend'
                    : 'settings.syncEncryptionDisableWarning'), 'warning');
                error();
                act(t('settings.syncEncryptionDisable'), { type: 'submit', flow: 'disable' });
                act(t('common.cancel'), { type: 'cancel' });
            }
        }
        if (card.state === 'remote-encrypted-no-key') {
            text(t('settings.syncEncryptionLockedTitle'), 'label');
            text(t('settings.syncEncryptionLockedDesc'));
            text(t('settings.syncEncryptionPausedDesc'));
            text(t('settings.syncEncryptionLockedRecheckHint'));
            if (card.flow === 'none') {
                act(t('settings.syncEncryptionUnlock'), { type: 'open', flow: 'unlock' });
            } else if (card.flow === 'unlock') {
                field(t('settings.syncEncryptionPassphrase'), 'current');
                error();
                reveal();
                act(t('settings.syncEncryptionUnlock'), { type: 'submit', flow: 'unlock' }, !card.currentPassphrase);
                act(t('settings.syncEncryptionDecline'), { type: 'decline' });
            }
        }
        if (card.flow === 'none' && canUpgrade(current)) {
            act(t('settings.syncEncryptionUpgrade'), { type: 'open', flow: 'upgrade' });
        }
        if (card.flow === 'upgrade') {
            text(t('settings.syncEncryptionUpgradeWarning'), 'warning');
            field(t('settings.syncEncryptionCurrentPassphrase'), 'current');
            error();
            if (reconciliationSummary) text(reconciliationSummary);
            reveal();
            act(t('settings.syncEncryptionUpgrade'), { type: 'submit', flow: 'upgrade' }, !card.currentPassphrase);
            if (card.upgradeReconciliation?.canPublishTrustedLocal) {
                text(t('settings.syncEncryptionUpgradeUseLocalWarning'), 'warning');
                act(t('settings.syncEncryptionUpgradeUseLocal'), { type: 'submit', flow: 'upgrade-trusted-local' }, !card.currentPassphrase);
            }
            act(t('common.cancel'), { type: 'cancel' });
        }
        if (card.flow === 'abandon') {
            text(t('settings.syncEncryptionAbandonWarning'), 'warning');
            error();
            act(t('settings.syncEncryptionAbandon'), { type: 'submit', flow: 'abandon' });
            act(t('common.cancel'), { type: 'cancel' });
        }
        if (progressLabel) text(progressLabel);
        if (warningMessage) text(warningMessage, 'warning');

        if (card.flow === 'none') error();

        if (card.flow !== 'abandon' && card.incompleteTransition) act(t('settings.syncEncryptionAbandon'), { type: 'open', flow: 'abandon' });
        return {
            title: t('settings.syncEncryption'),
            guide: {
                title: t('settings.syncEncryptionGuideTitle'),
                description: t('settings.syncEncryptionGuideDesc'),
                url: getDocsGuideUrl('data-sync/', 'sync-encryption'),
            },
            rows,
        };
    };

    const buildView = (current: Screen, draft: Draft): NativeSyncSettings => {
        const t = deps.t();
        const tr = createSyncSettingsTranslator(t);
        const state = current.transport.getState();
        const selection = resolveSyncBackendSelection({ syncBackend: state.syncBackend });
        const groups = getSyncBackendGroups({ t });
        const selected = (option: SyncSettingsBackendOption) => isSyncBackendOptionSelected(option, state.syncBackend, selection);
        const group = groups.find((entry) => entry.options.some(selected));
        const settings = useTaskStore.getState().settings;
        const card = current.card?.getState();
        return {
            version: NATIVE_HOST_CONTRACT_VERSION,
            revision: `${deps.dataRevision()}:${deps.language()}:${deps.systemLocale() ?? ''}:${current.generation}`,
            configRevision: current.configRevision,
            title: t('settings.sync'),
            backend: {
                title: t('settings.syncBackend'),
                current: getSyncBackendCurrentLabel(state.syncBackend, t),
                hint: t('settings.syncBackendChoiceHint'),
                options: getSyncBackendOptions(groups).map((option) => ({ option, label: getSyncBackendOptionLabel(option, t), selected: selected(option) })),
                group: group ? { title: group.title, description: group.description } : null,
            },
            guide: { title: t('settings.syncSetupGuideTitle'), description: t('settings.syncSetupGuideDesc'), url: getDocsGuideUrl('data-sync/') },
            off: state.syncBackend === 'off' ? { title: t('settings.syncOff'), description: t('settings.syncOffDesc') } : null,
            panel: buildPanel(current, draft),
            encryption: buildEncryption(current),
            preferences: {
                title: t('settings.syncPreferences'),
                description: t('settings.syncPreferencesDesc'),
                rows: buildSyncPreferenceRows(settings.syncPreferences, t),
            },
            recoverySnapshots: {
                title: t('settings.recoverySnapshots'),
                description: tr('settings.syncMobile.savedAutomaticallyBeforeRestoreAndImportOperations'),
                empty: t('settings.recoverySnapshotsEmpty'),
                snapshots: current.snapshots,
                rows: current.snapshots.map((name) => {
                    const label = formatRecoverySnapshotLabel(name);
                    return {
                        name, label,
                        accessibilityLabel: tr('settings.recoverySnapshotsRestoreNamed', { snapshotName: label === name ? name : `${label} (${name})` }),
                        accessibilityHint: tr('settings.recoverySnapshotsConfirm', { snapshot: name }),
                    };
                }),
                restoreLabel: t('settings.recoverySnapshotsRestore'),
                loading: t('settings.recoverySnapshotsLoading'),
                enabled: !state.isSyncing,
            },
            disclosure: { closed: '▸', open: '▾' },
            busy: { syncing: state.isSyncing, testing: state.isTestingConnection,  encryption: card?.busy === true },
            missingFiles: current.question ? missingFilesPrompt(current.question) : null,
        };
    };

    const openedScreen = (): { ok: true; value: Screen } | NativeHostResult<never> => {
        const ready = deps.readiness();
        if (!ready.ok) return ready;
        if (!screen || screen.opening) return fail('ACTION_FAILED', 'Open Settings › Sync first (openSyncSettings), and wait for it');
        return { ok: true, value: screen };
    };

    const running = new Map<string, { identity: string; startedAt: number; result: Promise<NativeHostResult<NativeSyncCommandResult>> }>();
    const finished = new Map<string, { identity: string; value: NativeSyncCommandResult }>();

    deps.registerRetirementStatus?.(() => {
        let pending = running.size > 0, uncertain = false;
        for (const current of new Set([...closedRetirementScreens, ...(screen ? [screen] : [])])) {
            const transport = current.transport.getState(), card = current.card?.getState();
            const owed = current.opening || current.effectsQueued || current.pending.size > 0
                || transport.isSyncing || transport.isTestingConnection
                || current.transport.getProven().pending || card?.busy === true
                || card?.pendingFirstSync === true || (card !== undefined && card.flow !== 'none');
            const unknown = current.retirementUncertain || (!current.opening && current.configRevision === '')
                || card?.stateUnavailable === true || card?.incompleteTransition === true || card?.partlyEncrypted === true;
            pending ||= owed;
            uncertain ||= unknown;
            if (screen !== current && !owed && !unknown && running.size === 0) closedRetirementScreens.delete(current);
        }
        return { pending, uncertain };
    });

    const screenActionReceipt = (
        requestId: string,
        print: string,
    ): NativeHostResult<NativeSyncCommandResult> | Promise<NativeHostResult<NativeSyncCommandResult>> | null => {
        const joined = running.get(requestId);
        const done = finished.get(requestId);
        const known = joined?.identity ?? done?.identity;
        if (known !== undefined && known !== print) return fail('INVALID_INPUT', 'Request ID already belongs to another action');
        if (joined) return joined.result;

        return done ? { ok: true, value: done.value } : null;
    };

    const runScreenAction = (
        requestId: string,
        identity: unknown,
        current: Screen,
        run: () => Promise<NativeHostResult<never> | void> | NativeHostResult<never> | void,
    ): Promise<NativeHostResult<NativeSyncCommandResult>> => {
        const print = fingerprint(identity);
        const receipt = screenActionReceipt(requestId, print);
        if (receipt) return Promise.resolve(receipt);
        const result = (async (): Promise<NativeHostResult<NativeSyncCommandResult>> => {
            if (screen !== current) return fail('ACTION_FAILED', 'Settings › Sync was closed; open it again');
            if (current.question?.deferred) current.question = null;
            let cleanupUnconfirmed = false;
            try {
                const refused = await run();
                if (refused && !refused.ok) return fail(refused.error.code, current.transport.redactText(refused.error.message));
            } catch (error) {
                current.retirementUncertain = true;
                if (error instanceof NativeAttachmentCleanupUnconfirmedError) {
                    cleanupUnconfirmed = true;
                    throw error;
                }
                const message = current.transport.redactText(error instanceof Error ? error.message : String(error));
                return fail(error instanceof SyncSettingsWriteError ? 'SAVE_FAILED' : 'ACTION_FAILED', message);
            } finally {
                if (!cleanupUnconfirmed) {
                    await settle(current);
                    current.configRevision = await readConfigRevision(current.host).catch(() => { current.retirementUncertain = true; return current.configRevision; });
                }
            }
            const value = { toasts: takeToasts() };
            finished.set(requestId, { identity: print, value });
            if (finished.size > 50) finished.delete(finished.keys().next().value as string);
            return { ok: true, value };
        })().finally(() => running.delete(requestId));
        running.set(requestId, { identity: print, startedAt: Date.now(), result });
        return result;
    };

    const refuseStaleConfiguration = async (current: Screen, revision: string): Promise<NativeHostResult<never> | null> => (
        await readConfigRevision(current.host) === revision
            ? null
            : fail('STALE_REVISION', 'The stored sync configuration changed since this form was read; read the screen again')
    );

    const isRequestId = (value: unknown): value is string => typeof value === 'string' && deps.requestIdPattern.test(value);

    const isOffAlready = async (current: Screen): Promise<boolean> => {
        const proven = current.transport.getProven();
        const settings = useTaskStore.getState().settings;
        if (current.transport.getState().syncBackend !== 'off' || proven.backend !== 'off' || proven.pending) return false;
        if (settings.lastSyncStatus !== 'idle' || settings.lastSyncError !== undefined) return false;
        const [[, stored]] = await current.host.storage.multiGet([SYNC_BACKEND_KEY]);
        return stored === 'off';
    };

    const panelAction = (current: Screen, pick: 'save' | 'syncNow' | 'test', draft: Draft) => {
        const panel = buildPanel(current, draft);
        if (!panel) return null;
        const control = (panel as Record<string, unknown>)[pick] as NativeSyncAction | undefined;
        return control?.enabled ? panel : null;
    };

    const selfHostedSettings = (current: Screen, fields: NativeSyncSelfHostedFields): SyncSettingsSelfHostedFields => ({
        allowInsecureHttp: fields.allowInsecureHttp,
        token: fields.token ?? current.transport.getState().cloudToken,
        url: fields.url,
    });

    return {

        async openSyncSettings(): Promise<NativeHostResult<NativeSyncSettings & NativeSyncCommandResult>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            const host = deps.host();
            if (!host) return fail('ACTION_FAILED', 'Sync is not available on this host yet');
            const current = await openScreen(host);

            if (screen !== current) return fail('ACTION_FAILED', 'Settings › Sync closed or opened again before it finished opening');
            return { ok: true, value: { ...buildView(current, {}), toasts: takeToasts() } };
        },

        closeSyncSettings(): NativeHostResult<null> {
            closeScreen();
            takeToasts();
            return { ok: true, value: null };
        },

        getSyncSettings(input: { draft?: Draft } = {}): NativeHostResult<NativeSyncSettings> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const draft = isObjectRecord(input) ? input.draft ?? {} : null;
            if (!draft || !isObjectRecord(draft) || Object.keys(draft).some((key) => key !== 'url' && key !== 'token')
                || (draft.url !== undefined && !isText(draft.url, 2000))
                || (draft.token !== undefined && draft.token !== null && !isText(draft.token, 2000))) {
                return fail('INVALID_INPUT', 'draft is an optional { url, token } of typed text');
            }
            return { ok: true, value: buildView(opened.value, draft as Draft) };
        },

        async selectSyncBackend(input: { requestId: string; option: SyncSettingsBackendOption }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            const offered = buildView(current, {}).backend.options.map((entry) => entry.option);
            if (!isObjectRecord(input) || !isRequestId(input.requestId) || !offered.includes(input.option)) {
                return fail('INVALID_INPUT', 'A request UUID and a backend option the screen offers are required');
            }
            return runScreenAction(input.requestId, ['selectSyncBackend', input.option], current, async () => {
                if (input.option === 'off' && await isOffAlready(current)) {
                    const saved = await durableSave();
                    return saved.ok ? undefined : saved;
                }
                switch (input.option) {
                    case 'off': {
                        let writeFailed = false;
                        let writeError: unknown;
                        try {
                            const off = current.transport.handleSelectSyncBackend('off');
                            if (off) track(current, off.catch(() => undefined));
                            await off;
                        } catch (error) {
                            if (error instanceof NativeAttachmentCleanupUnconfirmedError) throw error;
                            writeFailed = true;
                            writeError = error;
                        }

                        const saved = await durableSave();
                        if (writeFailed) throw writeError;
                        if (!saved.ok) return saved;
                        return undefined;
                    }
                    case 'selfhosted':
                        return current.transport.handleSelectCloudProvider(input.option);
                    default:
                        return current.transport.handleSelectSyncBackend(input.option);
                }
            });
        },

        async saveSyncBackend(input: {
            requestId: string;

            revision: string;
            selfHosted?: NativeSyncSelfHostedFields;
        }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            const selfHosted = isObjectRecord(input) && input.selfHosted !== undefined ? readSelfHostedFields(input.selfHosted) : null;
            if (!isObjectRecord(input) || !isRequestId(input.requestId) || !isText(input.revision, 100) || !selfHosted) {
                return fail('INVALID_INPUT', 'A request UUID, the form\'s configRevision and the shown form\'s fields are required');
            }
            const panel = panelAction(current, 'save', { url: selfHosted.url, token: selfHosted.token });
            if (panel?.kind !== 'selfhosted') return fail('ACTION_FAILED', 'That form\'s Save is not available now; read the screen again');
            const identity = ['saveSyncBackend', input.revision, fieldsPrint(selfHosted)];
            return runScreenAction(input.requestId, identity, current, async () => {
                const stale = await refuseStaleConfiguration(current, input.revision);
                if (stale) return stale;
                return current.transport.handleSaveSelfHostedSettings(selfHostedSettings(current, selfHosted));
            });
        },

        async syncNow(input: {
            requestId: string;

            revision?: string;
            selfHosted?: NativeSyncSelfHostedFields;
        }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            const kind = buildPanel(current, {})?.kind;
            const selfHosted = isObjectRecord(input) && input.selfHosted !== undefined ? readSelfHostedFields(input.selfHosted) : null;
            const withFields = kind === 'selfhosted';
            const fieldsOk = withFields ? Boolean(selfHosted) : input?.selfHosted === undefined;
            if (!isObjectRecord(input) || !isRequestId(input.requestId) || !fieldsOk
                || (withFields || input.revision !== undefined) && (!isText(input.revision, 100) || !input.revision)) {
                return fail('INVALID_INPUT', 'A request UUID, and the self-hosted form\'s fields with its configRevision when that form shows, are required');
            }
            const draft = selfHosted ? { url: selfHosted.url, token: selfHosted.token } : {};
            if (!panelAction(current, 'syncNow', draft)) return fail('ACTION_FAILED', 'Sync now is not available now; read the screen again');
            const identity = ['syncNow', kind, input.revision ?? null, fieldsPrint(selfHosted)];
            return runScreenAction(input.requestId, identity, current, async () => {
                if (input.revision !== undefined) {
                    const stale = await refuseStaleConfiguration(current, input.revision);
                    if (stale) return stale;
                }
                return kind === 'selfhosted'
                    ? current.transport.handleSync({ backend: 'cloud', cloud: selfHostedSettings(current, selfHosted!), cloudProvider: 'selfhosted' })
                    : current.transport.handleSync({ backend: 'file' });
            });
        },

        answerSyncMissingFiles(input: { questionId: string; continue: boolean }): NativeHostResult<null> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            if (!isObjectRecord(input) || !isText(input.questionId, 100) || typeof input.continue !== 'boolean') {
                return fail('INVALID_INPUT', 'The question\'s id and the answer are required');
            }
            if (current.question?.id !== input.questionId) return fail('ACTION_FAILED', 'This question is no longer open; read the screen again');
            if (current.question.deferred && input.continue) return fail('INVALID_INPUT', 'Continue this question with continueSyncWithoutFiles');
            current.question.answer(input.continue);
            return { ok: true, value: null };
        },

        async continueSyncWithoutFiles(input: { requestId: string; questionId: string }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            if (!isObjectRecord(input) || !isRequestId(input.requestId) || !isText(input.questionId, 100)) {
                return fail('INVALID_INPUT', 'A request UUID and the question\'s id are required');
            }
            const question = current.question?.deferred && current.question.id === input.questionId ? current.question : null;
            return runScreenAction(input.requestId, ['continueSyncWithoutFiles', input.questionId], current, async () => {
                if (!question) return fail('ACTION_FAILED', 'This question is no longer open; read the screen again');
                await current.transport.handleContinueWithoutFiles(question.files.map((file) => file.id));
                const outcome = current.question ? 'asked-again' : current.transport.getProven().pending ? 'not-activated' : 'activated';
                try {
                    await current.host.log.info('Sync location activated without missing attachment files', {
                        scope: 'native-sync', force: true,
                        extra: { releaseCheck: 'v1.3.9/ios-sync-missing-files-continue', count: String(question.files.length), outcome },
                    });
                } catch {

                }
                return undefined;
            });
        },

        async testSyncConnection(input: {
            selfHosted: NativeSyncSelfHostedFields;
        }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            const selfHosted = isObjectRecord(input) && input.selfHosted !== undefined ? readSelfHostedFields(input.selfHosted) : null;
            if (!selfHosted) return fail('INVALID_INPUT', 'The self-hosted form\'s fields are required');
            if (!panelAction(current, 'test', { url: selfHosted.url, token: selfHosted.token })) return fail('ACTION_FAILED', 'Test connection is not available now; read the screen again');
            await current.transport.handleTestConnection({ cloud: selfHostedSettings(current, selfHosted), cloudProvider: 'selfhosted' });
            await settle(current);
            return { ok: true, value: { toasts: takeToasts() } };
        },

        async pickSyncFolder(input: { requestId: string; revision?: string }): Promise<NativeHostResult<NativeSyncCommandResult>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            if (!isObjectRecord(input) || !isRequestId(input.requestId) || input.revision !== undefined && (!isText(input.revision, 100) || !input.revision)) return fail('INVALID_INPUT', 'A request UUID and optional revision are required');
            if (!current.host.pickSyncFolder) return fail('ACTION_FAILED', 'The folder picker is not available on this host yet');
            if (buildPanel(current, {})?.kind !== 'file') return fail('ACTION_FAILED', 'Select folder is not available now; read the screen again');
            return runScreenAction(input.requestId, ['pickSyncFolder', input.revision ?? null], current, async () => {
                if (input.revision !== undefined) {
                    const stale = await refuseStaleConfiguration(current, input.revision);
                    if (stale) return stale;
                }
                return current.transport.handleSetSyncPath();
            });
        },

        async setSyncPreference(input: { requestId: string; key: SyncPreferenceKey; value: boolean }): Promise<NativeHostResult<{ changed: boolean }>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || !isRequestId(input.requestId)
                || !(SYNC_PREFERENCE_KEYS as readonly string[]).includes(input.key as string) || typeof input.value !== 'boolean') {
                return fail('INVALID_INPUT', 'A request UUID, a sync option and a boolean are required');
            }
            return receipts.run<{ changed: boolean }>(input.requestId, JSON.stringify(['syncPreference', input.key, input.value]), async () => {
                const settings = useTaskStore.getState().settings;
                if (getSyncPreferenceValues(settings.syncPreferences)[input.key] === input.value) return { ok: true, value: { changed: false } };
                const written = await runStoreWrite(() => useTaskStore.getState().updateSettings(
                    buildSyncPreferencesUpdate(settings.syncPreferences, { [input.key]: input.value }),
                ));
                return settleWrite(written, { changed: true });
            });
        },

        async runSyncEncryptionAction(input: {
            requestId?: string;
            revision?: string;
            action: NativeSyncEncryptionAction | { type: 'typed'; field: SyncEncryptionPassphraseField; value: string };
        }): Promise<NativeHostResult<NativeSyncCommandResult & { passphrase: string | null }>> {
            const opened = openedScreen();
            if (!opened.ok) return opened;
            const current = opened.value;
            const card = current.card;
            const target = isObjectRecord(input) && isObjectRecord(input.action) ? input.action : null;
            const type = target?.type;
            const valid = target && (
                type === 'open' ? Object.keys(target).length === 2 && FLOWS.has(target.flow as string)
                    : type === 'submit' ? Object.keys(target).length === 2 && SUBMIT_FLOWS.has(target.flow as string)
                    : type === 'typed' ? Object.keys(target).length === 3 && PASSPHRASE_FIELDS.has(target.field as string) && isText(target.value, 1000)
                        : ['cancel', 'generate', 'reveal', 'decline', 'retry', 'recheck'].includes(type as string) && Object.keys(target).length === 1
            );
            if (type === 'typed' && typeof target!.value === 'string' && target!.value.length > SYNC_ENCRYPTION_PASSPHRASE_MAX_LENGTH) {
                return fail('INVALID_INPUT', deps.t()('settings.syncEncryptionPassphraseTooLong'));
            }
            const needsRequest = type === 'submit' || type === 'decline';
            if (!valid || (needsRequest ? !isRequestId(input.requestId) : input.requestId !== undefined)) {
                return fail('INVALID_INPUT', 'An encryption card action is required; a submit or decline takes a request UUID');
            }
            if (input.revision !== undefined && (!isText(input.revision, 100) || !input.revision)) {
                return fail('INVALID_INPUT', 'An encryption action requires a nonempty configuration revision of at most 100 characters');
            }
            if (!card) return fail('ACTION_FAILED', 'This backend has no encryption card; read the screen again');
            const printCardFields = () => {
                const fields = card.getState();
                return [secretPrint(fields.currentPassphrase), secretPrint(fields.nextPassphrase), secretPrint(fields.confirmPassphrase)];
            };
            const capturedFields = printCardFields(), capturedFlow = card.getState().flow;

            const identity = ['encryption', target, ...capturedFields,
                ...(input.revision === undefined ? [] : [input.revision])];

            const refuseSelectedConfiguration = async (): Promise<NativeHostResult<never> | null> => {
                if (input.revision !== undefined) {
                    const stale = await refuseStaleConfiguration(current, input.revision);
                    if (stale) return stale;
                }
                const actualFields = printCardFields();
                if (screen !== current || current.card !== card || card.getState().flow !== capturedFlow
                    || capturedFields.some((print, index) => print !== actualFields[index])) {
                    return fail('ACTION_FAILED', 'The encryption card changed while its configuration was checked; read the screen again');
                }
                return null;
            };
            const offered = (buildEncryption(current)?.rows ?? []).some((row) => (
                (row.kind === 'action' && row.enabled) || row.kind === 'reveal')
                && row.action.type === type
                && (!('flow' in row.action) || ('flow' in target! && row.action.flow === target!.flow)));
            if (type !== 'typed' && !offered) return fail('ACTION_FAILED', 'That encryption action is not showing; read the screen again');
            if (type === 'typed' && !(buildEncryption(current)?.rows ?? []).some((row) => row.kind === 'field' && row.field === target!.field)) {
                return fail('ACTION_FAILED', 'That field is not showing; read the screen again');
            }
            if ((type === 'generate' || type === 'submit' || type === 'decline' || type === 'recheck') && !current.host.encryption.transitions) {
                return fail('ACTION_FAILED', 'Sync encryption is not available on this host yet');
            }
            if (!needsRequest && input.revision !== undefined) {
                const refused = await refuseSelectedConfiguration();
                if (refused) return refused;
            }
            const answer = (passphrase: string | null = null) => ({ ok: true as const, value: { toasts: takeToasts(), passphrase } });
            if (type === 'recheck') {
                await card.recheckLocation();
                return answer();
            }
            switch (type) {
                case 'open':
                    card.openFlow(target!.flow as SyncEncryptionCardFlow);
                    return answer();
                case 'cancel':
                    card.closeFlow();
                    return answer();
                case 'reveal':
                    card.toggleRevealed();
                    return answer();
                case 'typed':
                    card.setField(target!.field as SyncEncryptionPassphraseField, target!.value as string);
                    return answer();
                case 'generate':
                    card.generate();
                    return answer(card.getState().nextPassphrase);
                case 'retry':
                    await card.retryState();
                    return answer();
                default: {
                    const run = type === 'decline'
                        ? () => card.decline()
                        : target!.flow === 'upgrade' ? () => card.submitUpgrade()
                            : target!.flow === 'upgrade-trusted-local' ? () => card.submitUpgradeTrustedLocal()
                            : target!.flow === 'enable' ? () => card.submitEnable()
                            : target!.flow === 'change' ? () => card.submitChange()
                                : target!.flow === 'disable' ? () => card.submitDisable()
                                    : target!.flow === 'abandon' ? () => card.submitAbandon()
                                        : () => card.submitUnlock();
                    const result = await runScreenAction(input.requestId!, identity, current, async () => {
                            if (input.revision !== undefined) {
                                const refused = await refuseSelectedConfiguration();
                                if (refused) return refused;
                            }
                            const plaintextChoice = type === 'submit' && card.getState().state === 'remote-plaintext'
                                ? target!.flow === 'enable' ? 'encrypt' : target!.flow === 'disable' ? 'turn-off' : null : null;
                            await run();
                            if (plaintextChoice) logPlaintextLocationChoice(current.host, plaintextChoice, card.getState().state);
                    });
                    return result.ok ? { ok: true, value: { ...result.value, passphrase: null } } : result;
                }
            }
        },
    };
}
