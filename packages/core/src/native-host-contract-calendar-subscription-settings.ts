import { type CalendarSubscriptionSettingEdit, type CalendarSubscriptionSettingWitness } from './calendar-subscription-settings-witness';
import type { CalendarSubscriptionSettingsModel } from './native-host-contract-settings-calendar';

export type { CalendarSubscriptionSettingEdit, CalendarSubscriptionSettingWitness, CalendarSubscriptionSettingsModel };
export type CalendarSubscriptionSettingRequest = { requestId: string; edit: CalendarSubscriptionSettingEdit; expected: CalendarSubscriptionSettingWitness };
export type CalendarSubscriptionSettingResult = { changed: boolean; toasts: []; open: null; clearDraft: false };
export type PreparedCalendarSubscriptionSetting = { version: 1; request: CalendarSubscriptionSettingRequest; preparedAt: string;
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; stamp: string };
export type CalendarSubscriptionSettingEnvelope = { request: CalendarSubscriptionSettingRequest; prepared: PreparedCalendarSubscriptionSetting };
export type CalendarSubscriptionSettingPreparation = { kind: 'noop'; result: CalendarSubscriptionSettingResult }
    | { kind: 'prepared'; prepared: PreparedCalendarSubscriptionSetting };
export type CalendarSubscriptionSettingsOptions = { model: CalendarSubscriptionSettingsModel; expected: CalendarSubscriptionSettingWitness };
export type CalendarSubscriptionSourceStorage = { read(): Promise<string | null> };

