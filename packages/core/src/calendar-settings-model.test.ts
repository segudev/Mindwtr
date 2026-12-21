import { describe, expect, it } from 'vitest';
import { maskCalendarFeedUrl, planCalendarPushColor, setCalendarFeedColor } from './calendar-settings-model';

describe('Settings › Calendar rules', () => {
    it('shows a subscription URL as its scheme and host only: never a user name, a password or the path', () => {
        expect(maskCalendarFeedUrl('https://alex:s3cret@calendar.example.com/team/basic.ics')).toBe('https://calendar.example.com/...');
        expect(maskCalendarFeedUrl('user@calendar.example.com/private/feed')).toBe('calendar.example.com/...');
        expect(maskCalendarFeedUrl(' https://calendar.example.com/team/basic.ics ')).toBe('https://calendar.example.com/...');

        expect(maskCalendarFeedUrl('https://calendar.example.com/ical/a1b2c3d4e5f6/basic.ics')).not.toMatch(/basic|ics|e5f6/);
        expect(maskCalendarFeedUrl('https://calendar.example.com?token=abcdef')).toBe('https://calendar.example.com/...');
        expect(maskCalendarFeedUrl('https://calendar.example.com')).toBe('https://calendar.example.com');
        expect(maskCalendarFeedUrl('content://com.android.providers.downloads.documents/document/42')).toBe('content://com.android.providers.downloads.documents/...');
        expect(maskCalendarFeedUrl('webcal://alex:s3cret@h')).toBe('webcal://h');
        expect(maskCalendarFeedUrl('webcal://alex:s3cret@calendar.example.com/team.ics')).toBe('webcal://calendar.example.com/...');
    });

    it('writes nothing when a color is picked again', () => {
        const feeds = [{ id: 'team', name: 'Team', url: 'https://example.com/team.ics', enabled: true, color: '#059669' }, { id: 'auto', name: 'Auto', url: 'https://example.com/auto.ics', enabled: true }];
        expect(setCalendarFeedColor(feeds, 'team', '#059669')).toBeNull();
        expect(setCalendarFeedColor(feeds, 'auto', undefined)).toBeNull();
        expect(setCalendarFeedColor(feeds, 'team', '#2563eb')?.[0]).toMatchObject({ color: '#2563EB' });
        expect(setCalendarFeedColor(feeds, 'team', undefined)?.[0]).not.toHaveProperty('color');

        expect(planCalendarPushColor('#059669', '#059669')).toBeNull();
        expect(planCalendarPushColor('#7c3aed', '#7C3AED')).toBeNull();
        expect(planCalendarPushColor('#3B82F6', '#059669')).toBe('#059669');
    });

});
