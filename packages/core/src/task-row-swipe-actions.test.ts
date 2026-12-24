import { describe, expect, it } from 'vitest';
import { buildTaskRowSwipeActions } from './task-row-swipe-actions';
import type { TaskStatus } from './types';

const ids = (status: TaskStatus) => {
    const { swipeRight, swipeLeft } = buildTaskRowSwipeActions({ status, isFocusedToday: false }, (key) => key);
    return [swipeRight.id, swipeLeft.id];
};

describe('buildTaskRowSwipeActions', () => {
    it.each<[TaskStatus, string, string]>([
        ['inbox', 'focus', 'delete'],
        ['next', 'focus', 'delete'],
        ['waiting', 'focus', 'delete'],
        ['someday', 'focus', 'delete'],
        ['done', 'restore', 'delete'],
        ['reference', 'next', 'delete'],
        ['archived', 'done', 'delete'],
    ])('gives a %s task %s on the right and %s on the left', (status, right, left) => {
        expect(ids(status)).toEqual([right, left]);
    });

    it('offers to remove a focused task from Focus', () => {
        const { swipeRight } = buildTaskRowSwipeActions({ status: 'next', isFocusedToday: true }, (key) => key);
        expect(swipeRight).toMatchObject({ id: 'focus', focused: true, label: 'Remove from focus' });
    });
});
