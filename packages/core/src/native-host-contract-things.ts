import { DEFAULT_GLOBAL_SEARCH_FILTERS, type GlobalSearchFilterState } from './global-search-model';
import { en } from './i18n/locales/en';
import { isTaskFinished } from './task-status';
import { thingsQuickFind, type ThingsFindEntry } from './things-find';
import { isAreaFilterSelectionActive, resolveAreaFilterSelection, taskMatchesAreaFilterSelection } from './area-filter';
import { themeAccentDisplayColor } from './color-constants';
import { filterCalendarEventsForAreas } from './external-calendar-ingestion';
import { NATIVE_HOST_CONTRACT_VERSION, type NativeHostResult, type NativeListedProjectRow, type NativeTaskRow } from './native-host-contract';
import { readCalendarFeed, type NativeCalendarFeed } from './native-host-contract-calendar';
import { fail, isObjectRecord, isPaging, isText, paramsKey, type MenuViewDeps, type PageInput } from './native-host-contract-menu-views';
import type { createQuickCaptureMethods, NativeQuickCaptureView } from './native-host-contract-quick-capture';
import { buildNativeAreaActions } from './native-host-contract-settings';
import { createQuickCaptureOptions, resolveQuickCaptureDefaultAreaId } from './quick-capture-model';
import { groupProjectsForPicker, isSelectableProjectForTaskAssignment } from './project-utils';
import { isProjectedRecurringTask } from './recurrence';
import { useTaskStore } from './store';
import type { TaskMoveDestination } from './task-container-rules';
import type { TaskRowMetaInput } from './task-row-meta';
import { compareAreasByOrder } from './task-utils';
import { createThingsListContext, getThingsAreaId, getThingsCreateDefaults, getThingsUpcomingDay, isProjectLaterOrSomeday, isTaskLaterOrSomeday } from './things-lists';
import { buildThingsListContent, buildThingsListViewModel, type ThingsGroup, type ThingsListContent, type ThingsListInput } from './things-lists-model';
import type { Area, Project, Task } from './types';

export const THINGS_LISTS = ['today', 'upcoming', 'anytime'] as const;
export type NativeThingsList = typeof THINGS_LISTS[number] | `area:${string}`;

export type NativeThingsArea = { id: string; name: string; color: string | null; icon: string | null };

/** Where a task can go. Projects come in area order, unfiled ones after, someday and waiting ones last. */
export type NativeDestinationPicker = {
    selected: TaskMoveDestination | null;
    areas: NativeThingsArea[];
    projects: { areaId: string | null; deferred: boolean; project: NativeListedProjectRow }[];
};

type RowContext = Pick<TaskRowMetaInput, 'hideProjectMeta' | 'hideAreaMeta' | 'hideStartedDay'>;

type ThingsDeps = Pick<MenuViewDeps, 'drops' | 'readiness' | 'revision' | 't' | 'formatDate'>
    & Pick<ReturnType<typeof createQuickCaptureMethods>, 'getQuickCaptureView'> & {
        rows: (tasks: readonly { task: Task; context: RowContext }[], now: Date) => NativeTaskRow[];
        projectRow: (now: Date) => (project: Project) => NativeListedProjectRow;
        themePreset: () => string | undefined;
    };

type ThingsItem = { groupId: string; day: string | null } & (
    | { type: 'task'; row: NativeTaskRow }
    | { type: 'projection'; id: string; title: string }
);

type FindRow = ThingsFindEntry & {
    kindLabel: string;
    project?: NativeListedProjectRow;
    finished?: boolean;
    filters?: GlobalSearchFilterState;
};

const kindLabels = {
    heading: en['things.heading'], list: en['taskEdit.tab.list'], saved: en['search.savedSearches'], area: en['things.area'], project: en['search.resultProject'],
    task: en['search.resultTask'], tag: en['things.tag'], search: en['search.title'],
};

