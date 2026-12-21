import { describe, expect, it } from 'vitest';
import { getReminderCompletionBlocker, resolveNotificationOpenRoute } from './mobile-notification-open';
import type { Task } from './types';

describe('mobile notification open routing', () => {
    it('routes each kind of tap', () => {
        const clock = { now: () => 5, nextTaskOpenSequence: () => 1 };
        expect(resolveNotificationOpenRoute({ actionIdentifier: 'Snooze', taskId: 't' }, clock)).toEqual({ type: 'none' });
        expect(resolveNotificationOpenRoute({ actionIdentifier: 'complete', taskId: 't', notificationId: ' task:t ' }, clock))
            .toEqual({ type: 'complete', taskId: 't', actionKey: 'task:t:t:complete' });
        expect(resolveNotificationOpenRoute({ kind: 'project-review', projectId: 'p' }, clock)).toEqual({ type: 'review', openToken: '5', projectId: 'p' });
        expect(resolveNotificationOpenRoute({ taskId: 't' }, clock)).toEqual({ type: 'task', taskId: 't', openToken: 'notification:5:1' });
        expect(resolveNotificationOpenRoute({ notificationId: 'digest:weekly-review' }, clock)).toEqual({ type: 'weekly-review', openToken: 'digest:weekly-review' });
        expect(resolveNotificationOpenRoute(null, clock)).toEqual({ type: 'none' });
    });

    it('completes only a live, actionable task', () => {
        const base = { id: 't', title: 'T', createdAt: '', updatedAt: '' } as Task;
        expect(getReminderCompletionBlocker(undefined)).toBe('task-not-found');
        expect(getReminderCompletionBlocker({ ...base, status: 'next', deletedAt: '2026-09-01T00:00:00.000Z' })).toBe('task-deleted');
        expect(getReminderCompletionBlocker({ ...base, status: 'reference' })).toBe('not-actionable');
        expect(getReminderCompletionBlocker({ ...base, status: 'waiting' })).toBeNull();
    });
});
