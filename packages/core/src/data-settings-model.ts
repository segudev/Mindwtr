


import { getArchiveRetentionPreview, isArchiveRetentionDays } from './archive-retention';
import { isDiagnosticsLoggingEnabled } from './diagnostics-log';
import { getDocsGuideUrl } from './docs-guidance';
import { createSyncSettingsTranslator } from './sync-settings-model';
import type { AppSettings, Project, Section, Task } from './types';

type Translate = (key: string) => string;


export type DataSettingsEdit = { type: 'debugLogging'; value: boolean }
    | { type: 'archiveRetentionDays'; value: number };

export type ArchiveRetentionCard = {
    title: string; description: string; safety: string; current: string; days: number; daysLabel: string; invalid: string;
    save: string; never: { label: string; edit: DataSettingsEdit }; saveFailed: string;
};

export type DataSettingsModel = {
    title: string;
    backup: {

        title: string; foldDescription: string; exportLabel: string; description: string; failed: string;

        errorTitle: string;
        csvLabel: string; csvDescription: string; csvFailed: string;
        restoreFileLabel: string; restoreFileDescription: string;
        mergeLabel: string; mergeDescription: string; mergeFailed: string; snapshotsLabel: string; restoreLabel: string;

        restoreFailed: string;


    };


    archiveRetention: ArchiveRetentionCard;

    diagnostics: {
        title: string;


        debugLogging: { label: string; description: string; value: boolean; edit: DataSettingsEdit };
        shareLog: { label: string; description: string } | null;
        clearLog: { label: string } | null;

        toastTitle: string;
        logMissing: string;
        shareUnavailable: string;
        logCleared: string;
        logClearFailed: string;
    };
};


export const archiveRetentionDaysOf = (settings: AppSettings): number => {
    const days = settings.gtd?.archiveRetentionDays;
    return isArchiveRetentionDays(days) ? days : 0;
};

export function buildArchiveRetentionCard(settings: AppSettings, t: Translate): ArchiveRetentionCard {
    const tr = createSyncSettingsTranslator(t);
    const days = archiveRetentionDaysOf(settings);
    return {
        title: tr('settings.archiveRetention'),
        description: tr('settings.archiveRetentionDesc'),
        safety: tr('settings.archiveRetentionSafety'),
        current: `${tr('settings.archiveRetentionCurrent')}: ${days > 0
            ? tr('settings.archiveRetentionDays', { days }) : tr('settings.archiveRetentionNever')}`,
        days,
        daysLabel: tr('settings.archiveRetentionDaysLabel'),
        invalid: tr('settings.archiveRetentionInvalid'),
        save: tr('settings.archiveRetentionSave'),
        never: { label: tr('settings.archiveRetentionNever'), edit: { type: 'archiveRetentionDays', value: 0 } },
        saveFailed: tr('settings.archiveRetentionSaveFailed'),
    };
}


export type DataSettingsGuide = { title: string; description: string; url: string };

export const buildArchiveRetentionGuide = (t: Translate): DataSettingsGuide => ({
    title: t('settings.archiveRetentionLearnMore'),
    description: t('settings.archiveRetention'),
    url: getDocsGuideUrl('data-sync/data-lifecycle'),
});

export type ArchiveRetentionReview = {
    days: number; title: string; description: string; counts: string; legacy: string; heading: string; lines: string[];
    cancel: string; confirm: string; edit: DataSettingsEdit;
};


