import { isUpNoteHref, showExternalLinkFailure } from '../../lib/external-link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Attachment, areDraftAttachmentsDirty,  enrichAttachmentLinkTitle, findLiveAttachmentResourceReferences, generateUUID, getBareHttpUrl, isAttachmentLocalResourceReferenced, normalizeAttachmentCleanupUri, normalizeLinkAttachmentInput, parseAttachmentLinkBatch, planAttachmentDraftSettlement, useTaskStore, type Task } from '@mindwtr/core';
import { dataDir } from '@tauri-apps/api/path';
import { BaseDirectory, readTextFile } from '@tauri-apps/plugin-fs';
import { importDroppedFileAttachment, importPickedFileAttachment, pickFolderLinkAttachment } from '../../lib/attachment-import';
import { normalizeAttachmentPathForUrl, resolveAttachmentReadPath } from '../../lib/attachment-paths';
import { normalizeAttachmentInput } from '../../lib/attachment-utils';
import { openAttachmentTarget } from '../../lib/open-attachment-target';
import { isTauriRuntime } from '../../lib/runtime';
import { loadDesktopLinkTitle } from '../../lib/link-title';
import {
    fetchWebCloudAttachmentText,
    openWebCloudAttachment,
} from '../../lib/web-attachment-source';
import { logInfo, logWarn } from '../../lib/app-log';
import { createWebAttachmentDraft, getWebAttachmentUploadTarget, pickBrowserAttachmentFiles, webAttachmentUploadMessage } from '../../lib/web-attachment-upload';
import { getManagedPath } from '../../lib/managed-paths';
import { ATTACHMENTS_DIR_NAME } from '../../lib/sync-service-utils';
import {
    isImageAttachment,
    isTextAttachment,
    resolveAttachmentSource,
} from './task-item-attachment-utils';

type UseTaskItemAttachmentsProps = {
    task: Task;
    t: (key: string) => string;
};

const attachmentFileIdentity = (attachment: Attachment) => attachment.kind === 'file' && attachment.uri
    ? normalizeAttachmentCleanupUri(attachment.uri) ?? attachment.uri
    : undefined;

