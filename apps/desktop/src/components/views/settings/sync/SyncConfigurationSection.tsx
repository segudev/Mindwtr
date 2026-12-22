import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw } from 'lucide-react';
import { getDocsGuideUrl } from '@mindwtr/core';
import { cn } from '../../../../lib/utils';
import { Switch } from '../../../ui/Switch';
import { SettingField, SettingRow } from '../SettingRow';
import type { SettingsSyncPageProps } from './types';
import { getCleartextSyncDestination } from '../../../../lib/cleartext-sync-warning';

type SyncConfigurationSectionProps = Pick<
    SettingsSyncPageProps,
    | 't'
    | 'isTauri'
    | 'cloudUrlError'
    | 'isTestingCloud'
    | 'cloudTestState'
    | 'onTestCloudConnection'
    | 'syncBackend'
    | 'onSetSyncBackend'
    | 'syncPath'
    | 'onSyncPathChange'
    | 'onSaveSyncPath'
    | 'onBrowseSyncPath'
    | 'isTestingSyncPath'
    | 'onTestSyncPath'
    | 'cloudUrl'
    | 'cloudToken'
    | 'cloudRememberToken'
    | 'cloudAllowInsecureHttp'
    | 'onCloudUrlChange'
    | 'onCloudTokenChange'
    | 'onCloudRememberTokenChange'
    | 'onCloudAllowInsecureHttpChange'
    | 'onSaveCloud'
    | 'calendarFeedUrl'
    | 'calendarFeedBusy'
    | 'onCopyCalendarFeedUrl'
    | 'onGenerateCalendarFeed'
    | 'onRevokeCalendarFeed'
>;

type BackendButtonOption = 'off' | 'file' | 'selfhosted';
type BackendButtonGroup = {
    description: string;
    options: BackendButtonOption[];
    title: string;
};

const BackendButton = ({
    active,
    children,
    onClick,
}: {
    active: boolean;
    children: React.ReactNode;
    onClick: () => void;
}) => (
    <button
        aria-pressed={active}
        onClick={onClick}
        className={cn(
            'px-3 py-1.5 rounded-md text-sm font-medium transition-colors border',
            active
                ? 'bg-primary/10 text-primary border-primary ring-1 ring-primary'
                : 'bg-muted/50 text-muted-foreground border-border hover:bg-muted hover:text-foreground',
        )}
    >
        {children}
    </button>
);

const CONNECTION_OPTION_ROW_CLS = 'rounded-md border border-border bg-muted/30 p-3';

const ConnectionBadge = ({
    state,
    successLabel,
    errorLabel,
}: {
    state: 'idle' | 'success' | 'error';
    successLabel: string;
    errorLabel: string;
}) => {
    if (state === 'idle') return null;
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs',
                state === 'success'
                    ? 'border-success/40 text-success'
                    : 'border-destructive/40 text-destructive'
            )}
        >
            {state === 'success'
                ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                : <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
            {state === 'success' ? successLabel : errorLabel}
        </span>
    );
};

