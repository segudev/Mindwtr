import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Task } from '@mindwtr/core';
import { setTaskCompletionLingerMs } from '../../lib/task-completion-linger';
import { useLingeringTasks } from './things-motion';

it.each(['archived', 'done'] as const)('keeps undo across reloads but drops it after a newer %s revision', status => {
    const root = createRoot(document.createElement('div'));
    const active: Task = { id: 'a', title: 'Call', status: 'next', tags: [], contexts: [], rev: 1, updatedAt: '2026-01-01', createdAt: '2026-01-01' };
    const done: Task = { ...active, status: 'done', rev: 2 };
    let rows!: ReturnType<typeof useLingeringTasks>;
    function List({ tasks }: { tasks: Task[] }) {
        rows = useLingeringTasks(tasks, 'today');
        return null;
    }
    const show = (task: Task) => flushSync(() => root.render(createElement(List, { tasks: [task] })));
    setTaskCompletionLingerMs(1500);
    try {
        show(active);
        show(done);
        show({ ...done });
        expect(rows.undo(active.id)).toBeTypeOf('function');
        expect(rows.shown).toEqual([active]);
        const synced: Task = { ...done, status, rev: 3, revBy: 'phone' };
        show(synced);
        expect(rows.undo(active.id)).toBeUndefined();
        expect(rows.shown).toEqual([synced]);
    } finally {
        root.unmount();
        setTaskCompletionLingerMs(0);
    }
});
