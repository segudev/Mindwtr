import { readCalendarSubscriptionSettingWitness, CALENDAR_SUBSCRIPTION_REQUEST_BYTES, type CalendarSubscriptionSettingWitness } from './calendar-subscription-settings-witness';
import { detach, exact } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import { addCalendarFeed } from './calendar-settings-model';
import type { ExternalCalendarSubscription } from './ics';
import { calendarSubscriptionModules } from './store-calendar-subscription-modules';

export type CalendarSubscriptionAddRequest = { requestId: string; name: string; url: string; defaultName: string; expected: CalendarSubscriptionSettingWitness };
export type CalendarSubscriptionAddResult = { changed: true; toasts: []; open: null; clearDraft: true };
export type PreparedCalendarSubscriptionAdd = { version: 1; request: CalendarSubscriptionAddRequest; preparedAt: string;
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; stamp: string };
export type CalendarSubscriptionAddEnvelope = { request: CalendarSubscriptionAddRequest; prepared: PreparedCalendarSubscriptionAdd };
export type CalendarSubscriptionAddPreparation = { kind: 'noop'; result: CalendarSubscriptionAddResult }
    | { kind: 'prepared'; prepared: PreparedCalendarSubscriptionAdd };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const requestOf = (input: unknown): CalendarSubscriptionAddRequest | null => {
    if (!isNativeJsonWithinBytes(input, CALENDAR_SUBSCRIPTION_REQUEST_BYTES)) return null;
    const value = detach<Record<string, unknown>>(input);
    if (!value || !exact(value, ['requestId', 'name', 'url', 'defaultName', 'expected'])
        || typeof value.requestId !== 'string' || !UUID.test(value.requestId)
        || typeof value.name !== 'string' || value.name.length > 500
        || typeof value.url !== 'string' || value.url.length > 4000 || !value.url.trim()
        || typeof value.defaultName !== 'string' || value.defaultName.length > 500 || !value.defaultName.trim()) return null;
    const expected = readCalendarSubscriptionSettingWitness(value.expected);
    return expected ? { requestId: value.requestId, name: value.name, url: value.url, defaultName: value.defaultName, expected } : null;
};

export function planCalendarSubscriptionAdd(feeds: readonly ExternalCalendarSubscription[], input: CalendarSubscriptionAddRequest): ExternalCalendarSubscription[] | null {
    const request = requestOf(input);
    if (!request || feeds.some((feed) => feed.id === request.requestId)) return null;
    const next = addCalendarFeed(feeds, { id: request.requestId, name: request.name, url: request.url, defaultName: request.defaultName });

    return next ? JSON.parse(JSON.stringify(next)) as ExternalCalendarSubscription[] : null;
}

calendarSubscriptionModules.add = planCalendarSubscriptionAdd;

