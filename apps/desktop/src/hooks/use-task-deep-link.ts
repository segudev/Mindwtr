import { useEffect, useRef, useState } from 'react';
import { isEntityOpenUrl, parseEntityOpenUrl, translateWithFallback, useTaskStore, type EntityOpenPayload } from '@mindwtr/core';
import { logInfo, logWarn } from '../lib/app-log';
import { runAfterTaskEditExit } from '../components/Task/task-edit-session';
import { dispatchNavigateEvent, OpenAttachmentEntityEvent } from '../lib/navigation-events';
import { useUiStore } from '../store/ui-store';


export function useTaskDeepLink(dataReady: boolean, enabled: boolean, t: (key: string) => string) {
    const [pending, setPending] = useState<EntityOpenPayload & { source: 'attachment' | 'external' } | null>(null);
    const [openTaskId, setOpenTaskId] = useState<string | null>(null);
    const linkedTask = useTaskStore((state) => openTaskId ? state._tasksById.get(openTaskId) : undefined);
    const projects = useTaskStore((state) => state.projects);
    const error = useTaskStore((state) => state.error);
    const loadFailed = useRef(false);

    useEffect(() => {
        const receive = (event: Event) => {
            if (event instanceof OpenAttachmentEntityEvent) setPending({ ...event.entity, source: 'attachment' });
        };
        window.addEventListener(OpenAttachmentEntityEvent.eventName, receive);
        return () => window.removeEventListener(OpenAttachmentEntityEvent.eventName, receive);
    }, []);

    useEffect(() => {
        if (!enabled) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        let delivered = false;
        const receive = (urls: string[]) => {
            if (disposed) return;
            delivered = true;
            const url = urls.find(isEntityOpenUrl);
            if (url) {
                const target = parseEntityOpenUrl(url);
                setPending(target ? { ...target, source: 'external' } : null);
            }
        };
        void import('@tauri-apps/plugin-deep-link').then(async ({ onOpenUrl, getCurrent }) => {

            const stop = await onOpenUrl(receive);
            if (disposed) { stop(); return; }
            unlisten = stop;
            const urls = await getCurrent();
            if (!delivered && urls) receive(urls);
        }).catch(() => {
            void logWarn('Task link listener unavailable', { scope: 'routing' }).catch(() => undefined);
        });
        return () => { disposed = true; unlisten?.(); };
    }, [enabled]);

    useEffect(() => {
        if (!pending) return;
        if (!dataReady) {
            if (error && !loadFailed.current) {
                loadFailed.current = true;

                useUiStore.getState().showToast(error, 'error');
            }
            return;
        }
        loadFailed.current = false;
        setPending(null);
        const store = useTaskStore.getState();
        if (pending.kind !== 'task') {
            const { id, kind } = pending;
            const item = kind === 'project' ? store._projectsById.get(id) : store.areas.find(area => area.id === id);
            if (!item || item.deletedAt) {
                useUiStore.getState().showToast(t('desktop.listLinkMissing'), 'error');
                return;
            }
            runAfterTaskEditExit(() => {
                setOpenTaskId(null);
                if (kind === 'project') useUiStore.getState().setProjectView({ selectedProjectId: id });
                dispatchNavigateEvent(kind === 'project' ? 'projects' : `area:${id}`);
            });
            return;
        }
        const task = store._tasksById.get(pending.id);
        if (task && !task.deletedAt) {
            useUiStore.getState().setTaskExpanded(task.id, true);
            setOpenTaskId(task.id);
        } else {
            setOpenTaskId(null);
            useUiStore.getState().showToast(translateWithFallback(t, 'task.linkNotFound',
                'This task is not in this library. It may have been deleted or not synced to this device.'), 'error');
        }
        void logInfo('Task link route requested', {
            scope: 'routing',
            extra: {
                releaseCheck: pending.source === 'attachment' ? 'v1.3.10/attachment-task-link' : 'v1.3.5/task-link-open',
                outcome: task && !task.deletedAt ? 'opened' : 'missing',
            },
        }).catch(() => undefined);
    }, [dataReady, error, pending, t]);

    const openTask = linkedTask && !linkedTask.deletedAt ? linkedTask : null;
    return {
        openTask,
        openProject: openTask?.projectId ? projects.find((project) => project.id === openTask.projectId) : undefined,
        closeOpenTask: () => setOpenTaskId(null),
        t,
    };
}