const deleteOrphanedAttachmentFiles = async (orphaned: Attachment[]): Promise<void> => {
    
    if (!isTauriRuntime()) return;
    const fileOrphans = orphaned.filter((a) => a.kind === 'file');
    if (fileOrphans.length === 0) return;
    try {
        const managedDir = normalizeAttachmentPathForUrl(await getManagedPath(ATTACHMENTS_DIR_NAME));
        const managedDirPrefix = `${managedDir}/`;
        const { remove } = await import('@tauri-apps/plugin-fs');
        for (const attachment of fileOrphans) {

            const normalizedUri = normalizeAttachmentPathForUrl(attachment.uri);
            if (!normalizedUri.startsWith(managedDirPrefix)) continue;
            const fileName = normalizedUri.slice(managedDirPrefix.length).split(/[?#]/, 1)[0];
            if (!fileName || fileName.includes('/')) continue;
            if (fileName !== attachment.id && !fileName.startsWith(`${attachment.id}.`)) continue;
            const { _allTasks: tasks, _allProjects: projects } = useTaskStore.getState();
            if (isAttachmentLocalResourceReferenced(attachment, findLiveAttachmentResourceReferences({ tasks, projects }))) continue;
            try {
                await remove(attachment.uri);
            } catch (error) {
                void logWarn('Failed to delete orphaned attachment file', {
                    scope: 'attachment',
                    extra: { error: error instanceof Error ? error.message : String(error) },
                });
            }
        }
    } catch (error) {
        void logWarn('Failed to resolve managed attachments dir for cleanup', {
            scope: 'attachment',
            extra: { error: error instanceof Error ? error.message : String(error) },
        });
    }
};

export function useTaskItemAttachments({ task, t }: UseTaskItemAttachmentsProps) {
    const webDraftRef = useRef(createWebAttachmentDraft());
    const importGenerationRef = useRef(0);
    const preparedGenerationRef = useRef<number | null>(null);
    const [pendingFileImports, setPendingFileImports] = useState(0);
    const [editAttachments, setEditAttachments] = useState<Attachment[]>(task.attachments || []);

    const editAttachmentsRef = useRef(editAttachments);
    editAttachmentsRef.current = editAttachments;
    const baselineAttachmentsRef = useRef<Attachment[]>(task.attachments || []);
    const persistedFileSourcesRef = useRef(new Map<string, 'baseline'>());
    const unnamedLinksRef = useRef(new Map<string, Attachment>());

    const attachmentSaveAwaitingDurabilityRef = useRef(false);
    const [attachmentError, setAttachmentError] = useState<string | null>(null);
    const [imageAttachment, setImageAttachment] = useState<Attachment | null>(null);
    const [imageSource, setImageSource] = useState<string | null>(null);
    const [textAttachment, setTextAttachment] = useState<Attachment | null>(null);
    const [textContent, setTextContent] = useState('');
    const [textError, setTextError] = useState<string | null>(null);
    const [textLoading, setTextLoading] = useState(false);
    const [showLinkPrompt, setShowLinkPrompt] = useState(false);
    const [editingLinkAttachmentId, setEditingLinkAttachmentId] = useState<string | null>(null);
    const [linkPromptDefaultValue, setLinkPromptDefaultValue] = useState('');

    const loadTextAttachment = useCallback(async (attachment: Attachment) => {
        if (!isTauriRuntime()) {
            const content = await fetchWebCloudAttachmentText(attachment);
            if (content === null) throw new Error(t('attachments.fileNotSupported'));
            return content;
        }
        const uri = await resolveAttachmentReadPath(attachment.uri, attachment.id);
        if (/^https?:\/\//i.test(uri)) {
            throw new Error(t('attachments.fileNotSupported'));
        }
        const base = await dataDir();
        const normalizedUri = normalizeAttachmentPathForUrl(uri);
        const normalizedBase = normalizeAttachmentPathForUrl(base);
        if (normalizedUri.startsWith(normalizedBase)) {
            const relative = normalizedUri.slice(normalizedBase.length).replace(/^[\\/]/, '');
            return await readTextFile(relative, { baseDir: BaseDirectory.Data });
        }
        return await readTextFile(uri);
    }, [t]);

    const openExternal = useCallback(async (attachment: Attachment) => {
        setAttachmentError(null);
        try {
            if (!isTauriRuntime() && !(attachment.uri || '').trim()) {
                if (!await openWebCloudAttachment(attachment)) throw new Error(t('attachments.fileNotSupported'));
                return;
            }

            await openAttachmentTarget(attachment.uri, attachment.id);
        } catch (error) {
            if (isUpNoteHref(attachment.uri)) {
                setAttachmentError(showExternalLinkFailure(attachment.uri, t));
                return;
            }
            void logWarn('Failed to open attachment', {
                scope: 'attachment',
                extra: { error: error instanceof Error ? error.message : String(error) },
            });
            const message = error instanceof Error ? error.message : String(error);
            setAttachmentError(message || t('attachments.fileNotSupported'));
        }
    }, [t]);

    const closeImage = useCallback(() => {
        setImageAttachment(null);
        setImageSource(null);
    }, []);

    const closeText = useCallback(() => {
        setTextAttachment(null);
        setTextContent('');
        setTextError(null);
        setTextLoading(false);
    }, []);

    const openTextExternally = useCallback(() => {
        if (!textAttachment) return;
        void openExternal(textAttachment);
    }, [textAttachment, openExternal]);

    const openImageExternally = useCallback(() => {
        if (!imageAttachment) return;
        void openExternal(imageAttachment);
    }, [imageAttachment, openExternal]);

    useEffect(() => {
        if (!imageAttachment && !textAttachment) return;
        const handler = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            if (imageAttachment) closeImage();
            if (textAttachment) closeText();
        };
        window.addEventListener('keydown', handler);
        return () => {
            window.removeEventListener('keydown', handler);
        };
    }, [  closeImage, closeText, imageAttachment, textAttachment]);

    const openAttachment = useCallback((attachment: Attachment) => {
        if (!isTauriRuntime() && !attachment.cloudKey && webDraftRef.current.has([attachment])) {
            setAttachmentError(t('attachments.webUploadRetry'));
            return;
        }
        
        if (attachment.kind === 'link') {
            void openExternal(attachment);
            return;
        }
        if (isTextAttachment(attachment)) {
            setTextAttachment(attachment);
            setTextError(null);
            setTextLoading(true);
            void loadTextAttachment(attachment)
                .then((content) => {
                    setTextContent(content);
                })
                .catch((error) => {
                    void logWarn('Failed to read text attachment', {
                        scope: 'attachment',
                        extra: { error: error instanceof Error ? error.message : String(error) },
                    });
                    const message = error instanceof Error ? error.message : String(error);
                    setTextError(message || t('attachments.fileNotSupported'));
                })
                .finally(() => {
                    setTextLoading(false);
                });
            return;
        }
        if (isImageAttachment(attachment)) {
            setImageAttachment(attachment);
            setImageSource(resolveAttachmentSource(attachment.uri));
            return;
        }
        void openExternal(attachment);
    }, [loadTextAttachment, openExternal, t]);

    const addDroppedFileAttachments = useCallback(async (files: File[]): Promise<Attachment[] | null> => {
        
        const generation = importGenerationRef.current;
        const webDraft = webDraftRef.current;
        setAttachmentError(null);
        if (!isTauriRuntime()) {
            const imported = files.map((file) => webDraft.stage(file));
            setEditAttachments((prev) => [...prev, ...imported]);
            void getWebAttachmentUploadTarget().catch((error) => {
                if (generation === importGenerationRef.current) setAttachmentError(webAttachmentUploadMessage(error, t));
            });
            return imported;
        }
        setPendingFileImports((count) => count + 1);
        const imported: Attachment[] = [];
        try {
            for (const file of files) {
                const result = await importDroppedFileAttachment(file);
                if (generation !== importGenerationRef.current) {
                    if ('attachment' in result) void deleteOrphanedAttachmentFiles([result.attachment]);
                    return null;
                }
                if ('errorKey' in result) { setAttachmentError(t(result.errorKey)); continue; }
                imported.push(result.attachment);
                setEditAttachments((prev) => [...prev, result.attachment]);
            }
            return imported;
        } finally {
            if (generation === importGenerationRef.current) setPendingFileImports((count) => Math.max(0, count - 1));
        }
    }, [t]);

    const addFileAttachment = useCallback(async () => {
        
        if (!isTauriRuntime()) {
            const generation = importGenerationRef.current;
            pickBrowserAttachmentFiles((files) => {
                if (generation === importGenerationRef.current) void addDroppedFileAttachments(files);
            });
            return;
        }
        setAttachmentError(null);
        const generation = importGenerationRef.current;
        const { open } = await import('../../lib/native-dialog');
        const selected = await open({ multiple: false, directory: false, title: t('attachments.addFile') });
        if (!selected || typeof selected !== 'string' || generation !== importGenerationRef.current) return;
        setPendingFileImports((count) => count + 1);
        try {
            const result = await importPickedFileAttachment(selected);
            if (generation !== importGenerationRef.current) {
                if ('attachment' in result) void deleteOrphanedAttachmentFiles([result.attachment]);
                return;
            }
            if ('errorKey' in result) { setAttachmentError(t(result.errorKey)); return; }
            setEditAttachments((prev) => [...prev, result.attachment]);
        } finally {
            if (generation === importGenerationRef.current) setPendingFileImports((count) => Math.max(0, count - 1));
        }
    }, [addDroppedFileAttachments, t]);

    const prepareAttachmentsForSave = useCallback(async () => {
        if (pendingFileImports > 0) throw new Error(t('common.loading'));
        const generation = importGenerationRef.current;
        const prepared = await webDraftRef.current.prepareSave(editAttachmentsRef.current, () => generation === importGenerationRef.current);
        if (generation !== importGenerationRef.current) throw new Error(t('attachments.webUploadChanged'));
        preparedGenerationRef.current = generation;
        return prepared;
    }, [pendingFileImports, t]);
    const retainWebAttachmentsBeforeStore = useCallback((attachments: Attachment[]) => {
        if (preparedGenerationRef.current !== importGenerationRef.current) throw new Error(t('attachments.webUploadChanged'));
        webDraftRef.current.retainBeforeStore(attachments);
    }, [t]);

    const addLinkAttachment = useCallback(() => {
        
        setAttachmentError(null);
        setEditingLinkAttachmentId(null);
        setLinkPromptDefaultValue('');
        setShowLinkPrompt(true);
    }, [t]);

    const addFolderLinkAttachment = useCallback(async () => {
        
        if (!isTauriRuntime()) return;
        setAttachmentError(null);
        const attachment = await pickFolderLinkAttachment(t('attachments.linkFolder'));
        if (!attachment) return;
        setEditAttachments((prev) => [...prev, attachment]);
    }, [t]);

    const handleAddLinkAttachment = useCallback((value: string) => {
        const normalized = editingLinkAttachmentId
            ? normalizeLinkAttachmentInput(value)
            : normalizeAttachmentInput(value);
        if (!normalized.uri) return false;
        const now = new Date().toISOString();
        if (editingLinkAttachmentId) {
            unnamedLinksRef.current.delete(editingLinkAttachmentId);
            setEditAttachments((prev) => prev.map((attachment) => (
                attachment.id === editingLinkAttachmentId
                    ? {
                        ...attachment,
                        kind: 'link',
                        title: normalized.title,
                        uri: normalized.uri,

                        mimeType: undefined,
                        size: undefined,
                        cloudKey: undefined,
                        fileHash: undefined,
                        localStatus: undefined,
                        updatedAt: now,
                    }
                    : attachment
            )));
            return true;
        }
        const batch = parseAttachmentLinkBatch(value, true);
        if (batch.invalidLine !== null || batch.entries.length === 0) return false;
        const lines = value.split(/\r\n|\n|\r/).filter((line) => line.trim());
        const added = batch.entries.map((entry, index): Attachment => {
            const attachment = { ...entry, id: generateUUID(), createdAt: now, updatedAt: now };
            if (getBareHttpUrl(lines[index] ?? '')) {
                unnamedLinksRef.current.set(attachment.id, attachment);
            }
            return attachment;
        });
        setEditAttachments((prev) => [...prev, ...added]);
        return true;
    }, [editingLinkAttachmentId]);

    const editLinkAttachment = useCallback((attachment: Attachment) => {

        setAttachmentError(null);
        setEditingLinkAttachmentId(attachment.id);
        setLinkPromptDefaultValue(
            attachment.title && attachment.title !== attachment.uri
                ? `${attachment.title} | ${attachment.uri}`
                : attachment.uri,
        );
        setShowLinkPrompt(true);
    }, []);

    const closeLinkPrompt = useCallback(() => {
        setShowLinkPrompt(false);
        setEditingLinkAttachmentId(null);
        setLinkPromptDefaultValue('');
    }, []);

    const removeAttachment = useCallback((id: string) => {
        unnamedLinksRef.current.delete(id);
        webDraftRef.current.remove(id);
        setAttachmentError(null);
        const now = new Date().toISOString();
        setEditAttachments((prev) =>
            prev.map((a) => (a.id === id ? { ...a, deletedAt: now, updatedAt: now } : a))
        );
    }, []);

    const settleAttachmentFiles = useCallback((committedAttachments: Attachment[]) => {
        const persistedFiles = persistedFileSourcesRef.current;
        for (const attachment of [...baselineAttachmentsRef.current, ...committedAttachments]) {
            const uri = attachmentFileIdentity(attachment);
            if (uri) persistedFiles.set(uri, 'baseline');
        }
        const settlement = planAttachmentDraftSettlement({
            baselineAttachments: baselineAttachmentsRef.current,
            draftAttachments: editAttachmentsRef.current,
            committedAttachments,
        });
        let keptBaselineFile = false;
        const removable = settlement
            .filter(({ attachment }) => {
                const uri = attachmentFileIdentity(attachment);
                const source = uri ? persistedFiles.get(uri) : undefined;
                keptBaselineFile ||= source === 'baseline';
                return source === undefined;
            })
            .map((candidate) => candidate.attachment);
        if (keptBaselineFile && isTauriRuntime()) {
            void logInfo('Persisted task attachment file retained during editor cleanup', {
                scope: 'attachment',
                extra: { releaseCheck: 'v1.3.10/desktop-shared-attachment' },
                force: true,
            });
        }
        if (removable.length > 0) void deleteOrphanedAttachmentFiles(removable);
        baselineAttachmentsRef.current = committedAttachments;
    }, []);

    const beginAttachmentSave = useCallback(() => {
        const attachmentsChanged = areDraftAttachmentsDirty(
            editAttachmentsRef.current,
            { ...task, attachments: baselineAttachmentsRef.current },
        );
        attachmentSaveAwaitingDurabilityRef.current = attachmentsChanged;
        return attachmentsChanged;
    }, [task]);

    const cancelAttachmentSaveBeforeStoreUpdate = useCallback(() => {
        attachmentSaveAwaitingDurabilityRef.current = false;
    }, []);

    const settlePersistedAttachmentSave = useCallback((committedAttachments: Attachment[]) => {
        settleAttachmentFiles(committedAttachments);
        attachmentSaveAwaitingDurabilityRef.current = false;
        if (unnamedLinksRef.current.size === 0) return;
        const committedUnnamedLinks = committedAttachments.filter((attachment) => {
            const original = unnamedLinksRef.current.get(attachment.id);
            if (!original) return false;
            unnamedLinksRef.current.delete(attachment.id);
            return !attachment.deletedAt && attachment.kind === 'link'
                && attachment.title === original.title && attachment.uri === original.uri;
        });
        void (async () => {
            for (const attachment of committedUnnamedLinks) {
                await enrichAttachmentLinkTitle({ kind: 'task', id: task.id }, attachment, loadDesktopLinkTitle).catch(() => undefined);
            }
        })();
    }, [settleAttachmentFiles, task.id]);

    useEffect(() => () => {
        importGenerationRef.current += 1;
        webDraftRef.current.discard();
        if (attachmentSaveAwaitingDurabilityRef.current) return;
        settleAttachmentFiles(baselineAttachmentsRef.current);
    }, [settleAttachmentFiles]);

    const resetAttachmentState = useCallback((attachments: Attachment[] | undefined) => {
        importGenerationRef.current += 1;
        unnamedLinksRef.current.clear();
        webDraftRef.current.discard();
        webDraftRef.current = createWebAttachmentDraft();
        setPendingFileImports(0);
        const nextList = attachments || [];
        if (!attachmentSaveAwaitingDurabilityRef.current) {
            settleAttachmentFiles(nextList);
        }
        setEditAttachments(nextList);
        setAttachmentError(null);
        closeLinkPrompt();
        closeImage();
        closeText();
    }, [ closeImage, closeLinkPrompt, closeText, settleAttachmentFiles]);

    return {
        editAttachments,
        isImportingFiles: pendingFileImports > 0,
        prepareAttachmentsForSave,
        getAttachmentDraftGeneration: () => importGenerationRef.current,
        retainWebAttachmentsBeforeStore,
        setEditAttachments,
        attachmentError,
        setAttachmentError,
        showLinkPrompt,
        setShowLinkPrompt,
        editingLinkAttachmentId,
        linkPromptDefaultValue,
        closeLinkPrompt,
        addFileAttachment,
        addDroppedFileAttachments,
        addLinkAttachment,
        addFolderLinkAttachment,
        editLinkAttachment,
        handleAddLinkAttachment,
        removeAttachment,
        openAttachment,
        beginAttachmentSave,
        cancelAttachmentSaveBeforeStoreUpdate,
        resetAttachmentState,
        settlePersistedAttachmentSave,
        imageAttachment,
        imageSource,
        closeImage,
        textAttachment,
        textContent,
        textError,
        textLoading,
        openTextExternally,
        openImageExternally,
        closeText,
    };
}
