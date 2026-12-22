import { type NativeCalendarCommandResult, type NativeDeviceCalendarSettingsEdit } from './native-host-contract-settings-calendar';

export type DeviceCalendarSettingStorage = {

    read(): Promise<[string | null, string | null]>;

};
export type DeviceCalendarSettingRequest = { requestId: string; edit: NativeDeviceCalendarSettingsEdit };
export type PreparedDeviceCalendarSetting = {
    version: 1; request: DeviceCalendarSettingRequest;
    storedBefore: string | null; markerBefore: string | null;
    storedAfter: string; markerAfter: string; result: NativeCalendarCommandResult;
};
export type DeviceCalendarSettingEnvelope = { request: DeviceCalendarSettingRequest; prepared: PreparedDeviceCalendarSetting };
export type DeviceCalendarSettingPreparation = { kind: 'noop'; result: NativeCalendarCommandResult }
    | { kind: 'prepared'; prepared: PreparedDeviceCalendarSetting };

