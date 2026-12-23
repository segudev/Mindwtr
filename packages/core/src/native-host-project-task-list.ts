import { tagResolver } from './tag-rules';
import type { AppData, Task } from './types';
import { buildProjectPageModel, projectReferenceTasks } from './project-page-model';
import { getProjectDetailTaskListOptions, selectProjectTaskListTasks } from './project-task-list-model';
import { resolveAreaFilterSelection, taskMatchesAreaFilterSelection } from './area-filter';
import { selectVisibleAreas, selectVisibleSections, selectVisibleTasks } from './store-helpers';
import { resolveTaskSortByForFeatures } from './task-utils';
import { resolveNonDoneTaskSortBy } from './task-list-sort-options';
import { resolveFeatureFlags } from './resolve-feature-flags';
import { getTaskMetadataFilterVisibility } from './task-metadata-filter-visibility';
import { readFilterState } from './native-host-contract-menu-views';
import { type ListFilterState, type ResolvedListFilter } from './list-filter-state';
import { record } from './native-host-contract-project-shared';

export type NativeProjectBulkParams = { projectId: string; showCompleted: boolean; showLater: boolean;
    collapsedSectionIds: string[]; filters: ListFilterState; filterSheetOpen: false };
export type NativeProjectTaskListData = Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>;

export const isProjectSectionIdList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim().length > 0 && id.length <= 500);

export const readProjectBulkParams = (value: unknown): NativeProjectBulkParams | null => {
    if (!record(value) || Object.keys(value).some(key => !['projectId', 'showCompleted', 'showLater', 'collapsedSectionIds', 'filters', 'filterSheetOpen'].includes(key))
        || typeof value.projectId !== 'string' || !value.projectId.trim() || value.projectId.length > 500
        || typeof value.showCompleted !== 'boolean' || typeof value.showLater !== 'boolean'
        || !isProjectSectionIdList(value.collapsedSectionIds)
        || value.filterSheetOpen !== undefined && value.filterSheetOpen !== false || !record(value.filters)) return null;
    const filters = readFilterState(value.filters);
    return filters && !filters.projects.length && !filters.timeEstimates.length
        ? { projectId: value.projectId, showCompleted: value.showCompleted, showLater: value.showLater,
            collapsedSectionIds: value.collapsedSectionIds, filters, filterSheetOpen: false } : null;
};

export const nativeProjectTaskSources = (data: NativeProjectTaskListData, projectId: string, showCompleted: boolean) => {
    const project = data.projects.find(candidate => candidate.id === projectId);
    if (!project || project.deletedAt) return null;
    const options = getProjectDetailTaskListOptions(project, showCompleted);
    const projectTasks = data.tasks.filter(task => task.projectId === project.id && !task.deletedAt);
    const areas = selectVisibleAreas(data.areas ?? []);
    const areaById = new Map([...areas].sort((a, b) => a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name)).map(area => [area.id, area]));
    const selection = resolveAreaFilterSelection(data.settings.filters, areas);
    const projects = new Map(data.projects.map(row => [row.id, row]));
    const isVisible = (task: Task) => taskMatchesAreaFilterSelection(task, selection, projects, areaById);
    const filterableTasks = selectProjectTaskListTasks(projectTasks, { projectId, statusFilter: 'all',
        includeArchived: options.includeArchived, includeDone: options.includeDone, isVisible });
    const pageTasks = selectProjectTaskListTasks(projectTasks, { projectId, statusFilter: 'all',
        includeArchived: true, includeDone: true, isVisible });
    const references = projectReferenceTasks(project, selectVisibleTasks(data.tasks)).filter(isVisible);
    return { project, options, projectTasks, filterableTasks: [...filterableTasks, ...references], pageTasks, references };
};
export type NativeProjectTaskSources = NonNullable<ReturnType<typeof nativeProjectTaskSources>>;
export const nativeProjectFilterVisibility = (sources: NativeProjectTaskSources, settings: AppData['settings']) =>
    getTaskMetadataFilterVisibility(sources.filterableTasks, {
        prioritiesEnabled: resolveFeatureFlags(settings).priorities, timeEstimatesEnabled: false,
    });
export const nativeProjectPageModel = (data: NativeProjectTaskListData, sources: NativeProjectTaskSources,
    view: Pick<NativeProjectBulkParams, 'showCompleted' | 'showLater' | 'collapsedSectionIds'>,
    resolved: Pick<ResolvedListFilter, 'criteria' | 'searchQuery' | 'hasActive'>, now: Date, t: (key: string) => string) => {
    const projectSortBy = resolveTaskSortByForFeatures(sources.project.taskSortBy ?? 'default', data.settings);
    return buildProjectPageModel({ resolveTags: tagResolver(data.projects, data.areas ?? [], data.settings), project: sources.project,
        projects: data.projects, tasks: sources.pageTasks, references: sources.references,
        sections: selectVisibleSections(data.sections ?? []), allSections: data.sections ?? [],
        criteria: resolved.criteria, searchQuery: resolved.searchQuery,
        sortBy: resolveNonDoneTaskSortBy(projectSortBy, data.settings), projectOrder: sources.options.enableProjectReorder,
        showCompleted: view.showCompleted, showLater: view.showLater, collapsedSectionIds: new Set(view.collapsedSectionIds),
        showEmptySections: sources.options.allowAdd && !resolved.hasActive, now, t });
};
