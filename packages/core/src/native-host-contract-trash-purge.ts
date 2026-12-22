import type { AppData, PendingRemoteAttachmentDelete, Project, Section, Task } from './types';
import { iso } from './native-host-contract-project-shared';
import { revisionOf, taskRevisionOf } from './native-request-receipts';
import { projectPurgeEffect } from './store-projects/project-actions';
import { buildEntityMap } from './store-helpers';
import { planTaskMutations } from './store-tasks';
import { isProjectedRecurringTaskId } from './recurrence';
import { settingsWithPurgedParentAttachmentDeletes } from './attachment-cleanup';

export type NativeTrashItemsPurgeRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    projectIds: string[]; projectRevisions: Record<string, string> };
export type NativeTrashItemsPurgeResult = { count: number };
type CloudReferences = { kind: 'task' | 'project'; id: string; cloudKeys: string[] };
export type NativeTrashItemsPurgeScope = { tasks: Task[]; projects: Project[]; sections: Section[];
    references: CloudReferences[]; pendingRemoteDeletes: PendingRemoteAttachmentDelete[] | null };
export type NativePreparedTrashItemsPurge = {
    version: 1; request: NativeTrashItemsPurgeRequest; scope: NativeTrashItemsPurgeScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[]; pendingRemoteDeletes: PendingRemoteAttachmentDelete[] | null };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; updateAt: string; result: NativeTrashItemsPurgeResult;
};
export type NativeTrashItemsPurgeEnvelope = { request: NativeTrashItemsPurgeRequest; prepared: NativePreparedTrashItemsPurge };
export type NativeTrashItemsPurgePreparation = { kind: 'prepared'; prepared: NativePreparedTrashItemsPurge };
export const NATIVE_TRASH_ITEMS_PURGE_MAX_COUNT = 10_000;

