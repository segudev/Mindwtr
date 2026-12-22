import type { AppSettings } from './types';

export const NOTIFICATION_SETTING_FIELDS = [
    'notificationsEnabled', 'startDateNotificationsEnabled', 'dueDateNotificationsEnabled',
    'weeklyReviewEnabled', 'dailyDigestMorningEnabled', 'dailyDigestEveningEnabled',
    'weeklyReviewDay', 'weeklyReviewTime', 'dailyDigestMorningTime', 'dailyDigestEveningTime',
    'taskReminderDefault', 'dateOnlyStartReminderTime', 'dateOnlyDueReminderTime',
] as const;
export type NotificationSettingField = typeof NOTIFICATION_SETTING_FIELDS[number];
type ToggleField = Exclude<NotificationSettingField, 'weeklyReviewDay' | 'weeklyReviewTime'
    | 'dailyDigestMorningTime' | 'dailyDigestEveningTime' | 'taskReminderDefault' | 'dateOnlyStartReminderTime' | 'dateOnlyDueReminderTime'>;
type TimeField = 'weeklyReviewTime' | 'dailyDigestMorningTime' | 'dailyDigestEveningTime' | 'dateOnlyStartReminderTime' | 'dateOnlyDueReminderTime';
export type NotificationSettingEdit = { type: ToggleField; value: boolean }
    | { type: TimeField; value: string } | { type: 'weeklyReviewDay'; value: number }
    | { type: 'taskReminderDefault'; value: 'send' | 'skip' };
export type NotificationSettingJson = null | boolean | number | string
    | NotificationSettingJson[] | { [name: string]: NotificationSettingJson };
export type NotificationSettingWitness = { present: boolean; value: NotificationSettingJson };

const record = (value: unknown): value is Record<string, unknown> => value !== null
    && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exact = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length
    && names.every((name) => Object.prototype.hasOwnProperty.call(value, name));

export function readNotificationSettingWitness(input: unknown): NotificationSettingWitness | null {
    if (!record(input) || !exact(input, ['present', 'value']) || typeof input.present !== 'boolean'
        || !input.present && input.value !== null) return null;
    let nodes = 0;
    const jsonValue = (value: unknown, depth: number): value is NotificationSettingJson => {
        if (++nodes > 256 || depth > 16) return false;
        if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
        if (typeof value === 'number') return Number.isFinite(value);
        if (Array.isArray(value)) return value.length <= 256 && Array.from(value).every((entry) => jsonValue(entry, depth + 1));
        return record(value) && Object.keys(value).length <= 256
            && Object.values(value).every((entry) => jsonValue(entry, depth + 1));
    };
    if (!jsonValue(input.value, 0)) return null;

    if (JSON.stringify(input.value).length > 1024) return null;
    const canonical = (value: NotificationSettingJson): NotificationSettingJson => Array.isArray(value)
        ? value.map(canonical) : record(value)
            ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, canonical(value[name] as NotificationSettingJson)]))
            : value;
    return { present: input.present, value: canonical(input.value) };
}

export function notificationSettingWitness(settings: AppSettings, field: NotificationSettingField): NotificationSettingWitness | null {
    const present = Object.prototype.hasOwnProperty.call(settings, field) && settings[field] !== undefined;
    return readNotificationSettingWitness({ present, value: present ? settings[field] : null });
}

