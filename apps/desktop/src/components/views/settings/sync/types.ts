import type {
    AppSettings,
    SettingsSyncPreferences,
    SyncBackend,
    SyncEncryptionState,
    SyncEncryptionTransitionProgress,
    SyncEncryptionTransitionKind,
    SyncEncryptionUpgradeOptions,
    SyncEncryptionUpgradeReconciliationDetails,
} from '@mindwtr/core';

export type SettingsSyncLabels = {
    cancel: string;
    backup: string;
    backupDesc: string;
    syncSetupGuideTitle: string;
    syncEncryptionGuideTitle: string;
    exportBackup: string;
    exportBackupDesc: string;
    exportCsv: string;
    exportCsvDesc: string;
    restoreBackup: string;
    restoreBackupDesc: string;
    mergeBackup: string;
    mergeBackupDesc: string;
    diagnostics: string;
    diagnosticsDesc: string;
    debugLogging: string;
    debugLoggingDesc: string;
    logFile: string;
    clearLog: string;
    saveLog: string;
    sync: string;
    syncBackend: string;
    syncBackendOff: string;
    syncBackendFile: string;
    syncBackendChoiceHint: string;
    syncBackendGroupFile: string;
    syncBackendGroupFileDesc: string;
    syncBackendGroupAdvanced: string;
    syncBackendGroupAdvancedDesc: string;
    syncPreferences: string;
    syncPreferencesDesc: string;
    syncPreferenceAppearance: string;
    syncPreferenceGtd: string;
    syncPreferenceSavedFilters: string;
    syncPreferenceExternalCalendars: string;
    backgroundSync: string;
    backgroundSyncDesc: string;
    syncFolderLocation: string;
    savePath: string;
    browse: string;
    testFolder: string;
    testingFolder: string;
    folderTestSucceeded: string;
    pathHint: string;
    testConnection: string;
    cloudTestHint: string;
    allowInsecureHttp: string;
    allowInsecureHttpHint: string;
    cleartextSyncWarningCloud: string;
    invalidUrlHttp: string;
    cloudUrl: string;
    cloudHint: string;
    cloudToken: string;
    cloudTokenHint: string;
    cloudRememberToken: string;
    cloudRememberTokenHint: string;
    cloudSave: string;
    cloudProviderSelfHosted: string;
    calendarFeed: string;
    calendarFeedDesc: string;
    calendarFeedWarning: string;
    calendarFeedNone: string;
    calendarFeedCopy: string;
    calendarFeedGenerate: string;
    calendarFeedRegenerate: string;
    calendarFeedRevoke: string;
    cloudTestReachable: string;
    cloudTestFailed: string;
    syncNow: string;
    syncing: string;
    syncQueued: string;
    lastSync: string;
    lastSyncSuccess: string;
    lastSyncConflict: string;
    lastSyncError: string;
    lastSyncConflicts: string;
    tasks: string;
    projects: string;
    lastSyncSkew: string;
    lastSyncAdjusted: string;
    lastSyncConflictIds: string;
    syncConflictKeptThisDevice: string;
    syncConflictKeptOtherDevice: string;
    syncConflictChanged: string;
    syncConflictDeleteRestore: string;
    syncConflictMore: string;
    syncHistory: string;
    syncHistoryBackend: string;
    syncHistoryType: string;
    syncHistoryDetails: string;
    recoverySnapshots: string;
    recoverySnapshotsDesc: string;
    recoverySnapshotsLoading: string;
    recoverySnapshotsEmpty: string;
    recoverySnapshotsRestore: string;
    recoverySnapshotsRestoreNamed: string;
    recoverySnapshotsConfirm: string;
    recoverySnapshotsConfirmTitle: string;
    recoverySnapshotsConfirmCancel: string;
    attachmentsCleanup: string;
    attachmentsCleanupDesc: string;
    attachmentsCleanupLastRun: string;
    attachmentsCleanupNever: string;
    attachmentsCleanupPendingDeletes: string;
    attachmentsCleanupPendingDeletesClear: string;
    attachmentsCleanupPendingDeletesConfirm: string;
    attachmentsCleanupPendingDeletesConfirmAction: string;
    attachmentsCleanupPendingDeletesConfirmTitle: string;
    attachmentsCleanupRun: string;
    attachmentsCleanupRunning: string;
    archiveRetention: string;
    archiveRetentionDesc: string;
    archiveRetentionSafety: string;
    archiveRetentionCurrent: string;
    archiveRetentionDays: string;
    archiveRetentionDaysLabel: string;
    archiveRetentionNever: string;
    archiveRetentionSave: string;
    archiveRetentionInvalid: string;
    archiveRetentionSaveFailed: string;
    archiveRetentionConfirmTitle: string;
    archiveRetentionConfirmDescription: string;
    archiveRetentionConfirmAction: string;
    archiveRetentionCounts: string;
    archiveRetentionLegacyCount: string;
    archiveRetentionCandidates: string;
    archiveRetentionNoCandidates: string;
    archiveRetentionSection: string;
    syncEncryption: string;
    syncEncryptionDesc: string;
    syncEncryptionEnable: string;
    syncEncryptionUpgrade: string;
    syncEncryptionUpgradeWarning: string;
    syncEncryptionUpgradeUseLocal: string;
    syncEncryptionUpgradeUseLocalWarning: string;
    syncEncryptionReconciliationSummary: string;
    syncEncryptionReconciliationTasks: string;
    syncEncryptionReconciliationProjects: string;
    syncEncryptionReconciliationSections: string;
    syncEncryptionReconciliationAreas: string;
    syncEncryptionReconciliationPeople: string;
    syncEncryptionReconciliationSettings: string;
    syncEncryptionReconciliationAttachments: string;
    syncEncryptionErrorLegacy: string;
    syncEncryptionErrorReconciliation: string;
    syncEncryptionErrorTrustedLocal: string;
    syncEncryptionPassphrase: string;
    syncEncryptionPassphraseConfirm: string;
    syncEncryptionCurrentPassphrase: string;
    syncEncryptionNewPassphrase: string;
    syncEncryptionShowPassphrase: string;
    syncEncryptionGenerate: string;
    syncEncryptionGeneratedHint: string;
    syncEncryptionWarningLost: string;
    syncEncryptionWarningDevices: string;
    syncEncryptionErrorMismatch: string;
    syncEncryptionErrorWrongPassphrase: string;
    syncEncryptionErrorGeneric: string;
    syncEncryptionErrorRotationFirst: string;
    syncEncryptionErrorBackendRequired: string;
    syncEncryptionErrorBackendIncompatible: string;
    syncEncryptionErrorTransitionIncomplete: string;
    syncEncryptionCleanupDeferred: string;
    syncEncryptionNoEncryptedRemote: string;
    syncEncryptionLockedRecheckHint: string;
    syncEncryptionStateUnavailable: string;
    syncEncryptionRetry: string;
    syncEncryptionEnableBeforeFirstSyncHint: string;
    syncEncryptionProgressAttachments: string;
    syncEncryptionProgressDocuments: string;
    syncEncryptionStatusOn: string;
    syncEncryptionChange: string;
    syncEncryptionDisable: string;
    syncEncryptionDisableWarning: string;
    syncEncryptionDisableWarningNoBackend: string;
    syncEncryptionRemotePlaintextDesc: string;
    syncEncryptionEncryptLocation: string;
    syncEncryptionLockedTitle: string;
    syncEncryptionLockedDesc: string;
    syncEncryptionUnlock: string;
    syncEncryptionDecline: string;
    syncEncryptionPausedDesc: string;
    syncEncryptionCancel: string;
};


