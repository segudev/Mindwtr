import type { AppData, Area, Project, Section, Task } from './types';
import { iso } from './native-host-contract-project-shared';
import { revisionOf, taskRevisionOf } from './native-request-receipts';
import { projectRestoreEffect } from './store-projects/project-actions';
import { buildEntityMap } from './store-helpers';
import { planTaskMutations, sanitizeRestoredTaskContainerReferences } from './store-tasks';
import { isProjectedRecurringTaskId } from './recurrence';

export type NativeTrashItemsRestoreRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    projectIds: string[]; projectRevisions: Record<string, string> };
export type NativeTrashItemsRestoreResult = { count: number };
export type NativeTrashItemsRestoreScope = { tasks: Task[]; projects: Project[]; sections: Section[]; areas: Area[] };
export type NativePreparedTrashItemsRestore = {
    version: 1 | 2; request: NativeTrashItemsRestoreRequest; scope: NativeTrashItemsRestoreScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; updateAt: string; result: NativeTrashItemsRestoreResult;
};

export const trashItemsRestoreScope = (request: NativeTrashItemsRestoreRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas'>): NativeTrashItemsRestoreScope => {
    const selectedTasks = new Set(request.taskIds), selectedProjects = new Set(request.projectIds);
    const tasks = data.tasks.filter((row) => selectedTasks.has(row.id) || Boolean(row.projectId && selectedProjects.has(row.projectId)));
    const explicitTasks = tasks.filter((row) => selectedTasks.has(row.id));
    const sectionIds = new Set(explicitTasks.flatMap((row) => row.sectionId ? [row.sectionId] : []));
    const sections = (data.sections ?? []).filter((row) => selectedProjects.has(row.projectId) || sectionIds.has(row.id));
    const sectionById = buildEntityMap(sections);
    const projectIds = new Set([...request.projectIds, ...explicitTasks.flatMap((row) => {
        const parent = row.sectionId ? sectionById.get(row.sectionId)?.projectId : undefined;
        return [...(row.projectId ? [row.projectId] : []), ...(parent ? [parent] : [])];
    })]);
    const projects = data.projects.filter((row) => projectIds.has(row.id));
    const areaIds = new Set([...explicitTasks, ...projects.filter((row) => selectedProjects.has(row.id))]
        .flatMap((row) => row.areaId ? [row.areaId] : []));
    return { tasks, projects, sections, areas: (data.areas ?? []).filter((row) => areaIds.has(row.id)) };
};
const sourcesMatch = (request: NativeTrashItemsRestoreRequest, scope: NativeTrashItemsRestoreScope): boolean => {
    const tasks = buildEntityMap(scope.tasks), projects = buildEntityMap(scope.projects);
    return request.taskIds.every((id) => {
        const row = tasks.get(id);
        return row && iso(row.deletedAt) && !row.purgedAt && !isProjectedRecurringTaskId(id) && taskRevisionOf(row) === request.taskRevisions[id];
    }) && request.projectIds.every((id) => {
        const row = projects.get(id);
        return row && iso(row.deletedAt) && !row.purgedAt && revisionOf(row) === request.projectRevisions[id];
    });
};

export const trashItemsRestoreEffect = (prepared: Pick<NativePreparedTrashItemsRestore,
    'version' | 'request' | 'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt'>): NativePreparedTrashItemsRestore['effect'] | null => {
    const { request, scope } = prepared;
    if (!sourcesMatch(request, scope)) return null;
    const device = prepared.deviceIdBefore ?? prepared.deviceIdToInitialize!;
    const selected = new Set(request.taskIds);
    const taskRows = planTaskMutations({ tasks: scope.tasks.filter((row) => selected.has(row.id)),
        state: { _allProjects: scope.projects, _allSections: scope.sections, _allAreas: scope.areas },
        buildUpdates: (row, { state }) => ({ deletedAt: undefined, ...sanitizeRestoredTaskContainerReferences(row, state) }),
        deviceId: device, now: prepared.updateAt });
    const taskAfter = buildEntityMap(taskRows), projectAfter = new Map<string, Project>(), sectionAfter = new Map<string, Section>();
    let tasks = scope.tasks.map((row) => taskAfter.get(row.id) ?? row), projects = scope.projects, sections = scope.sections;
    for (const id of request.projectIds) {
        const parent = projects.find((row) => row.id === id)!;
        const effect = projectRestoreEffect({ project: parent, tasks: tasks.filter((row) => row.projectId === id),
            sections: sections.filter((row) => row.projectId === id), area: scope.areas.find((row) => row.id === parent.areaId) ?? null },
        device, prepared.updateAt, prepared.version);
        projectAfter.set(id, effect.project.after);
        for (const pair of effect.tasks) taskAfter.set(pair.before.id, pair.after);
        for (const pair of effect.sections) sectionAfter.set(pair.before.id, pair.after);
        tasks = tasks.map((row) => taskAfter.get(row.id) ?? row);
        projects = projects.map((row) => projectAfter.get(row.id) ?? row);
        sections = sections.map((row) => sectionAfter.get(row.id) ?? row);
    }
    const pairs = <T extends { id: string }>(before: T[], after: Map<string, T>) =>
        before.flatMap((row) => after.has(row.id) ? [{ before: row, after: after.get(row.id)! }] : []);
    return { tasks: pairs(scope.tasks, taskAfter), projects: pairs(scope.projects, projectAfter), sections: pairs(scope.sections, sectionAfter) };
};

