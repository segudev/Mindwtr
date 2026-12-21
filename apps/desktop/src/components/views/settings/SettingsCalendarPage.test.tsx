import { useState } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getEnglishSettingsLabels } from './labels';
import { SettingsCalendarPage } from './SettingsCalendarPage';

const baseProps = {
    t: getEnglishSettingsLabels(),
    newCalendarName: '',
    newCalendarUrl: '',
    calendarError: null,
    externalCalendars: [],
    showSystemCalendarSection: false,
    systemCalendarPermission: 'unsupported' as const,
    calendarPushEnabled: false,
    calendarPushIncludeStartDates: true,
    calendarPushTargetCalendarId: null,
    calendarPushTargets: [],
    calendarPushLoading: false,
    onCalendarNameChange: vi.fn(),
    onCalendarUrlChange: vi.fn(),
    onAddCalendar: vi.fn(),
    onToggleCalendar: vi.fn(),
    onCalendarColorChange: vi.fn(),
    onRemoveCalendar: vi.fn(),
    onRequestSystemCalendarPermission: vi.fn(),
    onToggleCalendarPush: vi.fn(),
    onToggleCalendarPushIncludeStartDates: vi.fn(),
    onCalendarPushTargetChange: vi.fn(),
    onRefreshCalendarPushTargets: vi.fn(),
    maskCalendarUrl: (url: string) => url,
};

const workCalendar = {
    id: 'work',
    name: 'Work',
    url: 'https://calendar.example/work.ics',
    enabled: true,
    color: '#2563EB',
};

describe('SettingsCalendarPage', () => {
    it('offers a local ICS file picker when available', () => {
        const onChooseLocalCalendarFile = vi.fn();
        const { getByRole } = render(
            <SettingsCalendarPage
                {...baseProps}
                onChooseLocalCalendarFile={onChooseLocalCalendarFile}
            />,
        );

        fireEvent.click(getByRole('button', { name: /^External calendars/ }));
        fireEvent.click(getByRole('button', { name: 'Choose local .ics file' }));

        expect(onChooseLocalCalendarFile).toHaveBeenCalledTimes(1);
    });

    it('changes an external calendar color from the swatches', () => {
        const onCalendarColorChange = vi.fn();
        const { getByRole } = render(
            <SettingsCalendarPage
                {...baseProps}
                externalCalendars={[workCalendar]}
                onCalendarColorChange={onCalendarColorChange}
            />,
        );

        fireEvent.click(getByRole('button', { name: /^External calendars/ }));
        fireEvent.click(getByRole('button', { name: 'Work #7C3AED' }));
        expect(onCalendarColorChange).toHaveBeenCalledWith('work', '#7C3AED');
    });

    it('keeps the feed and setup together and preserves edits when the card closes', () => {
        function CalendarSettings() {
            const [name, setName] = useState('');
            const [url, setUrl] = useState('');
            const [enabled, setEnabled] = useState(true);

            return (
                <SettingsCalendarPage
                    {...baseProps}
                    newCalendarName={name}
                    newCalendarUrl={url}
                    externalCalendars={[{ ...workCalendar, enabled }]}
                    onCalendarNameChange={setName}
                    onCalendarUrlChange={setUrl}
                    onToggleCalendar={(_id, checked) => setEnabled(checked)}
                    maskCalendarUrl={() => 'calendar.example/…'}
                />
            );
        }

        const { getByRole, getByText, queryByRole } = render(<CalendarSettings />);
        const external = getByRole('button', { name: /^External calendars/ });
        fireEvent.click(external);
        expect(getByRole('listitem')).toContainElement(getByText('calendar.example/…'));
        fireEvent.change(getByRole('textbox', { name: 'Name' }), { target: { value: 'Personal' } });
        fireEvent.change(getByRole('textbox', { name: 'ICS URL' }), { target: { value: 'https://example.test/private.ics' } });
        fireEvent.click(getByRole('checkbox', { name: 'Work' }));

        fireEvent.click(external);
        expect(queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
        expect(queryByRole('listitem')).not.toBeInTheDocument();

        fireEvent.click(external);
        expect(getByRole('textbox', { name: 'Name' })).toHaveValue('Personal');
        expect(getByRole('textbox', { name: 'ICS URL' })).toHaveValue('https://example.test/private.ics');
        expect(getByRole('checkbox', { name: 'Work' })).not.toBeChecked();
    });

});
