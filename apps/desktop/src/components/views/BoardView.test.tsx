import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { KeyboardSensor } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { BoardView } from './BoardView';
import { LanguageProvider } from '../../contexts/language-context';
import { useTaskStore, type AppData, type Area, type Project, type Task } from '@mindwtr/core';
import { useUiStore } from '../../store/ui-store';

const { dndSensorCalls, dndState } = vi.hoisted(() => ({
    dndSensorCalls: [] as Array<{ sensor: unknown; options: unknown }>,
    dndState: {
        onDragEnd: undefined as undefined | ((event: unknown) => void),
        droppableNodes: new Map<string, HTMLElement | null>(),
    },
}));
vi.mock('@dnd-kit/core', () => ({
    DndContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: (event: unknown) => void }) => {
        dndState.onDragEnd = onDragEnd;
        return <div>{children}</div>;
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    KeyboardSensor: class {},
    PointerSensor: class {},
    useDroppable: ({ id }: { id: string }) => ({
        setNodeRef: (node: HTMLElement | null) => {
            dndState.droppableNodes.set(id, node);
        },
    }),
    useSensor: (sensor: unknown, options: unknown) => {
        dndSensorCalls.push({ sensor, options });
        return {};
    },
    useSensors: () => ([]),
    closestCorners: () => null,
}));

vi.mock('@dnd-kit/sortable', () => ({
    SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    sortableKeyboardCoordinates: () => undefined,
    verticalListSortingStrategy: {},
    useSortable: () => ({
        attributes: {},
        listeners: {},
        setNodeRef: () => {},
        transform: null,
        transition: undefined,
        isDragging: false,
    }),
}));

const renderWithProviders = () => {
    return render(
        <LanguageProvider>
            <BoardView />
        </LanguageProvider>
    );
};

const getRenderedTaskTitles = (column: HTMLElement, titles: string[]): string[] => (
    Array.from(column.querySelectorAll('[role="listitem"]'))
        .map((item) => titles.find((title) => item.textContent?.includes(title)))
        .filter((title): title is string => Boolean(title))
);

const setBoardStoreState = ({
    tasks = [],
    projects = [],
    areas = [],
    settings = {},
}: {
    tasks?: Task[];
    projects?: Project[];
    areas?: Area[];
    settings?: AppData['settings'];
}) => {
    useTaskStore.setState({
        tasks,
        projects,
        areas,
        settings,
        _allTasks: tasks,
        _allProjects: projects,
        _allAreas: areas,
    });
};

