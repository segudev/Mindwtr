import { endOfDay, startOfDay, subMilliseconds } from 'date-fns';
import type { DateFormatter } from './date';
import { safeParseDate } from './date';
import { tFallback } from './i18n';
import type { ExternalCalendarEvent } from './ics';
import { getProjectSectionsForView } from './project-utils';
import { expandCalendarRecurringTasksInRange, isProjectedRecurringTask, type ProjectedRecurringTask } from './recurrence';
import { getExternalCalendarEventsForDay } from './review-utils';
import {
    compareAreasByOrder,
    compareProjectsByOrder,
    compareTasksByProjectOrder,
    sortTasksByBoardOrder,
    sortTasksByFocusOrder,
} from './task-utils';
import {
    createThingsListContext,
    getThingsAreaId,
    getThingsDay,
    getThingsListsValidUntil,
    getThingsProjectId,
    getThingsUpcomingDay,
    getThingsUpcomingDays,
    isTaskDeadlineOverdue,
    isTaskInThingsList,
    isTaskLaterInProject,
    isTaskThisEvening,
    type ThingsList,
    type ThingsListContext,
} from './things-lists';
import type { Area, Project, Section, Task } from './types';

const PROJECTION_HORIZON_MONTHS = 12;
const DEFAULT_WINDOW_LIMIT = 200;

export type ThingsGroupKind =
    | 'main'
    | 'evening'
    | 'day'
    | 'month'
    | 'area'
    | 'project'
    | 'section'
    | 'later'
    | 'completed-day'
    | 'completed';

export type ThingsGroup = {
    id: string;
    kind: ThingsGroupKind;
    key: string;
    name: string;
    tasks: Task[];
    events: ExternalCalendarEvent[];
};

export type ThingsListInput = {
    list: ThingsList;
    now: Date;
    tasks: readonly Task[];
    projects: readonly Project[];
    areas?: readonly Area[];
    sections?: readonly Section[];
    allSections?: readonly Section[];
    events?: readonly ExternalCalendarEvent[];
    tag?: string;
    includeLater?: boolean;
    includeCompleted?: boolean;
};

export type ThingsListContent = {
    groups: ThingsGroup[];
    projects: Project[];
    laterCount: number;
    completedCount: number;
};

export type ThingsListViewItem = {
    id: string;
    sourceTaskId: string;
    title: string;
    isProjection: boolean;
    isLater: boolean;
    startDay: string | null;
    deadlineDay: string | null;
    isOverdue: boolean;
};

export type ThingsListViewEvent = {
    id: string;
    sourceId: string;
    title: string;
    start: string;
    end: string;
    allDay: boolean;
};

export type ThingsListViewGroup = {
    id: string;
    kind: ThingsGroupKind;
    key: string;
    title: string;
    start: number;
    count: number;
    items: ThingsListViewItem[];
    events: ThingsListViewEvent[];
};

export type ThingsListViewModel = {
    list: ThingsList;
    title: string;
    today: string;
    validUntil: number;
    total: number;
    offset: number;
    limit: number;
    laterCount: number;
    completedCount: number;
    canCreate: boolean;
    projects: { id: string; title: string; areaId: string | null }[];
    groups: ThingsListViewGroup[];
};

type GroupCollector = {
    add: (kind: ThingsGroupKind, key: string, name?: string) => ThingsGroup;
    groups: () => ThingsGroup[];
};

const completionTime = (task: Task): string => task.completedAt || task.archivedAt || task.updatedAt;
const completionMs = (task: Task): number => safeParseDate(completionTime(task))?.getTime() ?? 0;
const byNewestCompletion = (a: Task, b: Task): number => completionMs(b) - completionMs(a);

const groupId = (kind: ThingsGroupKind, key: string): string => {
    if (kind === 'completed-day') return `completed:${key}`;
    return key ? `${kind}:${key}` : kind;
};

function createGroupCollector(): GroupCollector {
    const byId = new Map<string, ThingsGroup>();
    return {
        add: (kind, key, name = '') => {
            const id = groupId(kind, key);
            const existing = byId.get(id);
            if (existing) return existing;
            const group: ThingsGroup = { id, kind, key, name, tasks: [], events: [] };
            byId.set(id, group);
            return group;
        },
        groups: () => [...byId.values()],
    };
}

function sortThingsTasks(tasks: Task[], list: ThingsList): Task[] {
    if (list === 'logbook') return tasks.sort((a, b) => byNewestCompletion(a, b) || compareTasksByProjectOrder(a, b));
    const sorted = tasks.sort(compareTasksByProjectOrder);
    if (list === 'today') return sortTasksByFocusOrder(sorted);
    return getThingsProjectId(list) === undefined ? sortTasksByBoardOrder(sorted) : sorted;
}

