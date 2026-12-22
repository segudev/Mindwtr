import type { ExternalCalendarSubscription } from '@mindwtr/core';
import type { SystemCalendarPermissionStatus, SystemCalendarPushTarget } from '../../../lib/system-calendar';

import { SettingsCalendarPage } from './SettingsCalendarPage';
import { SettingsMcpSection } from './SettingsMcpSection';

type Labels = {
    calendarIntegrationGuideTitle: string;
    calendar: string;
    calendarDesc: string;
    calendarName: string;
    calendarUrl: string;
    calendarAdd: string;
    calendarChooseLocalFile: string;
    calendarRemove: string;
    calendarColorAuto: string;
    calendarShowInAreas: string;
    calendarAllAreas: string;
    externalCalendars: string;
    calendarSystemTitle: string;
    calendarSystemDesc: string;
    calendarSystemStatus: string;
    calendarSystemPermissionGranted: string;
    calendarSystemPermissionUndetermined: string;
    calendarSystemPermissionDenied: string;
    calendarSystemPermissionUnsupported: string;
    calendarSystemRequestAccess: string;
    calendarSystemDeniedHint: string;
    calendarPushTitle: string;
    calendarPushDesc: string;
    calendarPushDeviceCopiesHint: string;
    calendarPushEnable: string;
    calendarPushTarget: string;
    calendarPushManagedTarget: string;
    calendarPushRefresh: string;
    calendarPushLoading: string;
    calendarPushTargetHint: string;
    calendarPushIncludeStartDates: string;
    calendarPushIncludeStartDatesDesc: string;
};

type SettingsIntegrationsPageProps = {
    t: Labels;
    isTauri: boolean;
    newCalendarName: string;
    newCalendarUrl: string;
    calendarError: string | null;
    externalCalendars: ExternalCalendarSubscription[];
    showSystemCalendarSection: boolean;
    systemCalendarPermission: SystemCalendarPermissionStatus;
    calendarPushEnabled: boolean;
    calendarPushIncludeStartDates?: boolean;
    calendarPushTargetCalendarId: string | null;
    calendarPushTargets: SystemCalendarPushTarget[];
    calendarPushLoading: boolean;

    theme?: string;
    onCalendarNameChange: (value: string) => void;
    onCalendarUrlChange: (value: string) => void;
    onAddCalendar: () => void;
    onChooseLocalCalendarFile: () => Promise<void> | void;
    onToggleCalendar: (id: string, enabled: boolean) => void;
    onCalendarColorChange: (id: string, color: string | undefined) => void;
    onRemoveCalendar: (id: string) => void;
    onRequestSystemCalendarPermission: () => void;
    onToggleCalendarPush: (enabled: boolean) => Promise<void> | void;
    onToggleCalendarPushIncludeStartDates?: (includeStartDates: boolean) => Promise<void> | void;
    onCalendarPushTargetChange: (id: string | null) => Promise<void> | void;
    onRefreshCalendarPushTargets: () => Promise<void> | void;
    maskCalendarUrl: (url: string) => string;
};

export function SettingsIntegrationsPage({
    t,
    isTauri,
    newCalendarName,
    newCalendarUrl,
    calendarError,
    externalCalendars,
    showSystemCalendarSection,
    systemCalendarPermission,
    calendarPushEnabled,
    calendarPushIncludeStartDates = true,
    calendarPushTargetCalendarId,
    calendarPushTargets,
    calendarPushLoading,
    theme,
    onCalendarNameChange,
    onCalendarUrlChange,
    onAddCalendar,
    onChooseLocalCalendarFile,
    onToggleCalendar,
    onCalendarColorChange,
    onRemoveCalendar,
    onRequestSystemCalendarPermission,
    onToggleCalendarPush,
    onToggleCalendarPushIncludeStartDates,
    onCalendarPushTargetChange,
    onRefreshCalendarPushTargets,
    maskCalendarUrl,
}: SettingsIntegrationsPageProps) {
    return (
        <div className="space-y-6">
            <SettingsCalendarPage
                t={t}
                newCalendarName={newCalendarName}
                newCalendarUrl={newCalendarUrl}
                calendarError={calendarError}
                externalCalendars={externalCalendars}
                showSystemCalendarSection={showSystemCalendarSection}
                systemCalendarPermission={systemCalendarPermission}
                calendarPushEnabled={calendarPushEnabled}
                calendarPushIncludeStartDates={calendarPushIncludeStartDates}
                calendarPushTargetCalendarId={calendarPushTargetCalendarId}
                calendarPushTargets={calendarPushTargets}
                calendarPushLoading={calendarPushLoading}
                theme={theme}
                onCalendarNameChange={onCalendarNameChange}
                onCalendarUrlChange={onCalendarUrlChange}
                onAddCalendar={onAddCalendar}
                onChooseLocalCalendarFile={isTauri ? onChooseLocalCalendarFile : undefined}
                onToggleCalendar={onToggleCalendar}
                onCalendarColorChange={onCalendarColorChange}
                onRemoveCalendar={onRemoveCalendar}
                onRequestSystemCalendarPermission={onRequestSystemCalendarPermission}
                onToggleCalendarPush={onToggleCalendarPush}
                onToggleCalendarPushIncludeStartDates={onToggleCalendarPushIncludeStartDates}
                onCalendarPushTargetChange={onCalendarPushTargetChange}
                onRefreshCalendarPushTargets={onRefreshCalendarPushTargets}
                maskCalendarUrl={maskCalendarUrl}
            />

            <SettingsMcpSection isTauri={isTauri} />
        </div>
    );
}
