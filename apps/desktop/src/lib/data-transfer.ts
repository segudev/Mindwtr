import {
    addBreadcrumb,
    assertBackupSourceFileSize,
    countActiveRecords,
    createBackupFileName,
    flushPendingSave,
    serializeBackupData,
    type AppData,
    type BackupValidation,
    type MergeResult,
    type Task,
    useTaskStore,
} from '@mindwtr/core';
import {
    parseImportSource,
    runImport,
    type DataTransferBoundaries,
} from '@mindwtr/core/import-runner';
import { serializeMindwtrCsv } from '@mindwtr/core/mindwtr-csv-export';


import { SyncService } from './sync-service';
import { tauriStorage } from './storage-adapter';
import { webStorage } from './storage-adapter-web';
import { isTauriRuntime } from './runtime';
import { logError, logInfo } from './app-log';

export type DesktopTransferDocument = {
    fileName: string;
    lastModified?: number | null;
    text?: string;
};

type DesktopTransferResult = {
    snapshotName: string | null;
};

const toCountExtra = (data: AppData): Record<string, string> => {
    const counts = countActiveRecords(data);
    return {
        tasks: String(counts.tasks),
        projects: String(counts.projects),
        sections: String(counts.sections),
        areas: String(counts.areas),
        people: String(counts.people),
    };
};

const getStorage = () => (isTauriRuntime() ? tauriStorage : webStorage);

const getLocalChangeAt = (): number => useTaskStore.getState().lastDataChangeAt;

const basename = (value: string): string => {
    const parts = String(value || '').split(/[\\/]/u);
    return parts[parts.length - 1] || value;
};