const renderCalendarFeedPanel = ({
    calendarFeedBusy,
    calendarFeedUrl,
    onCopyCalendarFeedUrl,
    onGenerateCalendarFeed,
    onRevokeCalendarFeed,
    t,
}: Pick<
    SyncConfigurationSectionProps,
    | 'calendarFeedBusy'
    | 'calendarFeedUrl'
    | 'onCopyCalendarFeedUrl'
    | 'onGenerateCalendarFeed'
    | 'onRevokeCalendarFeed'
    | 't'
>) => (
    <SettingField
        settingsKey="calendarFeed"
        title={t.calendarFeed}
        description={t.calendarFeedDesc}
        className="border-t border-border pt-3"
    >
        {(controlId) => (
            <>
                {calendarFeedUrl ? (
                    <input
                        id={controlId}
                        type="url"
                        autoComplete="off"
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="off"
                        readOnly
                        value={calendarFeedUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        className="bg-muted p-2 rounded text-sm font-mono border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                ) : (
                    <p className="text-xs text-muted-foreground">{t.calendarFeedNone}</p>
                )}
                <p className="text-xs text-muted-foreground">{t.calendarFeedWarning}</p>
                <div className="flex flex-wrap justify-end gap-2">
                    {calendarFeedUrl && (
                        <>
                            <button
                                onClick={onCopyCalendarFeedUrl}
                                className="px-3 py-2 border border-border rounded-md text-sm font-medium hover:bg-muted whitespace-nowrap"
                            >
                                {t.calendarFeedCopy}
                            </button>
                            <button
                                onClick={onRevokeCalendarFeed}
                                disabled={calendarFeedBusy}
                                className="px-3 py-2 border border-border rounded-md text-sm font-medium text-destructive hover:bg-muted whitespace-nowrap disabled:text-muted-foreground disabled:cursor-not-allowed"
                            >
                                {t.calendarFeedRevoke}
                            </button>
                        </>
                    )}
                    <button
                        onClick={onGenerateCalendarFeed}
                        disabled={calendarFeedBusy}
                        className="px-3 py-2 border border-border rounded-md text-sm font-medium hover:bg-muted whitespace-nowrap disabled:text-muted-foreground disabled:cursor-not-allowed"
                    >
                        {calendarFeedUrl ? t.calendarFeedRegenerate : t.calendarFeedGenerate}
                    </button>
                </div>
            </>
        )}
    </SettingField>
);

const renderSelfHostedCloudPanel = ({
    calendarFeedBusy,
    calendarFeedUrl,
    cloudAllowInsecureHttp,
    cloudRememberToken,
    cloudToken,
    cloudTestState,
    cloudUrl,
    cloudUrlError,
    isTauri,
    isTestingCloud,
    onCloudAllowInsecureHttpChange,
    onCloudRememberTokenChange,
    onCloudTokenChange,
    onCloudUrlChange,
    onCopyCalendarFeedUrl,
    onGenerateCalendarFeed,
    onRevokeCalendarFeed,
    onSaveCloud,
    onTestCloudConnection,
    t,
}: Pick<
    SyncConfigurationSectionProps,
    | 'calendarFeedBusy'
    | 'calendarFeedUrl'
    | 'cloudAllowInsecureHttp'
    | 'cloudRememberToken'
    | 'cloudToken'
    | 'cloudUrl'
    | 'isTauri'
    | 'onCloudAllowInsecureHttpChange'
    | 'onCloudRememberTokenChange'
    | 'onCloudTokenChange'
    | 'onCloudUrlChange'
    | 'onCopyCalendarFeedUrl'
    | 'onGenerateCalendarFeed'
    | 'onRevokeCalendarFeed'
    | 'onSaveCloud'
    | 'onTestCloudConnection'
    | 'isTestingCloud'
    | 'cloudTestState'
    | 't'
> & { cloudUrlError: boolean }) => (
    <div className="space-y-3">
        <SettingField settingsKey="cloudUrl" title={t.cloudUrl}>
            {(controlId) => (
                <>
                    <input
                        id={controlId}
                        type="url"
                        autoComplete="url"
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="off"
                        value={cloudUrl}
                        onChange={(e) => onCloudUrlChange(e.target.value)}
                        placeholder="https://example.com"
                        className={cn(
                            'bg-muted p-2 rounded text-sm font-mono border focus:outline-none focus:ring-2 focus:ring-primary',
                            cloudUrlError ? 'border-destructive' : 'border-border',
                        )}
                    />
                    <p className="text-xs text-muted-foreground">{t.cloudHint}</p>
                    {getCleartextSyncDestination(cloudUrl) && (
                        <p className="text-xs text-warning">{t.cleartextSyncWarningCloud}</p>
                    )}
                    {cloudUrlError && (
                        <p className="text-xs text-destructive">{t.invalidUrlHttp}</p>
                    )}
                </>
            )}
        </SettingField>

        <SettingRow
            settingsKey={null}
            title={t.allowInsecureHttp}
            description={t.allowInsecureHttpHint}
            className={CONNECTION_OPTION_ROW_CLS}
        >
            <Switch
                aria-label={t.allowInsecureHttp}
                checked={cloudAllowInsecureHttp}
                onCheckedChange={onCloudAllowInsecureHttpChange}
            />
        </SettingRow>

        <SettingField settingsKey="cloudToken" title={t.cloudToken}>
            {(controlId) => (
                <>
                    <input
                        id={controlId}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="off"
                        value={cloudToken}
                        onChange={(e) => onCloudTokenChange(e.target.value)}
                        className="bg-muted p-2 rounded text-sm border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <p className="text-xs text-muted-foreground">{t.cloudTokenHint}</p>
                </>
            )}
        </SettingField>

        {!isTauri && (
            <SettingRow
                settingsKey={null}
                title={t.cloudRememberToken}
                description={t.cloudRememberTokenHint}
                className={CONNECTION_OPTION_ROW_CLS}
            >
                <Switch
                    aria-label={t.cloudRememberToken}
                    checked={cloudRememberToken}
                    onCheckedChange={onCloudRememberTokenChange}
                />
            </SettingRow>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
            <button
                onClick={onTestCloudConnection}
                disabled={cloudUrlError || !cloudUrl.trim() || isTestingCloud}
                className="px-4 py-2 bg-secondary text-secondary-foreground rounded-md text-sm font-medium hover:bg-secondary/90 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            >
                {isTestingCloud ? t.syncing : t.testConnection}
            </button>
            <button
                onClick={onSaveCloud}
                disabled={cloudUrlError}
                className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:bg-primary/90 whitespace-nowrap disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed"
            >
                {t.cloudSave}
            </button>
            <ConnectionBadge
                state={cloudTestState}
                successLabel={t.cloudTestReachable}
                errorLabel={t.cloudTestFailed}
            />
        </div>
        <p className="text-xs text-muted-foreground text-right">{t.cloudTestHint}</p>

        {renderCalendarFeedPanel({
            calendarFeedBusy,
            calendarFeedUrl,
            onCopyCalendarFeedUrl,
            onGenerateCalendarFeed,
            onRevokeCalendarFeed,
            t,
        })}
    </div>
);

export function SyncConfigurationSection({
    calendarFeedBusy,
    calendarFeedUrl,
    cloudAllowInsecureHttp,
    cloudRememberToken,
    cloudTestState,
    cloudToken,
    cloudUrl,
    cloudUrlError,
    isTauri,
    isTestingCloud,
    isTestingSyncPath,
    onBrowseSyncPath,
    onCloudAllowInsecureHttpChange,
    onCloudRememberTokenChange,
    onCloudTokenChange,
    onCloudUrlChange,
    onCopyCalendarFeedUrl,
    onGenerateCalendarFeed,
    onRevokeCalendarFeed,
    onSaveCloud,
    onTestCloudConnection,
    onSaveSyncPath,
    onSetSyncBackend,
    onSyncPathChange,
    onTestSyncPath,
    syncBackend,
    syncPath,
    t,
}: SyncConfigurationSectionProps) {
    const isSelfHostedSelected = syncBackend === 'cloud';
    const backendGroups: BackendButtonGroup[] = [
        {
            title: t.syncBackendGroupFile,
            description: t.syncBackendGroupFileDesc,
            options: ['file'],
        },
        {
            title: t.syncBackendGroupAdvanced,
            description: t.syncBackendGroupAdvancedDesc,
            options: ['selfhosted'],
        },
    ];
    const backendControlOptions: BackendButtonOption[] = [
        'off',
        ...backendGroups.flatMap((group) => group.options),
    ];
    const getBackendOptionLabel = (option: BackendButtonOption): string => {
        switch (option) {
            case 'off':
                return t.syncBackendOff;
            case 'file':
                return t.syncBackendFile;
            case 'selfhosted':
                return t.cloudProviderSelfHosted;
        }
    };
    const isBackendOptionActive = (option: BackendButtonOption): boolean => (
        option === 'selfhosted' ? isSelfHostedSelected : syncBackend === option
    );
    const selectedBackendGroup = backendGroups.find((group) =>
        group.options.some((option) => isBackendOptionActive(option))
    );
    const selectBackendOption = (option: BackendButtonOption) => {
        onSetSyncBackend(option === 'selfhosted' ? 'cloud' : option);
    };

    return (
        <section className="space-y-3">
            <h2 className="text-lg font-semibold flex items-center gap-2">
                <RefreshCw className="w-5 h-5" />
                {t.sync}
            </h2>

            <div className="bg-card border border-border rounded-lg p-6 space-y-4">
                <a
                    href={getDocsGuideUrl('data-sync/')}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                    {t.syncSetupGuideTitle}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>

                <SettingField
                    settingsKey="syncBackend"
                    title={t.syncBackend}
                    description={t.syncBackendChoiceHint}
                    className="gap-1"
                />

                <div
                    aria-label={t.syncBackend}
                    className="flex flex-wrap items-center gap-2 rounded-md bg-muted/30 p-2"
                    role="group"
                >
                    {backendControlOptions.map((option) => (
                        <BackendButton
                            key={option}
                            active={isBackendOptionActive(option)}
                            onClick={() => selectBackendOption(option)}
                        >
                            {getBackendOptionLabel(option)}
                        </BackendButton>
                    ))}
                </div>

                {selectedBackendGroup && (
                    <div className="space-y-1">
                        <div className="text-sm font-semibold text-foreground">{selectedBackendGroup.title}</div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                            {selectedBackendGroup.description}
                        </p>
                    </div>
                )}

                {syncBackend === 'file' && (
                    <SettingField settingsKey="syncFolderLocation" title={t.syncFolderLocation}>
                        {(controlId) => (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    <input
                                        id={controlId}
                                        type="text"
                                        autoComplete="off"
                                        spellCheck={false}
                                        autoCorrect="off"
                                        autoCapitalize="off"
                                        aria-label={t.syncFolderLocation}
                                        value={syncPath}
                                        onChange={(e) => onSyncPathChange(e.target.value)}
                                        placeholder="/path/to/your/sync/folder"
                                        className="min-w-64 flex-1 bg-muted p-2 rounded text-sm font-mono border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                                    />
                                    <button
                                        onClick={onSaveSyncPath}
                                        disabled={!syncPath.trim() || !isTauri}
                                        className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed whitespace-nowrap"
                                    >
                                        {t.savePath}
                                    </button>
                                    <button
                                        onClick={onBrowseSyncPath}
                                        disabled={!isTauri}
                                        className="px-4 py-2 bg-secondary text-secondary-foreground rounded-md text-sm font-medium hover:bg-secondary/90 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {t.browse}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={onTestSyncPath}
                                        disabled={!syncPath.trim() || !isTauri || isTestingSyncPath}
                                        aria-busy={isTestingSyncPath}
                                        className="px-4 py-2 bg-secondary text-secondary-foreground rounded-md text-sm font-medium hover:bg-secondary/90 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {isTestingSyncPath ? t.testingFolder : t.testFolder}
                                    </button>
                                </div>
                                <p className="text-xs text-muted-foreground">{t.pathHint}</p>
                            </>
                        )}
                    </SettingField>
                )}

                {isSelfHostedSelected && renderSelfHostedCloudPanel({
                    calendarFeedBusy,
                    calendarFeedUrl,
                    cloudAllowInsecureHttp,
                    cloudRememberToken,
                    cloudTestState,
                    cloudToken,
                    cloudUrl,
                    cloudUrlError,
                    isTauri,
                    isTestingCloud,
                    onCloudAllowInsecureHttpChange,
                    onCloudRememberTokenChange,
                    onCloudTokenChange,
                    onCloudUrlChange,
                    onCopyCalendarFeedUrl,
                    onGenerateCalendarFeed,
                    onRevokeCalendarFeed,
                    onSaveCloud,
                    onTestCloudConnection,
                    t,
                })}

            </div>
        </section>
    );
}
