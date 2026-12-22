export type ImportDiagnosticSeverity = 'error' | 'warning';

export type ImportDiagnosticCode =
    | 'adjusted-records'
    | 'backup-empty-active-records'
    | 'backup-newer-version'
    | 'backup-older-version'
    | 'backup-source-size-unknown'
    | 'backup-source-too-large'
    | 'parse-failed';

export type ImportDiagnostic = {
    code: ImportDiagnosticCode;
    params: Record<string, number | string>;
    severity: ImportDiagnosticSeverity;
};

export const createImportDiagnostics = (
    messages: readonly string[],
    severity: ImportDiagnosticSeverity,
): ImportDiagnostic[] => messages.map((): ImportDiagnostic => (
    severity === 'error'
        ? { code: 'parse-failed', params: {}, severity }
        : { code: 'adjusted-records', params: { count: 1 }, severity }
));

export type ImportDiagnosticTranslator = (
    key: string,
    values?: Record<string, number | string>,
) => string;

const DIAGNOSTIC_KEYS: Record<ImportDiagnosticCode, string> = {
    'adjusted-records': 'settings.importDiagnostics.adjustedRecords',
    'backup-empty-active-records': 'settings.backupDiagnostics.noActiveRecords',
    'backup-newer-version': 'settings.backupDiagnostics.newerVersion',
    'backup-older-version': 'settings.backupDiagnostics.olderVersion',
    'backup-source-size-unknown': 'settings.backupDiagnostics.unknownSize',
    'backup-source-too-large': 'settings.backupDiagnostics.tooLarge',
    'parse-failed': 'settings.importDiagnostics.cannotRead',
};

export const formatImportDiagnostic = (
    diagnostic: ImportDiagnostic,
    translate: ImportDiagnosticTranslator,
): string => translate(DIAGNOSTIC_KEYS[diagnostic.code], diagnostic.params);
