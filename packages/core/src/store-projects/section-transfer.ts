import { findSelectableProjectByTitleAndArea } from '../project-utils';
import { ensureDeviceId, getNextDataChangeAt, persist } from '../store-helpers';
import { planTaskBatchUpdateEffects, prepareTaskBatchUpdatesForStore } from '../store-tasks';
import { retainProjectTaxonomy, retainTaxonomyEffects } from '../taxonomy-catalog';
import { generateUUID } from '../uuid';
import { buildNewProject } from './project-actions';
import { buildNewSection, projectSectionOrderMax, sectionDeleteEffect } from './section-actions';
import type { ProjectActionContext, ProjectActions, Task } from './shared';

export const createSectionTransfer = ({ get, set, debouncedSave, flushPendingSave }: ProjectActionContext):
    ProjectActions['transferSection'] => async (projectId, sectionId, action) => {
    const state = get();
    const source = state._allProjects.find(row => row.id === projectId && !row.deletedAt && !row.purgedAt);
    const section = state._allSections.find(row => row.id === sectionId && row.projectId === projectId && !row.deletedAt);
    const conflict = { success: false, reason: 'conflict' } as const;
    if (!source || source.status === 'archived' || !section?.title.trim()) return conflict;

    const { deviceId, settings } = ensureDeviceId(state.settings);
    const now = new Date().toISOString();
    let projects = state._allProjects;
    let sections = state._allSections;
    let nextSettings = settings;
    let updates: Partial<Task>;
    if (action.kind === 'move') {
        const target = projects.find(row => row.id === action.destination && !row.deletedAt && !row.purgedAt);
        if (!target || target.id === source.id || target.status === 'archived') return conflict;
        const heading = buildNewSection({
            id: generateUUID(), projectId: target.id, title: section.title, deviceId, now,
            orderMax: projectSectionOrderMax(sections, target.id),
            initialProps: { description: section.description, isSequential: section.isSequential },
        });
        sections = [...sections, heading];
        updates = { projectId: target.id, sectionId: heading.id };
    } else if (action.kind === 'convert') {
        if (findSelectableProjectByTitleAndArea(projects, section.title, source.areaId))
            return { success: false, reason: 'duplicate' };
        const target = buildNewProject({
            title: section.title, color: source.color, existingProjects: projects,
            existingAreas: state._allAreas, settings, deviceId, now,
            initialProps: { areaId: source.areaId, supportNotes: section.description,
                ...(section.isSequential !== undefined ? { isSequential: section.isSequential } : {}) },
        });
        projects = [...projects, target];
        nextSettings = retainProjectTaxonomy(settings, undefined, target);
        updates = { projectId: target.id, sectionId: undefined };
    } else if (action.kind === 'archive') {
        updates = { status: 'archived', sectionId: undefined };
    } else return conflict;

    const linked = state._allTasks.filter(task => task.sectionId === section.id);
    const live = linked.filter(task => !task.deletedAt && !task.purgedAt);
    if (live.some(task => task.projectId !== source.id)) return conflict;
    const prepared = prepareTaskBatchUpdatesForStore({
        updatesList: live.map(task => ({ id: task.id, updates })),
        state: { ...state, _allProjects: projects, _allSections: sections },
    });
    if (!prepared.ok || prepared.optimisticRetryProjectIds.length) return conflict;

    const pairs: { before: Task; after: Task }[] = [];
    const result = planTaskBatchUpdateEffects({
        preparedUpdatesById: prepared.preparedUpdatesById, allTasks: state._allTasks,
        allProjects: projects, allSections: sections, now, deviceId,
        onTaskUpdated: (before, after) => pairs.push({ before, after }),
    });
    if (pairs.length !== live.length) return conflict;
    const deleted = sectionDeleteEffect(section, linked.filter(task => task.deletedAt || task.purgedAt), deviceId, now);
    const detached = new Map(deleted.tasks.map(({ after }) => [after.id, after]));
    const tasks = detached.size ? result.tasks.map(task => detached.get(task.id) ?? task) : result.tasks;
    sections = result.sections.map(row => row.id === sectionId ? deleted.section.after : row);
    nextSettings = retainTaxonomyEffects(nextSettings, pairs);
    persist(set, debouncedSave, state, { tasks, projects: result.projects, sections, settings: nextSettings });
    set({ _allTasks: tasks, _allProjects: result.projects, _allSections: sections,
        settings: nextSettings, lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) });
    try {
        await flushPendingSave();
        return { success: true };
    } catch {
        return { success: false, reason: 'save-failed' };
    }
};
