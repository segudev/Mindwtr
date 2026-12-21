import { fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BackupSection, ImportSection } from './DataTransferSections';

const labels = {
    backup: 'Backup',
    backupDesc: 'Export, restore or merge a backup.',
    importData: 'Import Data',
    importDataDesc: 'Import exports from other apps.',
    gettingStartedContentAction: 'Localized Getting Started recovery',
    gettingStartedContentDesc: 'Localized guided setup description.',
    importSetupGuideTitle: 'Localized import guide',
    exportBackup: 'Export Backup',
    exportBackupDesc: 'Save backup.',
    restoreBackup: 'Restore Backup',
    restoreBackupDesc: 'Restore backup.',
    mergeBackup: 'Merge Backup',
    mergeBackupDesc: 'Merge a backup.',
    importTodoist: 'Import from Todoist',
    importTodoistDesc: 'Import Todoist exports.',
    importTickTick: 'Import from TickTick',
    importTickTickDesc: 'Import TickTick exports.',
    importDgt: 'Import from DGT GTD',
    importDgtDesc: 'Import DGT GTD exports.',
    importOmniFocus: 'Import from OmniFocus',
    importOmniFocusDesc: 'Import OmniFocus exports.',
    importMicrosoftTodo: 'Import from Microsoft To Do',
    importMicrosoftTodoDesc: 'Import a Tasks CSV exported from classic Outlook for Windows.',
    importMindwtrCsv: 'Import from Mindwtr CSV',
    importMindwtrCsvDesc: 'Import a Mindwtr CSV file.',
    syncing: 'Working...',
};

const backupProps = {
    t: labels,
    transferAction: null,
    onExportBackup: vi.fn(),
    onExportCsv: vi.fn(),
    onExportTaskNotes: vi.fn(),
    onRestoreBackup: vi.fn(),
    onMergeBackup: vi.fn(),
    onAddGettingStartedContent: vi.fn(),
} as unknown as ComponentProps<typeof BackupSection>;

const importProps = {
    t: labels,
    transferAction: null,
    onImportTodoist: vi.fn(),
    onImportTickTick: vi.fn(),
    onImportDgt: vi.fn(),
    onImportOmniFocus: vi.fn(),
    onImportMicrosoftTodo: vi.fn(),
    onImportMindwtrCsv: vi.fn(),
} as unknown as ComponentProps<typeof ImportSection>;


function expandRows(getByRole: ReturnType<typeof render>['getByRole'], name: RegExp) {
    fireEvent.click(getByRole('button', { name }));
}

describe('BackupSection', () => {
    it('offers merging a backup beside restoring one', () => {
        const onMergeBackup = vi.fn();
        const onRestoreBackup = vi.fn();
        const { getByRole } = render(
            <BackupSection
                {...backupProps}
                onMergeBackup={onMergeBackup}
                onRestoreBackup={onRestoreBackup}
            />
        );
        expandRows(getByRole, /^backup/i);

        fireEvent.click(getByRole('button', { name: /merge backup/i }));

        expect(onMergeBackup).toHaveBeenCalledTimes(1);
        expect(onRestoreBackup).not.toHaveBeenCalled();
    });

    it('exposes a recovery action for Getting Started content', () => {
        const onAddGettingStartedContent = vi.fn();
        const { getByRole, getByText } = render(
            <BackupSection
                {...backupProps}
                onAddGettingStartedContent={onAddGettingStartedContent}
            />
        );
        expandRows(getByRole, /^backup/i);

        fireEvent.click(getByRole('button', { name: /localized getting started recovery/i }));

        expect(onAddGettingStartedContent).toHaveBeenCalledTimes(1);
        expect(getByText('Localized guided setup description.')).toBeTruthy();
    });
});

describe('ImportSection', () => {
    it('calls the TickTick import action', () => {
        const onImportTickTick = vi.fn();
        const { getByRole } = render(
            <ImportSection
                {...importProps}
                onImportTickTick={onImportTickTick}
            />
        );
        expandRows(getByRole, /^import data/i);

        fireEvent.click(getByRole('button', { name: /import from ticktick/i }));

        expect(onImportTickTick).toHaveBeenCalledTimes(1);
    });
});