export function buildArchiveRetentionReview(
    data: { tasks: Task[]; projects: Project[]; sections: Section[]; settings: AppSettings },
    nextDays: number,
    t: Translate,
    nowMs = Date.now(),
): ArchiveRetentionReview | null {
    const days = archiveRetentionDaysOf(data.settings);
    if (!(nextDays > 0 && (days === 0 || nextDays < days))) return null;
    const tr = createSyncSettingsTranslator(t);
    const preview = getArchiveRetentionPreview(data, nextDays, nowMs);
    const taskTitles = new Map(data.tasks.map((task) => [task.id, task.title]));
    const projectTitles = new Map(data.projects.map((project) => [project.id, project.title]));
    const sectionTitles = new Map(data.sections.map((section) => [section.id, section.title]));
    const lines = [
        ...preview.projectIds.map((id) => `${tr('projects.title')}: ${projectTitles.get(id) ?? id}`),
        ...preview.sectionIds.map((id) => `${tr('settings.archiveRetentionSection')}: ${sectionTitles.get(id) ?? id}`),
        ...preview.taskIds.map((id) => `${tr('calendar.tasks')}: ${taskTitles.get(id) ?? id}`),
    ];
    return {
        days: nextDays,
        title: tr('settings.archiveRetentionConfirmTitle'),
        description: tr('settings.archiveRetentionConfirmDescription', { days: nextDays }),
        counts: tr('settings.archiveRetentionCounts', {
            tasks: preview.taskIds.length, projects: preview.projectIds.length, sections: preview.sectionIds.length,
        }),
        legacy: tr('settings.archiveRetentionLegacyCount', { count: preview.legacyTaskIds.length + preview.legacyProjectIds.length }),
        heading: lines.length ? tr('settings.archiveRetentionCandidates') : tr('settings.archiveRetentionNoCandidates'),
        lines,
        cancel: tr('common.cancel'),
        confirm: tr('settings.archiveRetentionConfirmAction'),
        edit: { type: 'archiveRetentionDays', value: nextDays },
    };
}

export function buildDataSettingsModel(settings: AppSettings, t: Translate): DataSettingsModel {
    const on = isDiagnosticsLoggingEnabled(settings);
    const tr = createSyncSettingsTranslator(t);
    return {
        title: t('settings.data'),
        backup: {
            title: t('settings.backup'),
            foldDescription: t('settings.backupDesc'),
            exportLabel: t('settings.exportBackup'),
            description: t('settings.saveToSyncFolder'),
            failed: t('settings.backupMobile.failedToExportBackup'),
            errorTitle: tr('settings.syncMobile.error'),
            csvLabel: t('settings.exportCsv'),
            csvDescription: t('settings.exportCsvDesc'),
            csvFailed: t('settings.exportCsvFailed'),
            restoreFileLabel: tr('settings.syncMobile.restoreBackup'),
            restoreFileDescription: tr('settings.syncMobile.replaceLocalDataFromABackupJsonFile'),
            mergeLabel: t('settings.mergeBackup'),
            mergeDescription: t('settings.mergeBackupDesc'),
            mergeFailed: t('settings.mergeBackupFailed'),
            snapshotsLabel: t('settings.recoverySnapshots'),
            restoreLabel: t('settings.recoverySnapshotsRestore'),
            restoreFailed: t('settings.backupMobile.restoreFailed'),
        },
        archiveRetention: buildArchiveRetentionCard(settings, t),
        diagnostics: {
            title: t('settings.diagnostics'),
            debugLogging: {
                label: t('settings.debugLogging'),
                description: t('settings.debugLoggingDesc'),
                value: on,
                edit: { type: 'debugLogging', value: !on },
            },
            shareLog: on ? { label: t('settings.shareLog'), description: t('settings.logFile') } : null,
            clearLog: on ? { label: t('settings.clearLog') } : null,
            toastTitle: t('settings.debugLogging'),
            logMissing: t('settings.logMissing'),
            shareUnavailable: t('settings.shareUnavailable'),
            logCleared: t('settings.logCleared'),
            logClearFailed: t('settings.logClearFailed'),
        },
    };
}


export const isDataSettingStored = (settings: AppSettings, edit: DataSettingsEdit): boolean => (
    edit.type === 'archiveRetentionDays' ? archiveRetentionDaysOf(settings) === edit.value
        : isDiagnosticsLoggingEnabled(settings) === edit.value
);


export const buildDataSettingsUpdate = (settings: AppSettings, edit: Exclude<DataSettingsEdit, { type: 'archiveRetentionDays' }>): Partial<AppSettings> => ({ diagnostics: { ...(settings.diagnostics ?? {}), loggingEnabled: edit.value } });
