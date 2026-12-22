import { getProjectSectionsForView } from './project-utils';
import { taskMatchesFilterSelections } from './task-filter-selections';
import { compareTasksByProjectOrder, sortTasksBy } from './task-utils';
import type { FilterCriteria, Project, Section, Task, TaskSortBy, TaskStatus } from './types';


export const PROJECT_NO_SECTION_ID = 'no-section';

export function getProjectNoSectionId(sections: readonly Pick<Section, 'id'>[]): string {
    const used = new Set(sections.map(({ id }) => id));
    let id = PROJECT_NO_SECTION_ID;
    for (let suffix = 1; used.has(id); suffix++) id = `${PROJECT_NO_SECTION_ID}:${suffix}`;
    return id;
}

export type ProjectTaskListItem =
    | { type: 'section'; id: string; title: string; count: number; muted?: boolean; synthetic?: 'none' }
    | { type: 'task'; task: Task; reorderSectionId?: string | null };

export type ProjectTaskListModel = {
    items: ProjectTaskListItem[];

    orderedTasks: Task[];

    sections: Section[];
};

export type ProjectTaskQuery = {
    resolveTags?: (task: Task) => { tags: string[] };

    tasks: readonly Task[];
    criteria: FilterCriteria;
    searchQuery: string;
    sortBy: TaskSortBy;

    projectOrder: boolean;
};

export type ProjectTaskListModelInput = ProjectTaskQuery & {
    project: Pick<Project, 'id' | 'status'>;
    sections: readonly Section[];
    allSections: readonly Section[];

    reorderMode: boolean;
    t: (key: string) => string;
};


export function sortProjectTasksByOrder<T extends { createdAt: string; id: string; order?: number; orderNum?: number }>(tasks: readonly T[]): T[] {
    return [...tasks].sort(compareTasksByProjectOrder);
}


export function getProjectDetailTaskListOptions(
    selectedProject: Pick<Project, 'status'> | null,
    showCompletedTasks = false,
) {
    const isArchived = selectedProject?.status === 'archived';
    return {
        allowAdd: !isArchived,
        enableProjectReorder: !isArchived,
        includeArchived: isArchived || showCompletedTasks,
        includeDone: isArchived || showCompletedTasks,

        readOnly: isArchived,
    };
}


export function selectProjectTaskListTasks(
    tasks: readonly Task[],
    options: {
        projectId: string;
        statusFilter: TaskStatus | 'all';
        includeArchived: boolean;
        includeDone: boolean;

        isVisible?: (task: Task) => boolean;
    },
): Task[] {
    const { projectId, statusFilter, includeArchived, includeDone, isVisible } = options;
    return tasks.filter((task) => {
        if (task.deletedAt || task.projectId !== projectId) return false;
        if (!includeArchived && task.status === 'archived') return false;
        if (statusFilter === 'all') {
            if (task.status === 'reference') return false;
            if (!includeDone && task.status === 'done') return false;
        } else if (task.status !== statusFilter) {
            return false;
        }
        return isVisible ? isVisible(task) : true;
    });
}

export function selectAndSortProjectTasks({ tasks, criteria, searchQuery, sortBy, projectOrder, resolveTags }: ProjectTaskQuery): Task[] {
    const match = (task: Task) => resolveTags && (criteria.tags?.length || criteria.excludedTags?.length)
        ? { ...task, tags: resolveTags(task).tags } : task;
    const matching = tasks.filter((task) => taskMatchesFilterSelections(match(task), { criteria, searchQuery }));
    return projectOrder && sortBy === 'default' ? sortProjectTasksByOrder(matching) : sortTasksBy(matching, sortBy);
}

export function groupProjectTasksBySection(tasks: readonly Task[], sections: readonly Pick<Section, 'id'>[]): Map<string | null, Task[]> {
    const groups = new Map<string | null, Task[]>([[null, []], ...sections.map(({ id }): [string, Task[]] => [id, []])]);
    for (const task of tasks) (groups.get(task.sectionId ?? null) ?? groups.get(null)!).push(task);
    return groups;
}

export function buildProjectTaskListModel(input: ProjectTaskListModelInput): ProjectTaskListModel {
    const { project, reorderMode, t } = input;
    const orderedTasks = selectAndSortProjectTasks(input);
    const sections = getProjectSectionsForView(project, input.sections, input.allSections);
    if (sections.length === 0 && !orderedTasks.some((task) => task.sectionId)) {
        return { items: orderedTasks.map((task) => ({ type: 'task', task })), orderedTasks, sections };
    }

    const tasksBySection = groupProjectTasksBySection(orderedTasks, sections);
    const items: ProjectTaskListItem[] = [];
    sections.forEach((section) => {
        const tasksForSection = tasksBySection.get(section.id)!;
        if (tasksForSection.length === 0 && !reorderMode) return;
        items.push({ type: 'section', id: section.id, title: section.title, count: tasksForSection.length });
        tasksForSection.forEach((task) => items.push({ type: 'task', task, reorderSectionId: section.id }));
    });
    const unsectioned = tasksBySection.get(null)!;
    if (unsectioned.length > 0) {
        const reorderSectionId = sections.length > 0 ? null : undefined;
        items.push({
            type: 'section',
            id: getProjectNoSectionId(sections),
            synthetic: 'none',
            title: t('projects.noSection'),
            count: unsectioned.length,
            muted: true,
        });
        unsectioned.forEach((task) => items.push({ type: 'task', task, reorderSectionId }));
    }
    return { items, orderedTasks, sections };
}