const repeatsOnFixedSchedule = (task: Task): boolean => (
    typeof task.recurrence !== 'object' || task.recurrence.strategy !== 'fluid'
);

function occurrenceKey(task: Task): string {
    const series = typeof task.recurrence === 'object' && task.recurrence.seriesId?.trim();
    const source = isProjectedRecurringTask(task) ? task.sourceTaskId : task.id;
    return `${series || source}:${getThingsDay(task.dueDate ?? task.startTime)}`;
}

export function getThingsRepeatProjections(
    tasks: readonly Task[],
    context: ThingsListContext,
    list: 'today' | 'upcoming' = 'upcoming',
): ProjectedRecurringTask[] {
    const { now, today } = context;
    const days = list === 'today' ? [today] : getThingsUpcomingDays(now);
    const lastDay = days[days.length - 1]!;
    const range = {
        startIso: days[0]!,
        endIso: list === 'today' ? endOfDay(now).toISOString()
            : getThingsDay(new Date(now.getFullYear(), now.getMonth() + PROJECTION_HORIZON_MONTHS, now.getDate())),
    };
    const projectedAt = (list === 'today' ? subMilliseconds(startOfDay(now), 1) : now).toISOString();
    const recurring = tasks.filter(task => task.recurrence && !task.deletedAt && !task.purgedAt);
    const seen = new Set(recurring.map(occurrenceKey));
    const projections: ProjectedRecurringTask[] = [];
    for (const task of recurring) {
        if (!repeatsOnFixedSchedule(task)) continue;
        if (list === 'today' && (!task.startTime && !task.dueDate || !isTaskInThingsList(task, 'today', context))) continue;
        const occurrences = expandCalendarRecurringTasksInRange(
            { ...task, showFutureRecurrence: true }, range, projectedAt, list === 'today' ? 1 : days.length + 1,
        );
        let first = true;
        for (const occurrence of occurrences) {
            if (!isProjectedRecurringTask(occurrence)) continue;
            if (list === 'upcoming') {
                const day = getThingsUpcomingDay(occurrence, today);
                if (!day || !isTaskInThingsList({ ...occurrence, startTime: day, dueDate: undefined }, list, context)) continue;
                if (!first && day > lastDay) break;
                first = false;
            } else if (!isTaskInThingsList(occurrence, list, context)) continue;
            const key = occurrenceKey(occurrence);
            if (seen.has(key)) continue;
            seen.add(key);
            projections.push(occurrence);
        }
    }
    return projections;
}

function groupToday(tasks: readonly Task[], input: ThingsListInput, today: string): ThingsGroup[] {
    const collector = createGroupCollector();
    collector.add('main', '').events = getExternalCalendarEventsForDay(input.events ?? [], input.now);
    for (const task of tasks) collector.add(isTaskThisEvening(task, today) ? 'evening' : 'main', '').tasks.push(task);
    return collector.groups();
}

function groupUpcoming(tasks: readonly Task[], input: ThingsListInput, context: ThingsListContext): ThingsGroup[] {
    const collector = createGroupCollector();
    const days = getThingsUpcomingDays(input.now);
    for (const day of days) {
        collector.add('day', day).events = getExternalCalendarEventsForDay(input.events ?? [], safeParseDate(day)!);
    }
    const lastDay = days[days.length - 1]!;
    [...tasks, ...getThingsRepeatProjections(input.tasks, context)]
        .filter((task) => !input.tag || task.tags.includes(input.tag))
        .map((task) => ({ task, day: getThingsUpcomingDay(task, context.today)! }))
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
        .forEach(({ task, day }) => {
            const group = day <= lastDay ? collector.add('day', day) : collector.add('month', day.slice(0, 7));
            group.tasks.push(task);
        });
    return collector.groups();
}

function groupByAreaAndProject(
    tasks: readonly Task[],
    input: ThingsListInput,
    context: ThingsListContext,
): ThingsGroup[] {
    const areas = (input.areas ?? []).filter((area) => !area.deletedAt).sort(compareAreasByOrder);
    const areaIds = new Set(areas.map((area) => area.id));
    const projects = [...context.projectById.values()].sort(compareProjectsByOrder);
    const collector = createGroupCollector();
    const addProjects = (areaId?: string) => projects
        .filter((project) => (project.areaId && areaIds.has(project.areaId) ? project.areaId : undefined) === areaId)
        .forEach((project) => collector.add('project', project.id, project.title));
    collector.add('main', '');
    addProjects();
    for (const area of areas) {
        collector.add('area', area.id, area.name);
        addProjects(area.id);
    }
    const areasInUse = new Set<string>();
    for (const task of tasks) {
        const project = task.projectId ? context.projectById.get(task.projectId) : undefined;
        const areaId = project ? project.areaId : task.projectId ? undefined : task.areaId;
        if (areaId && areaIds.has(areaId)) areasInUse.add(areaId);
        if (project) collector.add('project', project.id).tasks.push(task);
        else if (areaId && areaIds.has(areaId)) collector.add('area', areaId).tasks.push(task);
        else collector.add('main', '').tasks.push(task);
    }
    return collector.groups().filter((group) => group.tasks.length > 0 || (group.kind === 'area' && areasInUse.has(group.key)));
}