const pickBrowserFile = (accept: string): Promise<File | null> => new Promise((resolve) => {
    if (typeof document === 'undefined') {
        resolve(null);
        return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
});

const pickTransferDocument = async (
    options: {
        accept: string;
        extensions: string[];
        title: string;
    }
): Promise<DesktopTransferDocument | null> => {
    if (isTauriRuntime()) {
        const { open } = await import('./native-dialog');
        const selected = await open({
            filters: [{ name: options.title, extensions: options.extensions }],
            multiple: false,
            title: options.title,
        });
        if (!selected || typeof selected !== 'string') return null;
        const { readTextFile, stat } = await import('@tauri-apps/plugin-fs');
        const info = await stat(selected);
        assertBackupSourceFileSize(info.size);
        return {
            text: await readTextFile(selected),
            fileName: basename(selected),
            lastModified: info.mtime?.getTime() ?? null,
        };
    }

    const file = await pickBrowserFile(options.accept);
    if (!file) return null;
    assertBackupSourceFileSize(file.size);
    return {
        text: await file.text(),
        fileName: file.name,
        lastModified: file.lastModified,
    };
};

const downloadTextFile = async (
    fileName: string,
    text: string,
    format: { name: string; extension: string; mimeType: string } = { name: 'JSON', extension: 'json', mimeType: 'application/json' },
): Promise<boolean> => {
    if (isTauriRuntime()) {
        const { save } = await import('./native-dialog');
        const selected = await save({
            defaultPath: fileName,
            filters: [{ name: format.name, extensions: [format.extension] }],
            title: 'Export backup',
        });
        if (!selected || typeof selected !== 'string') return false;
        const { writeTextFile } = await import('@tauri-apps/plugin-fs');
        await writeTextFile(selected, text);
        return true;
    }

    if (typeof window === 'undefined' || typeof document === 'undefined') {
        throw new Error('Browser download is unavailable in this environment.');
    }

    const blob = new Blob([text], { type: format.mimeType });
    const url = window.URL.createObjectURL(blob);
    try {
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
    } finally {
        window.URL.revokeObjectURL(url);
    }
    return true;
};

const desktopBoundaries: DataTransferBoundaries = {
    flushPendingSave,
    getCurrentChangeAt: getLocalChangeAt,
    readCurrentData: () => getStorage().getData(),
    createRecoverySnapshot: async () => (
        isTauriRuntime() ? SyncService.createDataSnapshot() : null
    ),
    persistData: async (data) => {
        await getStorage().saveData(data);
    },
    refreshData: () => useTaskStore.getState().fetchData({ silent: true }),
    onStale: ({ operation: staleOperation, localSnapshotChangeAt, currentChangeAt }) => {
        void logInfo('Data transfer aborted after local data changed', {
            scope: 'transfer',
            extra: {
                operation: staleOperation,
                snapshotChangeAt: String(localSnapshotChangeAt),
                currentChangeAt: String(currentChangeAt),
            },
        });
    },
};

export const createDesktopRecoverySnapshot = async (): Promise<string | null> => {
    await flushPendingSave();
    const localSnapshotChangeAt = getLocalChangeAt();
    const nativeRuntime = isTauriRuntime();
    const snapshotName = nativeRuntime ? await SyncService.createDataSnapshot() : null;
    if (nativeRuntime && !snapshotName) {
        throw new Error('Could not create a recovery snapshot. Try again.');
    }
    if (getLocalChangeAt() !== localSnapshotChangeAt) {
        throw new Error('Local data changed while creating the recovery snapshot. Try again.');
    }
    return snapshotName;
};

export const exportDesktopBackup = async (data: AppData): Promise<void> => {
    addBreadcrumb('transfer:export');
    void logInfo('Backup export started', {
        scope: 'transfer',
        extra: {
            operation: 'exportBackup',
            source: 'local',
        },
    });
    try {
        await flushPendingSave();
        await downloadTextFile(createBackupFileName(), serializeBackupData(data));
        void logInfo('Backup export complete', {
            scope: 'transfer',
            extra: {
                operation: 'exportBackup',
                source: 'local',
                ...toCountExtra(data),
            },
        });
    } catch (error) {
        void logError(error, { scope: 'transfer', extra: { operation: 'exportBackup' } });
        throw error;
    }
};


export const exportDesktopCsv = async (data: AppData, tasks?: readonly Task[]): Promise<boolean> => {
    addBreadcrumb('transfer:export');
    void logInfo('CSV export started', {
        scope: 'transfer',
        extra: { operation: 'exportCsv', source: 'local' },
    });
    try {
        await flushPendingSave();
        const completed = await downloadTextFile(
            createBackupFileName().replace(/\.json$/u, tasks ? '-filtered.csv' : '.csv'),
            serializeMindwtrCsv(data, tasks ? { tasks } : {}),
            { name: 'CSV', extension: 'csv', mimeType: 'text/csv' },
        );
        if (!completed) return false;
        void logInfo('CSV export complete', {
            scope: 'transfer',
            extra: { operation: 'exportCsv', source: 'local', ...toCountExtra(data) },
        });
        return true;
    } catch (error) {
        void logError(error, { scope: 'transfer', extra: { operation: 'exportCsv' } });
        throw error;
    }
};

export const inspectDesktopBackup = async (
    appVersion?: string | null,
): Promise<BackupValidation | null> => {
    const document = await pickTransferDocument({
        accept: '.json,application/json',
        extensions: ['json'],
        title: 'Mindwtr Backup',
    });
    if (!document?.text) return null;
    return parseImportSource('backup', {
        appVersion,
        fileName: document.fileName,
        lastModified: document.lastModified,
        text: document.text,
    });
};


const desktopLog = { logInfo, logError };

export const restoreDesktopBackup = async (data: AppData): Promise<DesktopTransferResult> => {
    const { snapshotName } = await runImport('backup', data, desktopBoundaries, desktopLog);
    return { snapshotName };
};

export const mergeDesktopBackup = (
    data: AppData
): Promise<DesktopTransferResult & { result: MergeResult }> =>
    runImport('backup-merge', data, desktopBoundaries, desktopLog);
