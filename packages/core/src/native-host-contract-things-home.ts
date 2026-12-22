import { isAreaFilterSelectionActive, resolveAreaFilterSelection } from './area-filter';
import { sortAreasForDisplay, type NativeListedProjectRow } from './native-host-contract';
import { listInput, toNativeThingsArea, type NativeThingsArea } from './native-host-contract-things';
import { buildProjectGroups } from './project-grouping';
import { useTaskStore } from './store';
import { createThingsListContext, getThingsCounts, getThingsListsValidUntil } from './things-lists';
import type { Project } from './types';

export type NativeThingsHome = {
    validUntil: number;
    counts: Record<'inbox' | 'today', { count: number; urgent: number }>;
    projects: NativeListedProjectRow[];
    areas: (NativeThingsArea & { projects: NativeListedProjectRow[] })[];
};

export function buildThingsHome(
    now: Date,
    projectRow: (project: Project) => NativeListedProjectRow,
    themePreset: string | undefined,
): NativeThingsHome {
    const state = useTaskStore.getState();
    const areaFilter = resolveAreaFilterSelection(state.settings.filters, state.areas);
    const orderedAreas = sortAreasForDisplay(state.areas);
    const context = createThingsListContext(state._allProjects, now);
    const all = getThingsCounts(state._allTasks, context);
    const today = isAreaFilterSelectionActive(areaFilter) ? getThingsCounts(listInput('today', now).tasks, context) : all;
    const urgent = today.overdue + today.dueToday;
    const { active } = buildProjectGroups({ projects: state.projects, orderedAreas, areaFilter, tagFilter: { kind: 'all' } });
    const projectsIn = (areaId?: string) => (
        active.find((group) => group.areaId === areaId)?.projects.map(projectRow) ?? []
    );
    return {
        validUntil: getThingsListsValidUntil(now),
        counts: { inbox: { count: all.inbox, urgent: 0 }, today: { count: today.today - urgent, urgent } },
        projects: projectsIn(),
        areas: orderedAreas
            .filter((area) => !area.deletedAt && !areaFilter.excluded.includes(area.id)
                && (!areaFilter.included.length || areaFilter.included.includes(area.id)))
            .map((area) => ({ ...toNativeThingsArea(area, themePreset), projects: projectsIn(area.id) })),
    };
}
