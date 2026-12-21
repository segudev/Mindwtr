import { hasTimeComponent, safeParseDate } from './date';
import { normalizeStartReminderLeadMinutes } from './due-reminder-lead';
import { normalizeTaskReminderPolicy } from './task-reminder-policy';
import type { Task } from './types';

export const THINGS_EVENING_HOUR = 18;

type StartReminderFields = Partial<Pick<Task, 'startTime' | 'reminderPolicy' | 'startReminderLeadMinutes'>>;

const hasExplicitStartReminder = (task: StartReminderFields): boolean => {
    const policy = normalizeTaskReminderPolicy(task.reminderPolicy);
    if (policy && policy !== 'inherit') return policy === 'send' || policy === 'start';
    return Boolean(normalizeStartReminderLeadMinutes(task.startReminderLeadMinutes));
};

export function isThingsEveningPlaceholder(task: StartReminderFields): boolean {
    const start = hasTimeComponent(task.startTime) ? safeParseDate(task.startTime) : null;
    return start !== null
        && start.getHours() === THINGS_EVENING_HOUR
        && start.getMinutes() === 0
        && start.getSeconds() === 0
        && !hasExplicitStartReminder(task);
}