type ThingsView = {
    drag: import('./native-host-contract-drop').DragOptions;
    version: number;
    revision: string;
    title: string;
    groupBy: string;
    validUntil: number;
    total: number;
    area: (NativeThingsArea & { projects: NativeListedProjectRow[]; laterProjects: NativeListedProjectRow[]; actions: ReturnType<typeof buildNativeAreaActions> }) | null;
    items: ThingsItem[];
    groups: {
        id: string; kind: string; key: string; title: string; start: number; count: number; collapsed: boolean;
        number: string | null; weekday: string | null;
        events: { time: string; title: string }[];
    }[];
};

export const toNativeThingsArea = (area: Area, themePreset: string | undefined): NativeThingsArea => ({
    id: area.id,
    name: area.name,
    color: area.color ? themeAccentDisplayColor(area.color, themePreset) : null,
    icon: area.icon ?? null,
});

const isList = (value: unknown): value is NativeThingsList => (
    THINGS_LISTS.some(list => list === value) || (isText(value) && Boolean(getThingsAreaId(value as NativeThingsList)))
);

const rowContext = (list: NativeThingsList, group: Pick<ThingsGroup, 'kind'>): RowContext => ({
    hideProjectMeta: group.kind === 'project',
    hideAreaMeta: group.kind === 'area' || getThingsAreaId(list) !== undefined,
    hideStartedDay: list === 'today',
});

export function listInput(list: NativeThingsList, now: Date, feed?: NonNullable<ReturnType<typeof readCalendarFeed>>): ThingsListInput {
    const state = useTaskStore.getState();
    const areas = state.areas;
    const selection = resolveAreaFilterSelection(state.settings.filters, areas);
    const areaById = new Map(areas.map(area => [area.id, area]));
    const tasks = getThingsAreaId(list) === undefined && isAreaFilterSelectionActive(selection)
        ? state._allTasks.filter(task => taskMatchesAreaFilterSelection(task, selection, state._projectsById, areaById))
        : state._allTasks;
    const events = feed && filterCalendarEventsForAreas(feed.events, feed.calendars, selection, areas);
    return { list, now, tasks, projects: state._allProjects, areas, events };
}

function readFolds(ids: unknown): Set<string> | null {
    if (ids === undefined) return new Set();
    if (!Array.isArray(ids) || ids.length > 200 || !ids.every(id => isText(id) && id && id !== 'main')) return null;
    return new Set(ids);
}

type NativeThingsContent = ThingsListContent & { laterProjects: Project[]; unfolded: ThingsGroup[] };

function splitLater(input: ThingsListInput, content: ThingsListContent): Omit<NativeThingsContent, 'unfolded'> {
    const context = createThingsListContext(input.projects, input.now);
    const isLater = (task: Task) => isTaskLaterOrSomeday(task, context);
    const laterProjects = content.projects.filter(project => isProjectLaterOrSomeday(project, context));
    const later = content.groups.flatMap(group => group.tasks.filter(isLater));
    const groups = content.groups.map(group => ({ ...group, tasks: group.tasks.filter(task => !isLater(task)) }))
        .filter(group => group.tasks.length > 0);
    if (later.length > 0 || laterProjects.length > 0) groups.push({ id: 'later', kind: 'later', key: '', name: '', tasks: later, events: [] });
    return { ...content, groups, projects: content.projects.filter(project => !laterProjects.includes(project)), laterProjects };
}

function visibleContent(input: ThingsListInput, folded: Set<string>): NativeThingsContent {
    const built = buildThingsListContent(input);
    const content = getThingsAreaId(input.list) === undefined ? { ...built, laterProjects: [] } : splitLater(input, built);
    const unfolded = content.groups;
    if (!folded.size) return { ...content, unfolded };
    let hideProjects = false;
    const groups = content.groups.flatMap(group => {
        if (group.kind === 'area') hideProjects = folded.has(group.id);
        if (group.kind === 'project' && hideProjects) return [];
        return [folded.has(group.id) ? { ...group, tasks: [], events: [] } : group];
    });
    return { ...content, groups, unfolded };
}

