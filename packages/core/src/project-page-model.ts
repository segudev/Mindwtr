import { tFallback } from './i18n';
import { groupProjectTasksBySection, selectAndSortProjectTasks, sortProjectTasksByOrder, type ProjectTaskQuery } from './project-task-list-model';
import { getProjectSectionsForView } from './project-utils';
import { taskMatchesFilterSelections } from './task-filter-selections';
import { getProjectFlowMode, sortDoneTasksForListView, sortTasksBy, splitCompletedTasks } from './task-utils';
import { createThingsListContext, isTaskLaterOrSomeday } from './things-lists';
import type { Project, Section, Task } from './types';

export type ProjectPageSectionKind = 'section' | 'later' | 'later-section' | 'reference' | 'logged';

export type ProjectPageItem =
    | { type: 'section'; kind: ProjectPageSectionKind; id: string; title: string; count: number; collapsed?: boolean; flowLabel?: string }
    | { type: 'task'; task: Task; sectionId: string | null };

export type ProjectPageInput = ProjectTaskQuery & {
    project: Project;
    projects: readonly Project[];
    references: readonly Task[];
    sections: readonly Section[];
    allSections: readonly Section[];
    collapsedSectionIds: ReadonlySet<string>;
    showEmptySections: boolean;
    showLater: boolean;
    showCompleted: boolean;
    now: Date;
    t: (key: string) => string;
};

export function projectReferenceTasks(project: Project, visibleTasks: readonly Task[]): Task[] {
    const projectTags = new Set((project.tagIds ?? []).map((tag) => tag.toLowerCase()));
    return visibleTasks.filter((task) => !task.deletedAt && task.status === 'reference'
        && (task.projectId === project.id || task.tags?.some((tag) => projectTags.has(tag.toLowerCase()))));
}

function selectProjectReferences({ references: candidates, criteria, searchQuery, sortBy, resolveTags }: ProjectPageInput): Task[] {
    const references = candidates.filter((task) => taskMatchesFilterSelections(resolveTags ? { ...task, tags: resolveTags(task).tags } : task, { criteria, searchQuery }));
    return sortBy === 'default' ? sortProjectTasksByOrder(references) : sortTasksBy(references, sortBy);
}

export function buildProjectPageModel(input: ProjectPageInput): ProjectPageItem[] {
    const { project, collapsedSectionIds, showCompleted, showLater, sortBy, t } = input;
    const readOnly = project.status === 'archived';
    const ordered = selectAndSortProjectTasks(input);
    const { activeTasks, completedTasks } = readOnly ? { activeTasks: ordered, completedTasks: [] } : splitCompletedTasks(ordered);
    const context = createThingsListContext(input.projects, input.now);
    const later = new Set(readOnly ? [] : activeTasks.filter((task) => isTaskLaterOrSomeday(task, context)));
    const sections = getProjectSectionsForView(project, input.sections, input.allSections);
    const current = groupProjectTasksBySection(activeTasks.filter((task) => !later.has(task)), sections);
    const postponed = groupProjectTasksBySection([...later], sections);
    const perSection = getProjectFlowMode(project) === 'perSection';
    const items: ProjectPageItem[] = [];
    const addTasks = (tasks: readonly Task[], sectionId: string | null) => {
        for (const task of tasks) items.push({ type: 'task', task, sectionId });
    };

    addTasks(current.get(null)!, null);
    for (const { id, title, isSequential } of sections) {
        const tasks = current.get(id)!;
        if (tasks.length === 0 && !input.showEmptySections) continue;
        const collapsed = collapsedSectionIds.has(id);
        items.push({ type: 'section', kind: 'section', id, title, count: tasks.length, collapsed,
            ...(perSection ? { flowLabel: isSequential
                ? tFallback(t, 'projects.sequential', 'Sequential')
                : tFallback(t, 'projects.parallel', 'Parallel') } : {}) });
        if (!collapsed) addTasks(tasks, id);
    }
    if (later.size > 0) {
        items.push({ type: 'section', kind: 'later', id: 'later', title: tFallback(t, 'things.later', 'Later'), count: later.size, collapsed: !showLater });
        if (showLater) {
            addTasks(postponed.get(null)!, null);
            for (const { id, title } of sections) {
                const tasks = postponed.get(id)!;
                if (tasks.length === 0) continue;
                items.push({ type: 'section', kind: 'later-section', id, title, count: tasks.length });
                addTasks(tasks, id);
            }
        }
    }
    const references = selectProjectReferences(input);
    if (references.length > 0) {
        items.push({ type: 'section', kind: 'reference', id: 'reference', title: tFallback(t, 'status.reference', 'Reference'), count: references.length });
        addTasks(references, null);
    }
    if (completedTasks.length > 0) {
        items.push({ type: 'section', kind: 'logged', id: 'logged', count: completedTasks.length, collapsed: !showCompleted,
            title: showCompleted
                ? tFallback(t, 'things.hideLogged', 'Hide logged items')
                : tFallback(t, 'things.showLogged', 'Show logged items') });
        if (showCompleted) addTasks(sortBy === 'default' ? sortDoneTasksForListView(completedTasks) : completedTasks, null);
    }
    return items;
}
