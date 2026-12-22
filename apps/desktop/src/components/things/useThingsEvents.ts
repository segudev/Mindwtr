import { useEffect, useState } from 'react';
import {
    filterCalendarEventsForAreas, getThingsUpcomingDays, resolveAreaFilterSelection, safeParseDate, useTaskStore,
    type ExternalCalendarEvent, type ThingsList,
} from '@mindwtr/core';
import { fetchExternalCalendarEvents, type ExternalCalendarRead } from '../../lib/external-calendar-events';
import { readHiddenExternalCalendarIds } from '../views/calendar/use-calendar-external-events';

export function useThingsEvents(list: ThingsList | undefined, now: Date) {
    const [events, setEvents] = useState<ExternalCalendarEvent[]>([]);
    const filters = useTaskStore(s => s.settings.filters);
    const areas = useTaskStore(s => s.areas);
    const calendars = useTaskStore(s => s.settings.externalCalendars);
    useEffect(() => {
        if (list !== 'today' && list !== 'upcoming') return;
        const days = getThingsUpcomingDays(now);
        const start = list === 'today' ? now : safeParseDate(days[0])!;
        const end = list === 'today' ? new Date(now) : safeParseDate(days[days.length - 1])!;
        end.setDate(end.getDate() + 1);
        let cancelled = false;
        const display = ({ events, calendars }: ExternalCalendarRead) => {
            if (cancelled) return;
            const hidden = readHiddenExternalCalendarIds().value;
            for (const calendar of calendars) if (!calendar.enabled) hidden.add(calendar.id);
            setEvents(filterCalendarEventsForAreas(events, calendars, resolveAreaFilterSelection(filters, areas), areas)
                .filter(event => !hidden.has(event.sourceId)));
        };
        void fetchExternalCalendarEvents(start, end, display).then(display).catch(() => {
            if (!cancelled) setEvents([]);
        });
        return () => { cancelled = true; };
    }, [list, now, filters, areas, calendars]);
    return events;
}
