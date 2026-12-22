import { type NotificationSettingEdit, type NotificationSettingWitness } from './notification-settings-model';

export type NotificationSettingRequest = { requestId: string; edit: NotificationSettingEdit; expected: NotificationSettingWitness };

