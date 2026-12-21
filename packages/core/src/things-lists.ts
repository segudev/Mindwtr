import { format } from 'date-fns';
import { isTaskVisibleInInbox } from './area-filter';
import { safeParseDate } from './date';
import type { Project, Task } from './types';

export const THINGS_EVENING_HOUR = 18;
export const THINGS_UPCOMING_DAYS = 7;

export type ThingsList =
    | 'inbox'
    | 'today'
    | 'upcoming'
    | 'anytime'
    | 'someday'
    | 'logbook'
    | 'waiting'
    | 'reference'
    | `project:${string}`
    | `area:${string}`;

export type ThingsDestination = ThingsList | 'evening' | `day:${string}`;

export type ThingsListContext = {
    now: Date;
    today: string;
    projectById: Map<string, Project>;
};

export type ThingsCounts = {
    inbox: number;
    today: number;
    dueToday: number;
    overdue: number;
};

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const addLocalDays = (now: Date, days: number): Date => (
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
);

export function getThingsDay(value: string | Date | undefined | null): string {
    const date = value instanceof Date ? value : safeParseDate(value);
    return date ? format(date, 'yyyy-MM-dd') : '';
}

export function getThingsUpcomingDays(now: Date): string[] {
    return Array.from({ length: THINGS_UPCOMING_DAYS }, (_, index) => getThingsDay(addLocalDays(now, index + 1)));
}

export function getThingsListsValidUntil(now: Date): number {
    return addLocalDays(now, 1).getTime();
}

export function createThingsListContext(projects: readonly Project[], now: Date): ThingsListContext {
    return { now, today: getThingsDay(now), projectById: new Map(projects.map((project) => [project.id, project])) };
}

export const getThingsProjectId = (list: ThingsDestination): string | undefined => (
    list.startsWith('project:') ? list.slice('project:'.length) : undefined
);

export const getThingsAreaId = (list: ThingsDestination): string | undefined => (
    list.startsWith('area:') ? list.slice('area:'.length) : undefined
);

const isLogged = (task: Task): boolean => task.status === 'done' || task.status === 'archived';

export function getThingsUpcomingDay(task: Task, today: string): string | undefined {
    return [getThingsDay(task.startTime), getThingsDay(task.dueDate)].filter((day) => day > today).sort()[0];
}

export function isTaskInThingsList(task: Task, list: ThingsList, context: ThingsListContext): boolean {
    if (task.deletedAt || task.purgedAt) return false;
    const { today, projectById } = context;
    const project = task.projectId ? projectById.get(task.projectId) : undefined;
    const projectId = getThingsProjectId(list);
    if (projectId !== undefined && project?.status === 'archived' && !project.deletedAt) {
        return project.id === projectId && isLogged(task);
    }
    if (list === 'logbook') return isLogged(task);
    if (isLogged(task) || project?.deletedAt || project?.status === 'archived') return false;
    if (projectId !== undefined) return projectId !== '' && task.projectId === projectId;
    const areaId = getThingsAreaId(list);
    if (areaId !== undefined) return !task.projectId && task.areaId === areaId;
    if (list === 'waiting' || list === 'reference' || list === 'someday') return task.status === list;
    if (list === 'inbox') return task.status === 'inbox' && isTaskVisibleInInbox(task, { projectById });
    if (task.status === 'reference') return false;
    if (list === 'upcoming') return getThingsUpcomingDay(task, today) !== undefined;
    const start = getThingsDay(task.startTime);
    const hasStarted = Boolean(start) && start <= today;
    if (list === 'today') {
        const due = getThingsDay(task.dueDate);
        return Boolean(task.isFocusedToday || (due && due <= today) || (hasStarted && task.status !== 'someday'));
    }
    return task.status !== 'inbox' && task.status !== 'someday' && (!start || hasStarted);
}

export function isTaskThisEvening(task: Task, today: string): boolean {
    const start = safeParseDate(task.startTime);
    return start !== null && getThingsDay(start) === today && start.getHours() >= THINGS_EVENING_HOUR;
}

export function isTaskLaterInProject(task: Task, context: ThingsListContext): boolean {
    return getThingsDay(task.startTime) > context.today && !isTaskInThingsList(task, 'today', context);
}

export function isTaskDeadlineOverdue(task: Task, today: string): boolean {
    const due = getThingsDay(task.dueDate);
    return due !== '' && due < today;
}

export function getThingsMovePatch(
    destination: ThingsDestination,
    now: Date,
    options: { canStar?: boolean } = {},
): Partial<Task> | undefined {
    const today = getThingsDay(now);
    const star = options.canStar === false ? {} : { isFocusedToday: true };
    const projectId = getThingsProjectId(destination);
    if (projectId) return { projectId, sectionId: undefined, areaId: undefined, status: 'next' };
    const areaId = getThingsAreaId(destination);
    if (areaId) return { projectId: undefined, sectionId: undefined, areaId, status: 'next' };
    if (destination.startsWith('day:')) {
        const day = destination.slice('day:'.length);
        if (!DAY_KEY_PATTERN.test(day) || !safeParseDate(day)) return undefined;
        return { status: 'next', startTime: day, ...(day === today ? star : { isFocusedToday: false }) };
    }
    switch (destination) {
        case 'inbox':
            return {
                status: 'inbox',
                projectId: undefined,
                areaId: undefined,
                sectionId: undefined,
                startTime: undefined,
                isFocusedToday: false,
            };
        case 'today':
            return { status: 'next', startTime: today, ...star };
        case 'evening':
            return { status: 'next', startTime: `${today}T${THINGS_EVENING_HOUR}:00`, ...star };
        case 'anytime':
            return { status: 'next', startTime: undefined, isFocusedToday: false };
        case 'someday':
            return { status: 'someday', startTime: undefined, isFocusedToday: false };
        default:
            return undefined;
    }
}

export function getThingsCreateDefaults(
    destination: ThingsDestination,
    now: Date,
    options: { sectionId?: string; tag?: string } = {},
): Partial<Task> | undefined {
    if (destination === 'logbook') return undefined;
    const tags = options.tag ? { tags: [options.tag] } : {};
    const projectId = getThingsProjectId(destination);
    if (projectId !== undefined) {
        if (!projectId) return undefined;
        return {
            status: 'next',
            projectId,
            ...(options.sectionId ? { sectionId: options.sectionId } : {}),
            ...tags,
        };
    }
    const areaId = getThingsAreaId(destination);
    if (areaId !== undefined) return areaId ? { status: 'next', areaId, ...tags } : undefined;
    if (destination === 'today' || destination === 'evening' || destination.startsWith('day:')) {
        const patch = getThingsMovePatch(destination, now);
        return patch && { ...patch, ...tags };
    }
    if (destination === 'upcoming') return { status: 'next', startTime: getThingsUpcomingDays(now)[0], ...tags };
    if (destination === 'anytime') return { status: 'next', ...tags };
    return { status: destination as Task['status'], ...tags };
}

export function getThingsCounts(tasks: readonly Task[], context: ThingsListContext): ThingsCounts {
    const counts: ThingsCounts = { inbox: 0, today: 0, dueToday: 0, overdue: 0 };
    for (const task of tasks) {
        if (isTaskInThingsList(task, 'inbox', context)) counts.inbox += 1;
        if (!isTaskInThingsList(task, 'today', context)) continue;
        counts.today += 1;
        if (isTaskDeadlineOverdue(task, context.today)) counts.overdue += 1;
        else if (getThingsDay(task.dueDate) === context.today) counts.dueToday += 1;
    }
    return counts;
}
