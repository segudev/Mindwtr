import { render } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@mindwtr/core';

import { DraggableProjectTaskRow, SortableProjectTaskRow } from './SortableRows';

const dragState = vi.hoisted(() => ({ activeTask: false }));
vi.mock('@dnd-kit/sortable', async () => {
    const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable');
    return {
        ...actual,
        useSortable: (options: Parameters<typeof actual.useSortable>[0]) => {
            const result = actual.useSortable(options);
            return dragState.activeTask
                ? { ...result, isOver: true, active: { data: { current: { type: 'task' } } } }
                : result;
        },
    };
});
afterEach(() => { dragState.activeTask = false; });

const taskItemProps = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[] }));
vi.mock('../../TaskItem', () => ({
    TaskItem: (props: Record<string, unknown>) => {
        taskItemProps.calls.push(props);
        return <div data-task-id={(props.task as Task).id}>{props.dragHandle as React.ReactNode}</div>;
    },
}));

const project: Project = {
    id: 'project-1',
    title: 'Launch',
    color: '#3b82f6',
    order: 0,
    status: 'active',
    tagIds: [],
    createdAt: '2026-05-12T00:00:00.000Z',
    updatedAt: '2026-05-12T00:00:00.000Z',
};

const task: Task = {
    id: 'task-1',
    title: 'Audit competitor websites',
    status: 'next',
    projectId: project.id,
    tags: [],
    contexts: [],
    createdAt: '2026-05-12T00:00:00.000Z',
    updatedAt: '2026-05-12T00:00:00.000Z',
};

const renderRow = (
    narrow: boolean,
    Row: typeof SortableProjectTaskRow | typeof DraggableProjectTaskRow,
    interactionDisabled = false,
) => {
    taskItemProps.calls = [];
    render(
        <DndContext>
            <SortableContext items={[task.id]}>
                <Row
                    task={task}
                    project={project}
                    narrow={narrow}
                    interactionDisabled={interactionDisabled}
                    availableSequenceLabel="Available"
                    laterSequenceLabel="Later"
                    dragLabel="Drag task: Move to project or area…"
                />
            </SortableContext>
        </DndContext>
    );
    return taskItemProps.calls[0] ?? {};
};

describe.each([
    ['SortableProjectTaskRow', SortableProjectTaskRow],
    ['DraggableProjectTaskRow', DraggableProjectTaskRow],
] as const)('%s narrow rows (#1019)', (_name, Row) => {
    it('removes drag and mutation capabilities for a read-only project row', () => {
        const props = renderRow(false, Row, true);

        expect(props.interactionDisabled).toBe(true);
        expect(props.dragHandle).toBeUndefined();
    });
});