export type SyncEncryptionErrorKind =
    | 'wrong-passphrase'
    | 'rotation-first'
    | 'backend-required'
    | 'backend-incompatible'
    | 'transition-incomplete'
    | 'legacy-upgrade-required'
    | 'reconciliation-required'
    | 'trusted-local-required'
    | 'generic';

export type SyncEncryptionWarningKind = 'cleanup-deferred' | 'no-encrypted-remote';


export type SyncEncryptionController = {

    state: SyncEncryptionState | null;
    stateUnavailable: boolean;
    incompleteTransitionKind: SyncEncryptionTransitionKind | null;
    partlyEncrypted: boolean;

    supported: boolean;


    pendingFirstSync: boolean;
    busy: boolean;
    progress: SyncEncryptionTransitionProgress | null;
    error: SyncEncryptionErrorKind | null;
    warning: SyncEncryptionWarningKind | null;
    upgradeReconciliation: SyncEncryptionUpgradeReconciliationDetails | null;
    clearError: () => void;
    clearWarning: () => void;
    retryState: () => Promise<void>;
    generatePassphrase: () => string;
    enable: (passphrase: string) => Promise<boolean>;
    upgrade: (passphrase: string, options?: SyncEncryptionUpgradeOptions) => Promise<boolean>;
    disable: () => Promise<boolean>;
    changePassphrase: (current: string, next: string) => Promise<boolean>;
    unlock: (passphrase: string) => Promise<boolean>;
    decline: () => Promise<void>;
};
export type SyncPreferences = SettingsSyncPreferences;