describe('BoardView', () => {
    beforeEach(() => {
        dndSensorCalls.length = 0;
        dndState.onDragEnd = undefined;
        dndState.droppableNodes.clear();
        window.localStorage.clear();
        setBoardStoreState({
            tasks: [],
            projects: [],
            areas: [],
            settings: {},
        });
        useUiStore.setState({
            boardFilters: { criteria: {} },
        });
    });

    it('registers keyboard coordinates for board task reordering', () => {
        renderWithProviders();

        const keyboardSensor = dndSensorCalls.find(({ sensor }) => sensor === KeyboardSensor);
        expect(keyboardSensor?.options).toMatchObject({
            coordinateGetter: sortableKeyboardCoordinates,
        });
    });

    it('never shows a later sequential step when a filter hides the current one', async () => {
        const at = '2026-05-18T12:00:00.000Z';
        const step = (id: string, title: string, order: number, contexts: string[]): Task => ({
            id, title, status: 'next', projectId: 'trip', order, contexts, tags: [], createdAt: at, updatedAt: at,
        });
        setBoardStoreState({
            tasks: [step('find-site', 'Find campsite', 1, ['@home']), step('reserve-site', 'Reserve campsite', 2, ['@work'])],
            projects: [{ id: 'trip', title: 'Camping Trip', status: 'active', color: '#123456', order: 0, tagIds: [],
                isSequential: true, createdAt: at, updatedAt: at }],
        });
        useUiStore.setState({ boardFilters: { criteria: { contexts: ['@work'] } } });

        const { queryByText } = renderWithProviders();

        await waitFor(() => expect(queryByText('Reserve campsite')).not.toBeInTheDocument());
        expect(queryByText('Find campsite')).not.toBeInTheDocument();
    });

    it('filters board tasks by the selected due-date preset', () => {
        setBoardStoreState({
            tasks: [
                {
                    id: 'overdue-task',
                    title: 'Overdue task',
                    status: 'next',
                    dueDate: '2020-01-01',
                    contexts: [],
                    tags: [],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
                {
                    id: 'future-task',
                    title: 'Future task',
                    status: 'next',
                    dueDate: '2999-01-01',
                    contexts: [],
                    tags: [],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
            ],
            projects: [],
            areas: [],
            settings: {},
        });
        useUiStore.setState({ boardFilters: { criteria: { dueDateRange: { preset: 'overdue' } } } });

        const { getByText, queryByText } = renderWithProviders();

        expect(getByText('Overdue task')).toBeInTheDocument();
        expect(queryByText('Future task')).not.toBeInTheDocument();
    });

    it('keeps the filters panel open when Escape comes from outside it', () => {
        const { getByRole } = renderWithProviders();

        fireEvent.click(getByRole('button', { name: /^filters$/i }));
        fireEvent.keyDown(document.body, { key: 'Escape' });

        expect(getByRole('button', { name: /^filters$/i })).toHaveAttribute('aria-expanded', 'true');
    });

    it('cycles a board token chip included → excluded → neutral', () => {
        setBoardStoreState({
            tasks: [
                {
                    id: 'work-task',
                    title: 'Work task',
                    status: 'next',
                    contexts: ['@work'],
                    tags: [],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
                {
                    id: 'home-task',
                    title: 'Home task',
                    status: 'next',
                    contexts: ['@home'],
                    tags: ['#chore'],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
            ],
            projects: [],
            areas: [],
            settings: {},
        });

        const { getByRole, getByText, queryByText } = renderWithProviders();
        fireEvent.click(getByRole('button', { name: /^filters$/i }));
        fireEvent.click(getByRole('button', { name: /^Contexts & tags$/i }));

        fireEvent.click(getByRole('button', { name: '@work' }));
        expect(useUiStore.getState().boardFilters.criteria.contexts).toEqual(['@work']);


        fireEvent.click(getByRole('button', { name: '@work' }));
        const excludedCriteria = useUiStore.getState().boardFilters.criteria;
        expect(excludedCriteria.excludedContexts).toEqual(['@work']);
        expect(excludedCriteria.contexts).toBeUndefined();
        const excludedChip = getByRole('button', { name: '@work (Excluded)' });
        expect(excludedChip).toHaveAttribute('aria-pressed', 'mixed');
        expect(excludedChip).toHaveClass('line-through');
        expect(getByText('Home task')).toBeInTheDocument();
        expect(queryByText('Work task')).not.toBeInTheDocument();


        fireEvent.click(excludedChip);
        expect(useUiStore.getState().boardFilters.criteria.excludedContexts).toBeUndefined();
        expect(getByText('Work task')).toBeInTheDocument();
        expect(getByText('Home task')).toBeInTheDocument();
    });

    it('excludes a tag chip through the excludedTags criteria', () => {
        setBoardStoreState({
            tasks: [
                {
                    id: 'chore-task',
                    title: 'Chore task',
                    status: 'next',
                    contexts: [],
                    tags: ['#chore'],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
                {
                    id: 'plain-task',
                    title: 'Plain task',
                    status: 'next',
                    contexts: [],
                    tags: [],
                    createdAt: '2026-05-18T12:00:00.000Z',
                    updatedAt: '2026-05-18T12:00:00.000Z',
                },
            ],
            projects: [],
            areas: [],
            settings: {},
        });

        const { getByRole, getByText, queryByText } = renderWithProviders();
        fireEvent.click(getByRole('button', { name: /^filters$/i }));
        fireEvent.click(getByRole('button', { name: /^Contexts & tags$/i }));

        fireEvent.click(getByRole('button', { name: '#chore' }));
        fireEvent.click(getByRole('button', { name: '#chore' }));

        expect(useUiStore.getState().boardFilters.criteria.excludedTags).toEqual(['#chore']);
        expect(getByText('Plain task')).toBeInTheDocument();
        expect(queryByText('Chore task')).not.toBeInTheDocument();
    });

    it('uses the selected task sort instead of manual board order when non-default sort is selected', () => {
        const baseTask = {
            status: 'next' as const,
            tags: [],
            contexts: [],
            createdAt: '2026-05-18T12:00:00.000Z',
            updatedAt: '2026-05-18T12:00:00.000Z',
        };
        setBoardStoreState({
            tasks: [
                { ...baseTask, id: 'task-q', title: 'Task Q', boardOrder: 1, createdAt: '2026-05-18T12:00:00.000Z' },
                { ...baseTask, id: 'task-w', title: 'Task W', boardOrder: 2, createdAt: '2026-05-19T12:00:00.000Z' },
                { ...baseTask, id: 'task-e', title: 'Task E', boardOrder: 0, createdAt: '2026-05-20T12:00:00.000Z' },
                { ...baseTask, id: 'task-r', title: 'Task R', createdAt: '2026-05-21T12:00:00.000Z' },
            ],
            projects: [],
            areas: [],
            settings: { taskSortBy: 'created-desc' },
        });

        const { getByRole, getByText } = renderWithProviders();

        const column = getByRole('list', { name: /next actions tasks list/i });
        const titles = getRenderedTaskTitles(column, ['Task Q', 'Task W', 'Task E', 'Task R']);
        expect(titles).toEqual(['Task R', 'Task E', 'Task W', 'Task Q']);
        expect(getByText('Ordering follows the selected sort. Switch to default sort to reorder cards.')).toBeInTheDocument();
    });
    describe('foldable columns (#1649)', () => {
        const makeTask = (id: string, title: string, status: Task['status']): Task => ({
            id,
            title,
            status,
            tags: [],
            contexts: [],
            createdAt: '2026-05-18T12:00:00.000Z',
            updatedAt: '2026-05-18T12:00:00.000Z',
        });

        beforeEach(() => {
            setBoardStoreState({
                tasks: [
                    makeTask('next-1', 'Write report', 'next'),
                    makeTask('done-1', 'Alpha finished', 'done'),
                    makeTask('done-2', 'Beta finished', 'done'),
                ],
            });
        });

        it('folds and opens a column and keeps focus on its control', () => {
            const { getByRole, queryByText } = renderWithProviders();

            const hideButton = getByRole('button', { name: 'Hide Next Actions column' });
            hideButton.focus();
            fireEvent.click(hideButton);
            const strip = getByRole('button', { name: 'Show Next Actions column (1 task)' });
            expect(strip).toHaveAttribute('aria-expanded', 'false');
            expect(strip).toHaveFocus();
            expect(queryByText('Write report')).not.toBeInTheDocument();

            fireEvent.click(strip);
            const hide = getByRole('button', { name: 'Hide Next Actions column' });
            expect(hide).toHaveAttribute('aria-expanded', 'true');
            expect(hide).toHaveFocus();
            expect(queryByText('Write report')).toBeInTheDocument();
        });

        it('remembers each column fold choice on this device', () => {
            const first = renderWithProviders();
            fireEvent.click(first.getByRole('button', { name: 'Show Completed column (2 tasks)' }));
            fireEvent.click(first.getByRole('button', { name: 'Hide Next Actions column' }));
            first.unmount();

            const second = renderWithProviders();
            expect(second.getByRole('button', { name: 'Hide Completed column' })).toHaveAttribute('aria-expanded', 'true');
            expect(second.getByText('Alpha finished')).toBeInTheDocument();
            expect(second.getByRole('button', { name: 'Show Next Actions column (1 task)' })).toBeInTheDocument();
        });

        it('completes a task dropped on the folded Completed strip', () => {
            const moveTask = vi.fn(async () => ({ success: true }));
            useTaskStore.setState({ moveTask } as unknown as Partial<ReturnType<typeof useTaskStore.getState>>);
            const { getByRole } = renderWithProviders();

            const strip = getByRole('button', { name: 'Show Completed column (2 tasks)' });
            expect(dndState.droppableNodes.get('done')).toContainElement(strip);
            expect(dndState.droppableNodes.get('done')?.querySelector('[role="list"]')).toBeNull();

            const task = useTaskStore.getState().tasks.find((candidate) => candidate.id === 'next-1');
            dndState.onDragEnd?.({
                active: { id: 'next-1', data: { current: { task } } },
                over: { id: 'done', data: { current: {} } },
            });

            expect(moveTask).toHaveBeenCalledWith('next-1', 'done');
        });

    });
});