function groupProject(tasks: readonly Task[], input: ThingsListInput, project: Project | undefined): ThingsGroup[] {
    const collector = createGroupCollector();
    collector.add('main', '');
    const sections = getProjectSectionsForView(project, input.sections ?? [], input.allSections ?? input.sections ?? []);
    const sectionIds = new Set(sections.map((section) => section.id));
    for (const section of sections) collector.add('section', section.id, section.title);
    for (const task of tasks) {
        const sectionId = task.sectionId && sectionIds.has(task.sectionId) ? task.sectionId : undefined;
        (sectionId ? collector.add('section', sectionId) : collector.add('main', '')).tasks.push(task);
    }
    return collector.groups();
}

function groupLogbook(tasks: readonly Task[]): ThingsGroup[] {
    const collector = createGroupCollector();
    for (const task of tasks) collector.add('completed-day', getThingsDay(completionTime(task))).tasks.push(task);
    return collector.groups();
}

function getListedProjects(input: ThingsListInput): Project[] {
    const areaId = getThingsAreaId(input.list);
    return input.projects
        .filter((project) => {
            if (project.deletedAt) return false;
            if (input.list === 'logbook') return project.status === 'archived';
            if (project.status === 'archived') return false;
            return areaId !== undefined ? project.areaId === areaId : input.list === 'someday' && project.status === 'someday';
        })
        .sort(compareProjectsByOrder);
}

export function buildThingsListContent(input: ThingsListInput): ThingsListContent {
    const context = createThingsListContext(input.projects, input.now);
    const matchesTag = (task: Task): boolean => !input.tag || task.tags.includes(input.tag);
    const members = sortThingsTasks(
        input.tasks.filter((task) => isTaskInThingsList(task, input.list, context) && matchesTag(task)),
        input.list,
    );
    const listed = { projects: getListedProjects(input), laterCount: 0, completedCount: 0 };
    const withContent = (groups: ThingsGroup[]): ThingsGroup[] => (
        groups.filter((group) => group.kind !== 'main' || group.tasks.length > 0 || group.events.length > 0)
    );
    const projectId = getThingsProjectId(input.list);

    if (projectId !== undefined) {
        const project = context.projectById.get(projectId);
        const archived = project?.status === 'archived';
        const later = new Set(archived ? [] : members.filter((task) => isTaskLaterInProject(task, context)));
        const completed = archived ? [] : input.tasks
            .filter((task) => task.projectId === projectId && isTaskInThingsList(task, 'logbook', context) && matchesTag(task))
            .sort(byNewestCompletion);
        const groups = groupProject(
            input.includeLater ? members : members.filter((task) => !later.has(task)),
            input,
            project && !project.deletedAt ? project : undefined,
        );
        const visibleGroups = groups.length > 1 ? groups : withContent(groups);
        if (input.includeCompleted && completed.length > 0) {
            visibleGroups.push({ id: 'completed', kind: 'completed', key: '', name: '', tasks: completed, events: [] });
        }
        return { ...listed, groups: visibleGroups, laterCount: later.size, completedCount: completed.length };
    }
    if (input.list === 'today') {
        const projections = getThingsRepeatProjections(input.tasks, context, 'today').filter(matchesTag);
        return { ...listed, groups: withContent(groupToday([...members, ...projections], input, context.today)) };
    }
    if (input.list === 'upcoming') return { ...listed, groups: groupUpcoming(members, input, context) };
    if (input.list === 'logbook') return { ...listed, groups: groupLogbook(members) };
    if (input.list === 'anytime' || input.list === 'someday') {
        return { ...listed, groups: groupByAreaAndProject(members, input, context) };
    }
    const main: ThingsGroup = { id: 'main', kind: 'main', key: '', name: '', tasks: members, events: [] };
    return { ...listed, groups: withContent([main]) };
}