export type SyncConfigurationProps = {
    isTauri: boolean;
    syncBackend: SyncBackend;
    onSetSyncBackend: (backend: SyncBackend) => void;
    syncPath: string;
    onSyncPathChange: (value: string) => void;
    onSaveSyncPath: () => Promise<void> | void;
    onBrowseSyncPath: () => void;
    isTestingSyncPath: boolean;
    onTestSyncPath: () => Promise<void> | void;
    isTestingCloud: boolean;
    cloudTestState: 'idle' | 'success' | 'error';
    cloudUrl: string;
    cloudUrlError: boolean;
    cloudToken: string;
    cloudRememberToken: boolean;
    cloudAllowInsecureHttp: boolean;
    onCloudUrlChange: (value: string) => void;
    onCloudTokenChange: (value: string) => void;
    onCloudRememberTokenChange: (value: boolean) => void;
    onCloudAllowInsecureHttpChange: (value: boolean) => void;
    onSaveCloud: () => Promise<void> | void;

    calendarFeedUrl: string | null;
    calendarFeedBusy: boolean;
    onCopyCalendarFeedUrl: () => Promise<void> | void;
    onGenerateCalendarFeed: () => Promise<void> | void;
    onRevokeCalendarFeed: () => Promise<void> | void;
    onTestCloudConnection: () => Promise<void> | void;
};

export type SyncStatusProps = {
    isSyncTargetValid: boolean;
    syncPreferences: AppSettings['syncPreferences'] | undefined;
    onUpdateSyncPreferences: (updates: Partial<SyncPreferences>) => Promise<void> | void;
    onSyncNow: () => Promise<void> | void;
    isSyncing: boolean;
    syncQueued: boolean;
    syncLastResult: 'success' | 'error' | null;
    syncLastResultAt: string | null;
    syncError: string | null;
    lastSyncDisplay: string;
    lastSyncStatus: AppSettings['lastSyncStatus'];
    lastSyncStats: AppSettings['lastSyncStats'] | null;
    lastSyncHistory: AppSettings['lastSyncHistory'] | null;
    conflictCount: number;
    lastSyncError?: string;
    snapshots: string[];
    isLoadingSnapshots: boolean;
    isRestoringSnapshot: boolean;
    onRestoreSnapshot: (snapshotFileName: string) => Promise<boolean | void> | boolean | void;
};

export type SettingsDiagnosticsProps = {
    loggingEnabled: boolean;
    logPath: string;
    onToggleLogging: () => void;
    onClearLog: () => void;
    onSaveLog: () => void;
};

export type TransferAction =
    | null
    | 'export'
    | 'export:csv'
    | 'restore'
    | 'merge';

export type SettingsDataTransferProps = {
    transferAction: TransferAction;
    onExportBackup: () => Promise<void> | void;
    onExportCsv: () => Promise<void> | void;
    onRestoreBackup: () => Promise<void> | void;
    onMergeBackup: () => Promise<void> | void;
};

export type SettingsAttachmentsProps = {
    attachmentsLastCleanupDisplay: string;
    pendingRemoteDeleteCount: number;
    onClearPendingRemoteDeletes: () => Promise<void> | void;
    onRunAttachmentsCleanup: () => Promise<void> | void;
    isCleaningAttachments: boolean;
};

export type SettingsSyncPageProps = { t: SettingsSyncLabels; encryption: SyncEncryptionController }
    & SyncConfigurationProps
    & SyncStatusProps;

export type SettingsDataPageProps = { t: SettingsSyncLabels; isTauri: boolean }
    & SettingsDiagnosticsProps
    & SettingsDataTransferProps
    & SettingsAttachmentsProps;
