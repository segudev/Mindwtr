import { format } from 'date-fns';
import { isTaskVisibleInInbox } from './area-filter';
import { hasTimeComponent, safeParseDate } from './date';
import { isThingsEveningPlaceholder, THINGS_EVENING_HOUR } from './things-evening';
import type { Project, Task } from './types';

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

export type ThingsMoveTask = Pick<Task, 'status'>
    & Partial<Pick<Task, 'startTime' | 'isFocusedToday' | 'reminderPolicy' | 'suppressMindwtrReminders' | 'startReminderLeadMinutes'>>;

export const THINGS_NEW_TASK: ThingsMoveTask = { status: 'inbox', reminderPolicy: 'inherit' };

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
const ZONED_TIME_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/i;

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
    const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), THINGS_EVENING_HOUR);
    return now < evening ? evening.getTime() : addLocalDays(now, 1).getTime();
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

export function getThingsUpcomingDay(task: Pick<Task, 'startTime' | 'dueDate'>, today: string): string | undefined {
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
    const start = getThingsDay(task.startTime);
    const due = getThingsDay(task.dueDate);
    const hasStarted = Boolean(start) && start <= today;
    const isInToday = Boolean(task.isFocusedToday || (due && due <= today) || (hasStarted && task.status !== 'someday'));
    if (list === 'today') return isInToday;
    if (list === 'upcoming') return !isInToday && getThingsUpcomingDay(task, today) !== undefined;
    return task.status === 'next' && project?.status !== 'someday' && (!start || hasStarted);
}

export function isTaskThisEvening(task: Pick<Task, 'startTime'>, today: string): boolean {
    const start = safeParseDate(task.startTime);
    return start !== null && getThingsDay(start) === today && start.getHours() >= THINGS_EVENING_HOUR;
}

export function isTaskLaterInProject(task: Task, context: ThingsListContext): boolean {
    return getThingsDay(task.startTime) > context.today && !isTaskInThingsList(task, 'today', context);
}

export function isTaskLaterOrSomeday(task: Task, context: ThingsListContext): boolean {
    return isTaskLaterInProject(task, context) || (task.status === 'someday' && !isTaskInThingsList(task, 'today', context));
}

export const isTaskCurrent = (task: Task, context: ThingsListContext): boolean => (
    task.status !== 'reference' && !isTaskLaterOrSomeday(task, context)
);

export function isProjectLaterOrSomeday(project: Pick<Project, 'status' | 'startDate'>, context: ThingsListContext): boolean {
    return project.status === 'someday' || getThingsDay(project.startDate) > context.today;
}

export function isTaskDeadlineOverdue(task: Task, today: string): boolean {
    const due = getThingsDay(task.dueDate);
    return due !== '' && due < today;
}

function getStartOnDay(task: ThingsMoveTask, day: string): string {
    const start = hasTimeComponent(task.startTime) ? safeParseDate(task.startTime) : null;
    if (!start || !task.startTime || isThingsEveningPlaceholder(task)) return day;
    const moved = `${day}T${format(start, 'HH:mm')}`;
    return ZONED_TIME_PATTERN.test(task.startTime) ? new Date(moved).toISOString() : moved;
}

export function getThingsMovePatch(
    destination: ThingsDestination,
    task: ThingsMoveTask,
    now: Date,
): Partial<Task> | undefined {
    const today = getThingsDay(now);
    const leaveToday = { isFocusedToday: false, focusOrder: undefined };
    const clarify: Partial<Task> = task.status === 'inbox' ? { status: 'next' } : {};
    const projectId = getThingsProjectId(destination);
    if (projectId) return { projectId, sectionId: undefined, areaId: undefined, ...clarify };
    const areaId = getThingsAreaId(destination);
    if (areaId) return { projectId: undefined, sectionId: undefined, areaId, ...clarify };
    const queuedStar = task.isFocusedToday && getThingsDay(task.startTime) > today ? { isFocusedToday: false } : {};
    const day = destination.startsWith('day:') ? destination.slice('day:'.length) : today;
    if (!DAY_KEY_PATTERN.test(day) || !safeParseDate(day)) return undefined;
    const status = task.status === 'waiting' ? 'waiting' : 'next';
    if (destination === 'today' || destination.startsWith('day:')) {
        return { status, startTime: getStartOnDay(task, day), ...(day > today ? leaveToday : queuedStar) };
    }
    switch (destination) {
        case 'inbox':
            return {
                status: 'inbox',
                projectId: undefined,
                areaId: undefined,
                sectionId: undefined,
                startTime: undefined,
                ...leaveToday,
            };
        case 'evening': {
            const kept = getStartOnDay(task, today);
            const startTime = isTaskThisEvening({ startTime: kept }, today) ? kept : `${today}T${THINGS_EVENING_HOUR}:00`;
            return { status, startTime, ...queuedStar };
        }
        case 'anytime':
            return { status: 'next', startTime: undefined, ...leaveToday };
        case 'someday':
            return { status: 'someday', startTime: undefined, ...leaveToday };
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
        const patch = getThingsMovePatch(destination, THINGS_NEW_TASK, now);
        return patch && { status: patch.status, startTime: patch.startTime, ...tags };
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