export function getThingsListTitle(
    input: Pick<ThingsListInput, 'list' | 'projects' | 'areas'>,
    t: (key: string) => string,
): string {
    const projectId = getThingsProjectId(input.list);
    if (projectId !== undefined) return input.projects.find((project) => project.id === projectId)?.title ?? '';
    const areaId = getThingsAreaId(input.list);
    if (areaId !== undefined) return input.areas?.find((area) => area.id === areaId)?.name ?? '';
    switch (input.list) {
        case 'inbox': return tFallback(t, 'nav.inbox', 'Inbox');
        case 'today': return tFallback(t, 'quickDate.today', 'Today');
        case 'upcoming': return tFallback(t, 'agenda.upcoming', 'Upcoming');
        case 'anytime': return tFallback(t, 'things.anytime', 'Anytime');
        case 'someday': return tFallback(t, 'status.someday', 'Someday');
        case 'logbook': return tFallback(t, 'things.logbook', 'Logbook');
        case 'waiting': return tFallback(t, 'nav.waiting', 'Waiting');
        default: return tFallback(t, 'nav.reference', 'Reference');
    }
}

export function getThingsGroupTitle(
    group: ThingsGroup,
    now: Date,
    t: (key: string) => string,
    formatDate: DateFormatter,
): string {
    const yearSuffix = group.key.slice(0, 4) === getThingsDay(now).slice(0, 4) ? '' : ' yyyy';
    switch (group.kind) {
        case 'evening': return tFallback(t, 'things.evening', 'This Evening');
        case 'later': return tFallback(t, 'things.later', 'Later');
        case 'completed': return tFallback(t, 'things.logbook', 'Logbook');
        case 'day':
            return group.key === getThingsUpcomingDays(now)[0]
                ? tFallback(t, 'quickDate.tomorrow', 'Tomorrow')
                : formatDate(group.key, `EEEE, MMMM d${yearSuffix}`);
        case 'completed-day': return formatDate(group.key, `EEEE, MMMM d${yearSuffix}`);
        case 'month': return formatDate(`${group.key}-01`, `MMMM${yearSuffix}`);
        default: return group.name;
    }
}

type ThingsWindowInput = ThingsListInput & {
    t: (key: string) => string;
    formatDate: DateFormatter;
    offset?: number;
    limit?: number;
};

export function buildThingsListViewModel(input: ThingsWindowInput, content = buildThingsListContent(input)): ThingsListViewModel {
    const context = createThingsListContext(input.projects, input.now);
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    const limit = Math.max(1, Math.floor(input.limit ?? DEFAULT_WINDOW_LIMIT));
    const total = content.groups.reduce((sum, group) => sum + group.tasks.length, 0);
    const end = offset + limit;
    const isProjectList = getThingsProjectId(input.list) !== undefined;
    const project = context.projectById.get(getThingsProjectId(input.list) ?? '');

    const toItem = (task: Task): ThingsListViewItem => {
        const projection = isProjectedRecurringTask(task);
        return {
            id: task.id,
            sourceTaskId: projection ? task.sourceTaskId : task.id,
            title: task.title,
            isProjection: projection,
            isLater: isProjectList && isTaskLaterInProject(task, context),
            startDay: getThingsDay(task.startTime) || null,
            deadlineDay: getThingsDay(task.dueDate) || null,
            isOverdue: task.status !== 'done' && task.status !== 'archived' && isTaskDeadlineOverdue(task, context.today),
        };
    };

    let start = 0;
    const groups: ThingsListViewGroup[] = [];
    for (const group of content.groups) {
        const groupStart = start;
        const count = group.tasks.length;
        start += count;
        const beginsInWindow = groupStart >= offset && (groupStart < end || end >= total);
        if (!beginsInWindow && (groupStart >= end || start <= offset)) continue;
        groups.push({
            id: group.id,
            kind: group.kind,
            key: group.key,
            title: getThingsGroupTitle(group, input.now, input.t, input.formatDate),
            start: groupStart,
            count,
            items: group.tasks.slice(Math.max(0, offset - groupStart), Math.max(0, end - groupStart)).map(toItem),
            events: beginsInWindow
                ? group.events.map(({ id, sourceId, title, start: eventStart, end: eventEnd, allDay }) => (
                    { id, sourceId, title, start: eventStart, end: eventEnd, allDay }
                ))
                : [],
        });
    }

    return {
        list: input.list,
        title: getThingsListTitle(input, input.t),
        today: context.today,
        validUntil: getThingsListsValidUntil(input.now),
        total,
        offset,
        limit,
        laterCount: content.laterCount,
        completedCount: content.completedCount,
        canCreate: input.list !== 'logbook'
            && (!isProjectList || Boolean(project && !project.deletedAt && project.status !== 'archived')),
        projects: content.projects.map(({ id, title, areaId }) => ({ id, title, areaId: areaId ?? null })),
        groups,
    };
}