export function thingsSelectionIds(list: NativeThingsList, params: Record<string, unknown>): string[] | null {
    const folded = readFolds(params.collapsedGroupIds);
    if (!folded || Object.keys(params).some(key => key !== 'collapsedGroupIds')) return null;
    const content = visibleContent(listInput(list, new Date()), folded);
    return content.groups.flatMap(group => group.tasks.filter(task => !isProjectedRecurringTask(task)).map(task => task.id));
}

export function createThingsMethods(deps: ThingsDeps) {
    let cached: { revision: string; input: ThingsListInput; content: NativeThingsContent; full: ThingsGroup[] } | undefined;

    return {
        getQuickFind(input: { query: string }): NativeHostResult<{ rows: FindRow[]; countLabel: string }> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || !isText(input.query, 2000)) return fail('INVALID_INPUT', 'A search query is required');
            const now = new Date();
            const state = useTaskStore.getState();
            const entries = thingsQuickFind({
                query: input.query, tasks: state._allTasks, projects: state._allProjects, areas: state.areas, settings: state.settings,
            }, now);
            if (!input.query.trim()) entries.push({ kind: 'search', id: '', title: en['things.fullSearch'], subtitle: '' });
            let projectRow: ReturnType<ThingsDeps['projectRow']> | undefined;
            const rows = entries.map((entry): FindRow => {
                const row: FindRow = { ...entry, kindLabel: kindLabels[entry.kind] };
                if (entry.kind === 'project') {
                    const project = state._projectsById.get(entry.id);
                    projectRow ??= deps.projectRow(now);
                    if (project) row.project = projectRow(project);
                } else if (entry.kind === 'task') {
                    const task = state._tasksById.get(entry.id);
                    if (task) row.finished = isTaskFinished(task);
                } else if (entry.kind === 'tag') {
                    row.filters = { ...DEFAULT_GLOBAL_SEARCH_FILTERS, selectedTokens: [entry.id], includeCompleted: true };
                }
                return row;
            });
            const count = rows.length - 1;
            const countLabel = count === 1 ? en['things.oneResult'] : en['things.results'].replace('{{count}}', String(count));
            return { ok: true, value: { rows, countLabel } };
        },

        getDestinationPicker(input: { taskId?: string }): NativeHostResult<NativeDestinationPicker> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || (input.taskId !== undefined && !isText(input.taskId))) return fail('INVALID_INPUT', 'A task ID must be text');
            const state = useTaskStore.getState();
            const task = input.taskId === undefined ? null : state._tasksById.get(input.taskId);
            if (input.taskId !== undefined && (!task || task.deletedAt)) return fail('INVALID_INPUT', 'Task not found');
            const areas = state.areas.filter(area => !area.deletedAt).sort(compareAreasByOrder);
            const areaIds = new Set(areas.map(area => area.id));
            const { active, deferred } = groupProjectsForPicker(state.projects.filter(isSelectableProjectForTaskAssignment), areas);
            const projectRow = deps.projectRow(new Date());
            const row = (later: boolean) => (project: Project) => ({
                areaId: project.areaId && areaIds.has(project.areaId) ? project.areaId : null, deferred: later, project: projectRow(project),
            });
            return { ok: true, value: {
                selected: !task ? null : task.projectId ? { kind: 'project', id: task.projectId }
                    : task.areaId ? { kind: 'area', id: task.areaId } : { kind: 'none' },
                areas: areas.map(area => toNativeThingsArea(area, deps.themePreset())),
                projects: [...active.map(row(false)), ...deferred.map(row(true))],
            } };
        },

        getThingsListView(input: PageInput & { list: NativeThingsList; calendar?: NativeCalendarFeed; collapsedGroupIds?: string[] }): NativeHostResult<ThingsView> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || !isList(input.list) || !isPaging(input)) {
                return fail('INVALID_INPUT', 'A Things list, a bounded window and a revision for later pages are required');
            }
            const folded = readFolds(input.collapsedGroupIds);
            if (!folded) return fail('INVALID_INPUT', 'Invalid collapsed groups');
            const feed = readCalendarFeed(input.calendar);
            if (!feed) return fail('INVALID_INPUT', 'A valid calendar feed is required');
            const now = new Date();
            const revision = `${deps.revision(now)}:${input.list}:${paramsKey([input.collapsedGroupIds, feed.calendars, feed.events])}`;
            if (input.revision !== undefined && input.revision !== revision) return fail('STALE_REVISION', 'The list changed; read it again');
            if (cached?.revision !== revision) {
                const source = listInput(input.list, now, feed);
                const content = visibleContent(source, folded);
                const { _allTasks: tasks } = useTaskStore.getState();
                // Only Today mixes areas in one group; elsewhere an area filter hides whole groups.
                const hides = input.list === 'today' && source.tasks !== tasks;
                cached = { revision, input: source, content, full: hides ? buildThingsListContent({ ...source, tasks }).groups : content.unfolded };
            }
            const t = deps.t();
            const formatDate = deps.formatDate();
            const { areas, _tasksById: tasks } = useTaskStore.getState();
            const area = areas.find(({ id, deletedAt }) => id === getThingsAreaId(input.list) && !deletedAt);
            const view = buildThingsListViewModel({
                ...cached.input, offset: input.offset, limit: input.limit, t, formatDate,
            }, cached.content);
            const rows = deps.rows(view.groups.flatMap(group => group.items
                .filter(item => !item.isProjection)
                .map(item => ({ task: tasks.get(item.id)!, context: rowContext(input.list, group) }))), now);
            let row = 0;
            const items: ThingsItem[] = [];
            const groups = view.groups.map(group => {
                for (const item of group.items) {
                    const day = group.kind === 'month' ? getThingsUpcomingDay({
                        startTime: item.startDay ?? undefined, dueDate: item.deadlineDay ?? undefined,
                    }, view.today) : null;
                    const common = { groupId: group.id, dropGroup: day ? `day:${day}` : group.id, day: day ? formatDate(day, 'EEE d') : null };
                    items.push(item.isProjection
                        ? { ...common, type: 'projection', id: item.id, title: item.title }
                        : { ...common, type: 'task', row: rows[row++] });
                }
                const { id, kind, key, title, start, count } = group;
                return {
                    id, kind, key, title, start, count, collapsed: folded.has(id),
                    number: kind === 'day' ? formatDate(key, 'd') : null,
                    weekday: kind === 'day' ? formatDate(key, 'EEEE') : null,
                    events: group.events.map(event => ({
                        time: event.allDay ? t('calendar.allDay') : formatDate(event.start, 'p'), title: event.title,
                    })),
                };
            });
            const laterProjects = folded.has('later') ? [] : cached.content.laterProjects;
            if (area) deps.drops.area(area.id, revision, cached.content.projects, laterProjects);
            return { ok: true, value: {
                version: NATIVE_HOST_CONTRACT_VERSION, revision, title: view.title, groupBy: input.list, validUntil: view.validUntil, total: view.total,
                area: area ? {
                    ...toNativeThingsArea(area, deps.themePreset()),
                    projects: cached.content.projects.map(deps.projectRow(now)),
                    laterProjects: laterProjects.map(deps.projectRow(now)),
                    actions: buildNativeAreaActions(area, t),
                } : null,
                drag: deps.drops.things(input.list, revision, cached.content.groups, cached.full, view.today),
                groups, items,
            } };
        },

        openThingsCapture(input: { list: NativeThingsList }): NativeHostResult<NativeQuickCaptureView> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || !isList(input.list) || Object.keys(input).length !== 1) {
                return fail('INVALID_INPUT', 'A Things list is required');
            }
            const defaults = getThingsCreateDefaults(input.list, new Date());
            if (defaults?.status !== 'next') return fail('INVALID_INPUT', 'This list cannot create a task');
            const { settings, areas, projects } = useTaskStore.getState();
            const options = createQuickCaptureOptions({ projects, defaultAreaId: defaults.areaId ?? resolveQuickCaptureDefaultAreaId(settings, areas) });
            return deps.getQuickCaptureView({ text: '', options: { ...options, status: defaults.status, startTime: defaults.startTime ?? null, startDefault: defaults.startTime } });
        },
    };
}
