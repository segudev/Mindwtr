


import { createImportDiagnostics, formatImportDiagnostic, type ImportDiagnostic, type ImportDiagnosticTranslator } from './import-diagnostics';

type Translate = ImportDiagnosticTranslator;
const join = (details: (string | null)[]): string => details.filter((line) => line !== null).join('\n');


export function buildBackupPreviewSummary(validation: {
    metadata?: { backupAt?: string | null; fileName?: string | null; taskCount?: number; projectCount?: number } | null;
    diagnostics?: readonly ImportDiagnostic[];
    warnings?: readonly string[];
}, effect: string, t: Translate): string {
    const warningDiagnostics = validation.diagnostics ?? createImportDiagnostics(validation.warnings ?? [], 'warning');
    const warnings = warningDiagnostics
        .filter((diagnostic) => diagnostic.severity === 'warning')
        .map((diagnostic) => formatImportDiagnostic(diagnostic, t));
    return join([
        validation.metadata?.backupAt
            ? t('settings.backupMobile.backupDateLabel', { backupDate: new Date(validation.metadata.backupAt).toLocaleString() })
            : validation.metadata?.fileName
                ? t('settings.backupMobile.fileLabel', { fileName: validation.metadata.fileName })
                : null,
        t('settings.backupMobile.backupPreviewCounts', { taskCount: validation.metadata?.taskCount ?? 0, projectCount: validation.metadata?.projectCount ?? 0 }),
        effect,
        ...(warnings.length > 0 ? ['', ...warnings] : []),
    ]);
}

export const buildMergeResultMessage = (merged: { added: number; updated: number }, snapshotName: string, t: Translate): string => [
    t('settings.mergeBackupSummary', { addedCount: merged.added, updatedCount: merged.updated }),
    t('settings.backupMobile.recoverySnapshotSaved', { snapshotName }),
].join('\n');
