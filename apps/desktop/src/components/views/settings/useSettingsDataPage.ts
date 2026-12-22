import { useCallback, useMemo, useState } from 'react';
import { safeFormatDate, useTaskStore, type AppData } from '@mindwtr/core';

import { clearLog, saveLogCopy } from '../../../lib/app-log';
import { reportError } from '../../../lib/report-error';
import { SyncService } from '../../../lib/sync-service';
import { useUiStore } from '../../../store/ui-store';
import type { ConfirmationRequestOptions } from '../../../hooks/useConfirmDialog';
import type { SettingsLabels } from './labels';
import type { SettingsDataPageProps, SettingsDataTransferProps } from './sync/types';

type UseSettingsDataPageOptions = {
    isTauri: boolean;
    logPath: string;
    cancelLabel: string;
    translate: (key: string) => string;
    showSaved: () => void;
    requestConfirmation: (options: ConfirmationRequestOptions) => Promise<boolean>;
    t: Pick<
        SettingsLabels,
        | 'attachmentsCleanupPendingDeletesConfirm'
        | 'attachmentsCleanupPendingDeletesConfirmAction'
        | 'attachmentsCleanupPendingDeletesConfirmTitle'
    >;

    dataTransferProps: SettingsDataTransferProps;
};


export function useSettingsDataPage({
    isTauri,
    logPath,
    cancelLabel,
    translate,
    showSaved,
    requestConfirmation,
    t,
    dataTransferProps,
}: UseSettingsDataPageOptions): Omit<SettingsDataPageProps, 't'> {
    const [isCleaningAttachments, setIsCleaningAttachments] = useState(false);
    const settings =
        useTaskStore((state) => state.settings) ?? ({} as AppData['settings']);
    const updateSettings = useTaskStore((state) => state.updateSettings);
    const showToast = useUiStore((state) => state.showToast);

    const loggingEnabled = settings?.diagnostics?.loggingEnabled === true;
    const attachmentsLastCleanupAt = settings?.attachments?.lastCleanupAt;
    const pendingRemoteDeleteCount =
        settings?.attachments?.pendingRemoteDeletes?.length ?? 0;

    const attachmentsLastCleanupDisplay = useMemo(() => {
        if (!attachmentsLastCleanupAt) return '';
        return safeFormatDate(attachmentsLastCleanupAt, 'Pp');
    }, [attachmentsLastCleanupAt]);

    const onToggleLogging = useCallback(async () => {
        const nextEnabled = !loggingEnabled;
        await updateSettings({
            diagnostics: {
                ...(settings?.diagnostics ?? {}),
                loggingEnabled: nextEnabled,
            },
        })
            .then(showSaved)
            .catch((error) =>
                reportError('Failed to update logging settings', error),
            );
    }, [loggingEnabled, settings?.diagnostics, showSaved, updateSettings]);

    const onClearLog = useCallback(async () => {
        await clearLog();
        showSaved();
    }, [showSaved]);

    const onSaveLog = useCallback(async () => {
        try {
            const result = await saveLogCopy();
            if (result === 'saved') showSaved();
            else if (result === 'missing') showToast(translate('settings.logMissing'), 'info');
        } catch (error) {
            reportError('Failed to save a copy of the log', error);
        }
    }, [showSaved, showToast, translate]);

    const onRunAttachmentsCleanup = useCallback(async () => {
        if (!isTauri) return;
        try {
            setIsCleaningAttachments(true);
            await SyncService.cleanupAttachmentsNow();
        } catch (error) {
            reportError('Attachment cleanup failed', error);
        } finally {
            setIsCleaningAttachments(false);
        }
    }, [isTauri]);

    const onClearPendingRemoteDeletes = useCallback(async () => {
        if (pendingRemoteDeleteCount === 0) return;
        const confirmed = await requestConfirmation({
            title: t.attachmentsCleanupPendingDeletesConfirmTitle,
            description: t.attachmentsCleanupPendingDeletesConfirm,
            confirmLabel: t.attachmentsCleanupPendingDeletesConfirmAction,
            destructive: true,
            cancelLabel,
        });
        if (!confirmed) return;
        await updateSettings({
            attachments: {
                ...(settings?.attachments ?? {}),
                pendingRemoteDeletes: undefined,
            },
        })
            .then(showSaved)
            .catch((error) =>
                reportError('Failed to clear pending attachment deletes', error),
            );
    }, [
        cancelLabel,
        pendingRemoteDeleteCount,
        requestConfirmation,
        settings?.attachments,
        showSaved,
        t.attachmentsCleanupPendingDeletesConfirm,
        t.attachmentsCleanupPendingDeletesConfirmAction,
        t.attachmentsCleanupPendingDeletesConfirmTitle,
        updateSettings,
    ]);

    return {
        isTauri,
        loggingEnabled,
        logPath,
        onToggleLogging,
        onClearLog,
        onSaveLog,
        ...dataTransferProps,
        attachmentsLastCleanupDisplay,
        pendingRemoteDeleteCount,
        onClearPendingRemoteDeletes,
        onRunAttachmentsCleanup,
        isCleaningAttachments,
    };
}