const cloudCandidates = (request: NativeTrashItemsPurgeRequest, data: Pick<AppData, 'tasks' | 'projects'>): Set<string> => {
    const taskIds = new Set(request.taskIds), projectIds = new Set(request.projectIds);
    return new Set([...data.tasks.filter((row) => taskIds.has(row.id)), ...data.projects.filter((row) => projectIds.has(row.id))]
        .flatMap((row) => (row.attachments ?? []).filter((item) => item.kind === 'file' && item.cloudKey).map((item) => item.cloudKey!)));
};
const cloudReferences = (request: NativeTrashItemsPurgeRequest, data: Pick<AppData, 'tasks' | 'projects'>): CloudReferences[] => {
    const candidates = cloudCandidates(request, data);
    const parents = (kind: CloudReferences['kind'], rows: readonly (Task | Project)[]): CloudReferences[] => rows.flatMap((row) => {
        if (row.purgedAt) return [];
        const cloudKeys = [...new Set((row.attachments ?? []).filter((item) => item.kind === 'file' && item.cloudKey
            && candidates.has(item.cloudKey)).map((item) => item.cloudKey!))].sort();
        return cloudKeys.length ? [{ kind, id: row.id, cloudKeys }] : [];
    });
    return [...parents('task', data.tasks), ...parents('project', data.projects)].sort((a, b) =>
        a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
};

export const trashItemsPurgeScope = (request: NativeTrashItemsPurgeRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'settings'>): NativeTrashItemsPurgeScope => {
    const selectedTasks = new Set(request.taskIds), selectedProjects = new Set(request.projectIds);
    const sections = (data.sections ?? []).filter((row) => selectedProjects.has(row.projectId));
    const sectionIds = new Set(sections.map((row) => row.id));
    const tasks = data.tasks.filter((row) => selectedTasks.has(row.id) || Boolean(row.projectId && selectedProjects.has(row.projectId))
        || Boolean(row.sectionId && sectionIds.has(row.sectionId)));
    return { tasks, projects: data.projects.filter((row) => selectedProjects.has(row.id)), sections,
        references: cloudReferences(request, data), pendingRemoteDeletes: data.settings.attachments?.pendingRemoteDeletes ?? null };
};
const sourcesMatch = (request: NativeTrashItemsPurgeRequest, scope: Pick<NativeTrashItemsPurgeScope, 'tasks' | 'projects'>): boolean => {
    const tasks = buildEntityMap(scope.tasks), projects = buildEntityMap(scope.projects);
    return request.taskIds.every((id) => {
        const row = tasks.get(id);
        return row && iso(row.deletedAt) && !row.purgedAt && !isProjectedRecurringTaskId(id) && taskRevisionOf(row) === request.taskRevisions[id];
    }) && request.projectIds.every((id) => {
        const row = projects.get(id);
        return row && iso(row.deletedAt) && !row.purgedAt && revisionOf(row) === request.projectRevisions[id];
    });
};

export const trashItemsPurgeEffect = (prepared: Pick<NativePreparedTrashItemsPurge,
    'request' | 'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt'>): NativePreparedTrashItemsPurge['effect'] | null => {
    const { request, scope } = prepared;
    if (!sourcesMatch(request, scope)) return null;
    const device = prepared.deviceIdBefore ?? prepared.deviceIdToInitialize!;
    const selected = new Set(request.taskIds);
    const taskRows = planTaskMutations({ tasks: scope.tasks.filter((row) => selected.has(row.id)),
        state: null, buildUpdates: () => ({ purgedAt: prepared.updateAt }),
        deviceId: device, now: prepared.updateAt });
    const taskAfter = buildEntityMap(taskRows), projectAfter = new Map<string, Project>(), sectionAfter = new Map<string, Section>();
    let tasks = scope.tasks.map((row) => taskAfter.get(row.id) ?? row), projects = scope.projects, sections = scope.sections;
    for (const id of request.projectIds) {
        const parent = projects.find((row) => row.id === id)!;
        const effect = projectPurgeEffect(parent, tasks, sections, device, prepared.updateAt);
        projectAfter.set(id, effect.project.after);
        for (const pair of effect.tasks) taskAfter.set(pair.before.id, pair.after);
        for (const pair of effect.sections) sectionAfter.set(pair.before.id, pair.after);
        tasks = tasks.map((row) => taskAfter.get(row.id) ?? row);
        projects = projects.map((row) => projectAfter.get(row.id) ?? row);
        sections = sections.map((row) => sectionAfter.get(row.id) ?? row);
    }
    const pairs = <T extends { id: string }>(before: T[], after: Map<string, T>) =>
        before.flatMap((row) => after.has(row.id) ? [{ before: row, after: after.get(row.id)! }] : []);

    const parents = <T extends Task | Project>(kind: CloudReferences['kind'], known: T[]): T[] => {
        const ids = new Set(known.map((row) => row.id));
        return [...known, ...scope.references.filter((row) => row.kind === kind && !ids.has(row.id))
            .map((row) => ({ id: row.id, attachments: row.cloudKeys.map((cloudKey) => ({ kind: 'file', cloudKey })) }) as T)];
    };
    let cleanupTasks = parents('task', scope.tasks), cleanupProjects = parents('project', scope.projects);
    let cleanup: AppData['settings'] = scope.pendingRemoteDeletes === null ? {}
        : { attachments: { pendingRemoteDeletes: scope.pendingRemoteDeletes } };
    cleanup = settingsWithPurgedParentAttachmentDeletes(cleanup, cleanupTasks, cleanupProjects, selected, new Set());
    cleanupTasks = cleanupTasks.map((row) => selected.has(row.id) ? taskAfter.get(row.id)! : row);
    for (const id of request.projectIds) {
        cleanup = settingsWithPurgedParentAttachmentDeletes(cleanup, cleanupTasks, cleanupProjects, new Set(), new Set([id]));
        cleanupProjects = cleanupProjects.map((row) => row.id === id ? projectAfter.get(id)! : row);
    }
    return { tasks: pairs(scope.tasks, taskAfter), projects: pairs(scope.projects, projectAfter), sections: pairs(scope.sections, sectionAfter),
        pendingRemoteDeletes: cleanup.attachments?.pendingRemoteDeletes ?? null };
};

