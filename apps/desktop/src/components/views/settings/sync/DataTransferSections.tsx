import { useState } from 'react';
import { SettingsDisclosureCard } from '../SettingRow';
import type { SettingsDataPageProps } from './types';

type BackupSectionProps = Pick<
    SettingsDataPageProps,
    | 't'
    | 'transferAction'
    | 'onExportBackup'
    | 'onExportCsv'
    | 'onRestoreBackup'
    | 'onMergeBackup'
>;

function TransferActionButton({
    description,
    label,
    onClick,
    settingsKey,
    statusText,
    disabled,
}: {
    description: string;
    label: string;
    onClick: () => void;
    settingsKey?: string;
    statusText?: string | null;
    disabled: boolean;
}) {
    return (
        <button
            type="button"
            data-settings-key={settingsKey}
            onClick={onClick}
            disabled={disabled}
            className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50"
        >
            <div>
                <div className="text-sm font-medium text-foreground">{label}</div>
                <div className="text-xs text-muted-foreground">{description}</div>
            </div>
            <div className="text-xs text-muted-foreground">{statusText}</div>
        </button>
    );
}

export function BackupSection({
    onExportBackup,
    onExportCsv,
    onMergeBackup,
    onRestoreBackup,
    t,
    transferAction,
}: BackupSectionProps) {
    const disabled = transferAction !== null;
    const [open, setOpen] = useState(false);

    return (
        <SettingsDisclosureCard
            sectionKey="backup"
            title={t.backup}
            description={t.backupDesc}
            open={open}
            onToggle={() => setOpen((prev) => !prev)}
        >
            <TransferActionButton
                disabled={disabled}
                settingsKey="exportBackup"
                label={t.exportBackup}
                description={t.exportBackupDesc}
                statusText={transferAction === 'export' ? t.syncing : null}
                onClick={() => void onExportBackup()}
            />
            <TransferActionButton
                disabled={disabled}
                settingsKey="exportCsv"
                label={t.exportCsv}
                description={t.exportCsvDesc}
                statusText={transferAction === 'export:csv' ? t.syncing : null}
                onClick={() => void onExportCsv()}
            />
            <TransferActionButton
                disabled={disabled}
                settingsKey="restoreBackup"
                label={t.restoreBackup}
                description={t.restoreBackupDesc}
                statusText={transferAction === 'restore' ? t.syncing : null}
                onClick={() => void onRestoreBackup()}
            />
            <TransferActionButton
                disabled={disabled}
                settingsKey="mergeBackup"
                label={t.mergeBackup}
                description={t.mergeBackupDesc}
                statusText={transferAction === 'merge' ? t.syncing : null}
                onClick={() => void onMergeBackup()}
            />
        </SettingsDisclosureCard>
    );
}
