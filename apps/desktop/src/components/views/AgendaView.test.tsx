import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useTaskStore, type Project, type SavedFilter, type Task } from '@mindwtr/core';
import { LanguageProvider } from '../../contexts/language-context';
import { KeybindingProvider } from '../../contexts/keybinding-context';
import { AgendaView } from './AgendaView';
import { useUiStore } from '../../store/ui-store';
import { MINDWTR_NAVIGATE_EVENT } from '../../lib/navigation-events';
import { selectToolbarOption } from '../../test/toolbar-select';
import { holdSyncSave } from '../../test/hold-sync-save';
import { expectMenuArrowKeys } from '../../test/menu-keyboard';


let capturedFocusDndProps: { onDragEnd?: (event: unknown) => void } = {};
vi.mock('@dnd-kit/core', () => ({
    DndContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd?: (event: unknown) => void }) => {
        capturedFocusDndProps = { onDragEnd };
        return <div>{children}</div>;
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    PointerSensor: class {},
    KeyboardSensor: class {},
    closestCenter: () => null,
    useSensor: () => ({}),
    useSensors: () => [],
}));
vi.mock('@dnd-kit/sortable', () => ({
    SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    verticalListSortingStrategy: {},
    sortableKeyboardCoordinates: () => ({}),
    arrayMove: <T,>(items: T[], from: number, to: number) => {
        const next = items.slice();
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        return next;
    },
    useSortable: () => ({
        attributes: {},
        listeners: {},
        setNodeRef: () => {},
        transform: null,
        transition: undefined,
        isDragging: false,
    }),
}));

const nowIso = '2026-02-28T12:00:00.000Z';
const focusViewStateStorageKey = 'mindwtr:view:focus:v1';

const focusedTask: Task = {
    id: 'focused-task',
    title: 'Focused task',
    status: 'next',
    isFocusedToday: true,
    checklist: [
        { id: 'item-1', title: 'Checklist item', isCompleted: false },
    ],
    tags: [],
    contexts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
};

const renderAgenda = () => render(
    <LanguageProvider>
        <AgendaView />
    </LanguageProvider>
);

const renderAgendaWithKeyboard = () => render(
    <LanguageProvider>
        <KeybindingProvider currentView="agenda" onNavigate={() => undefined}>
            <AgendaView />
        </KeybindingProvider>
    </LanguageProvider>
);

const makeAgendaTask = (id: string, title: string, overrides: Partial<Task> = {}): Task => ({
    id,
    title,
    status: 'next',
    tags: [],
    contexts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
});

const setAgendaTasks = (tasks: Task[]) => useTaskStore.setState({
    tasks,
    _allTasks: tasks,
    projects: [],
    _allProjects: [],
    areas: [],
    _allAreas: [],
    settings: {},
    highlightTaskId: null,
});

describe('AgendaView', () => {
    beforeEach(() => {
        window.localStorage.removeItem(focusViewStateStorageKey);
        useTaskStore.setState({
            tasks: [focusedTask],
            _allTasks: [focusedTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            error: null,
            highlightTaskId: null,
        });
        useUiStore.setState({
            listOptions: {
                showDetails: false,
                focusGroupBy: 'none', inboxGroupBy: 'none', nextGroupBy: 'none',
                waitingGroupBy: 'none', somedayGroupBy: 'none',
                referenceGroupBy: 'area', doneGroupBy: 'none', archivedGroupBy: 'none',
            },
            expandedTaskIds: {},
            projectView: { selectedProjectId: null },
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps the focus cap disabled when search hides every starred task', () => {
        const hiddenFocused = Array.from({ length: 5 }, (_, index): Task => ({
            ...focusedTask,
            id: `hidden-focused-${index}`,
            title: `Hidden focus ${index}`,
            checklist: undefined,
        }));
        const visibleCandidate: Task = {
            ...focusedTask,
            id: 'visible-candidate',
            title: 'Visible candidate',
            checklist: undefined,
            isFocusedToday: false,
        };
        const tasks = [...hiddenFocused, visibleCandidate];
        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            settings: { gtd: { focusTaskLimit: 5 } },
        });

        const { getByPlaceholderText, getByRole } = renderAgenda();
        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.change(getByPlaceholderText('Search task titles'), { target: { value: 'Visible candidate' } });

        expect(getByRole('button', { name: 'Max 5 focus item(s)' })).toBeDisabled();
    });

    it('keeps focus task details open when checklist items are toggled', async () => {
        const { getByRole, getByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /toggle task details/i }));
        const checklistItem = getByText('Checklist item');
        expect(checklistItem).toBeInTheDocument();

        fireEvent.click(checklistItem);

        expect(getByText('Checklist item')).toBeInTheDocument();
    });

    it('keeps Today and Review Due open on Focus only while they hold overdue or due-today work (#1302)', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        setAgendaTasks([
            makeAgendaTask('starred', 'Starred task', { isFocusedToday: true }),
            makeAgendaTask('overdue-task', 'Overdue task', { dueDate: '2026-02-20' }),
            makeAgendaTask('review-due-today', 'Review due today', { status: 'waiting', reviewAt: '2026-02-27T09:00:00.000Z', dueDate: '2026-02-28' }),
            makeAgendaTask('next-task', 'Next task'),
        ]);
        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Focus only' }));

        expect(getByRole('button', { name: /Today\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'true');
        expect(getByRole('button', { name: /Review Due\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'true');
        expect(getByRole('button', { name: /Next Actions\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByText('Overdue task')).toBeInTheDocument();
        expect(getByText('Review due today')).toBeInTheDocument();
        expect(queryByText('Next task')).not.toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'Expand sections' }));
        expect(getByText('Next task')).toBeInTheDocument();
    });

    it('shows overdue work that came due after Focus only was saved, and lets the Today header still fold it (#1302)', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        window.localStorage.setItem(focusViewStateStorageKey, JSON.stringify({
            expandedSections: { focus: true, schedule: false, reviewDue: false, nextActions: false, upcoming: false, reviewProjects: false },
            focusOnly: true,
        }));
        setAgendaTasks([
            makeAgendaTask('starred', 'Starred task', { isFocusedToday: true }),
            makeAgendaTask('overdue-task', 'Overdue task', { dueDate: '2026-02-20' }),
            makeAgendaTask('next-task', 'Next task'),
        ]);
        const { getByRole, getByText, queryByText } = renderAgenda();

        expect(getByRole('button', { name: /Today\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'true');
        expect(getByText('Overdue task')).toBeInTheDocument();
        expect(queryByText('Next task')).not.toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: /Today\s*\(1\)/ }));
        expect(getByRole('button', { name: /Today\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /Next Actions\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(JSON.parse(window.localStorage.getItem(focusViewStateStorageKey) ?? '{}').focusOnly).toBe(false);
    });

    it('collapses populated non-focus sections while keeping Focus and every heading available', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        const focusTasks = Array.from({ length: 4 }, (_, index) => makeAgendaTask(
            `focused-${index}`,
            `Focused task ${index + 1}`,
            { isFocusedToday: true },
        ));
        const tasks = [
            ...focusTasks,
            makeAgendaTask('today-task', 'Today task', { startTime: '2026-02-28' }),
            makeAgendaTask('review-task', 'Review task', {
                status: 'waiting',
                reviewAt: '2026-02-27T09:00:00.000Z',
            }),
            makeAgendaTask('next-task', 'Next task'),
            makeAgendaTask('upcoming-task', 'Upcoming task', { startTime: '2026-03-03' }),
        ];
        const reviewProject: Project = {
            id: 'review-project',
            title: 'Review project',
            status: 'active',
            color: '#3b82f6',
            order: 0,
            tagIds: [],
            reviewAt: '2026-02-27T09:00:00.000Z',
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects: [reviewProject],
            _allProjects: [reviewProject],
            areas: [],
            _allAreas: [],
            settings: {},
            error: null,
            highlightTaskId: null,
        });
        const { getByRole, getByTestId, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Focus only' }));

        expect(getByTestId('todays-focus-section')).toBeInTheDocument();
        focusTasks.forEach((task) => expect(getByText(task.title)).toBeInTheDocument());
        expect(getByRole('button', { name: /Today\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /Review Due\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /Next Actions\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /Upcoming\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /Projects to review\s*\(1\)/ })).toHaveAttribute('aria-expanded', 'false');
        expect(queryByText('Today task')).not.toBeInTheDocument();
        expect(queryByText('Review task')).not.toBeInTheDocument();
        expect(queryByText('Next task')).not.toBeInTheDocument();
        expect(queryByText('Upcoming task')).not.toBeInTheDocument();
        expect(queryByText('Review project')).not.toBeInTheDocument();
        expect(getByRole('button', { name: 'Expand sections' })).toBeInTheDocument();
        expect(JSON.parse(window.localStorage.getItem(focusViewStateStorageKey) ?? '{}').expandedSections)
            .toEqual({ focus: true, schedule: false, reviewDue: false, nextActions: false, upcoming: false, reviewProjects: false });

        fireEvent.click(getByRole('button', { name: /Next Actions\s*\(1\)/ }));
        expect(getByText('Next task')).toBeInTheDocument();
        expect(getByRole('button', { name: 'Focus only' })).toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'Focus only' }));
        expect(queryByText('Next task')).not.toBeInTheDocument();
    });

    it('persists folded sections and keeps no-focus content recoverable after remount', () => {
        const nextTask = makeAgendaTask('next-task', 'Next task');
        setAgendaTasks([nextTask]);

        const first = renderAgenda();
        fireEvent.click(first.getByRole('button', { name: 'Focus only' }));

        expect(first.getByRole('button', { name: /Next Actions\s*\(1\)/ })).toBeInTheDocument();
        expect(first.queryByText('Next task')).not.toBeInTheDocument();
        expect(first.queryByText('All clear')).not.toBeInTheDocument();
        first.unmount();

        const second = renderAgenda();
        expect(second.getByRole('button', { name: 'Expand sections' })).toBeInTheDocument();
        expect(second.queryByText('Next task')).not.toBeInTheDocument();

        fireEvent.click(second.getByRole('button', { name: 'Expand sections' }));
        expect(second.getByText('Next task')).toBeInTheDocument();
    });

    it('collapses expanded task details when page details are turned off', () => {
        const nextTask: Task = {
            id: 'next-action-task',
            title: 'Next action task',
            status: 'next',
            description: 'Expanded task note',
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [nextTask],
            _allTasks: [nextTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });
        useUiStore.setState((state) => ({
            ...state,
            listOptions: {
                ...state.listOptions,
                showDetails: true,
            },
            expandedTaskIds: { 'next-action-task': true },
        }));

        const { getByRole, queryByText } = renderAgenda();

        expect(queryByText('Expanded task note')).toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: /^hide details$/i }));

        expect(queryByText('Expanded task note')).not.toBeInTheDocument();
        expect(useUiStore.getState().listOptions.showDetails).toBe(false);
        expect(useUiStore.getState().expandedTaskIds).toEqual({});
    });

    it('does not show the saved-filter chip row when no Focus filters exist', () => {
        const { queryByRole } = renderAgenda();

        expect(queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
        expect(queryByRole('button', { name: 'New saved filter' })).not.toBeInTheDocument();
    });

    it('keeps Focus filters collapsed until opened from the header', () => {
        const { getByRole, getByPlaceholderText, queryByPlaceholderText } = renderAgenda();

        expect(queryByPlaceholderText('Search task titles')).not.toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));

        expect(getByPlaceholderText('Search task titles')).toBeInTheDocument();
    });

    it('does not let earlier non-Focus tasks hide the next task in a sequential project', () => {
        const project = {
            id: 'project-1',
            title: 'Sequential project',
            status: 'active' as const,
            isSequential: true,
            color: '#123456',
            order: 0,
            tagIds: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const inboxBefore: Task = {
            id: 'inbox-before',
            title: 'Inbox before',
            status: 'inbox',
            projectId: project.id,
            order: 0,
            orderNum: 0,
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const availableNext: Task = {
            id: 'available-next',
            title: 'Available next',
            status: 'next',
            projectId: project.id,
            order: 1,
            orderNum: 1,
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [inboxBefore, availableNext],
            _allTasks: [inboxBefore, availableNext],
            projects: [project],
            _allProjects: [project],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        expect(getByRole('heading', { name: /next actions/i })).toBeInTheDocument();
        expect(getByText('Available next')).toBeInTheDocument();
        expect(queryByText('Inbox before')).not.toBeInTheDocument();
    });

    it('walks Today rows in displayed order before and after a later start arrives', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 1, 28, 12, 0, 0, 0));
        setAgendaTasks([
            makeAgendaTask('later-today', 'Later today task', {
                dueDate: new Date(2026, 1, 28, 18).toISOString(),
                startTime: new Date(2026, 1, 28, 17).toISOString(),
            }),
            makeAgendaTask('ready-today', 'Ready today task', {
                dueDate: new Date(2026, 1, 28, 20).toISOString(),
            }),
        ]);
        const { queryByRole } = renderAgendaWithKeyboard();
        const focusedTaskId = () => document.activeElement
            ?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId;

        fireEvent.keyDown(window, { key: 'j' });
        expect(focusedTaskId()).toBe('later-today');
        fireEvent.keyDown(window, { key: 'k' });
        expect(focusedTaskId()).toBe('ready-today');

        act(() => { vi.advanceTimersByTime(5 * 60 * 60 * 1000 + 50); });
        expect(queryByRole('heading', { name: /^later today$/i })).not.toBeInTheDocument();
        fireEvent.keyDown(window, { key: 'j' });
        expect(focusedTaskId()).toBe('ready-today');
        fireEvent.keyDown(window, { key: 'k' });
        expect(focusedTaskId()).toBe('later-today');
    });

    it('refreshes date-sensitive sections when the desktop becomes visible on a new day', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 2, 2, 10, 0, 0));
        const futureStartTask: Task = {
            id: 'starts-tomorrow',
            title: 'Starts tomorrow',
            status: 'next',
            startTime: '2026-03-03',
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        useTaskStore.setState({
            tasks: [futureStartTask],
            _allTasks: [futureStartTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByText } = renderAgenda();

        expect(document.getElementById('agenda-section-upcoming')).toContainElement(getByText('Starts tomorrow'));

        vi.setSystemTime(new Date(2026, 2, 3, 10, 0, 0));
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });

        expect(getByText('Starts tomorrow')).toBeInTheDocument();
        expect(document.getElementById('agenda-section-upcoming')).toBeNull();
    });

    it('keeps Today’s Focus first and renders Review Due between Schedule and Next Actions', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        const tasks = [
            focusedTask,
            makeAgendaTask('schedule-task', 'Schedule task', { dueDate: '2026-02-28' }),
            makeAgendaTask('review-task', 'Review task', {
                status: 'waiting',
                reviewAt: '2026-02-27T09:00:00.000Z',
            }),
            makeAgendaTask('next-task', 'Next task'),
        ];
        setAgendaTasks(tasks);

        renderAgenda();

        const focusSection = document.getElementById('agenda-section-focus');
        const scheduleSection = document.getElementById('agenda-section-schedule');
        const reviewSection = document.getElementById('agenda-section-reviewDue');
        const nextSection = document.getElementById('agenda-section-nextActions');
        expect(focusSection).not.toBeNull();
        expect(scheduleSection).not.toBeNull();
        expect(reviewSection).not.toBeNull();
        expect(nextSection).not.toBeNull();
        expect(focusSection!.compareDocumentPosition(scheduleSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(scheduleSection!.compareDocumentPosition(reviewSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(reviewSection!.compareDocumentPosition(nextSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('walks visible Focus tasks in rendered section order', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        const tasks = [
            makeAgendaTask('schedule-task', 'Schedule task', { dueDate: '2026-02-28' }),
            makeAgendaTask('review-task', 'Review task', {
                status: 'waiting',
                reviewAt: '2026-02-27T09:00:00.000Z',
            }),
            makeAgendaTask('next-task', 'Next task'),
            makeAgendaTask('upcoming-task', 'Upcoming task', { startTime: '2026-03-03T09:00:00.000Z' }),
        ];
        setAgendaTasks(tasks);

        renderAgendaWithKeyboard();
        const focusedTaskId = () => document.activeElement
            ?.closest<HTMLElement>('[data-task-id]')
            ?.dataset.taskId;

        fireEvent.keyDown(window, { key: 'j' });
        expect(focusedTaskId()).toBe('review-task');
        fireEvent.keyDown(window, { key: 'j' });
        expect(focusedTaskId()).toBe('next-task');
        fireEvent.keyDown(window, { key: 'j' });
        expect(focusedTaskId()).toBe('upcoming-task');
    });

    it('keeps folded section rows out of the keyboard task scope', () => {
        const nextTask = makeAgendaTask('next-task', 'Next task');
        setAgendaTasks([focusedTask, nextTask]);

        const { getByRole } = renderAgendaWithKeyboard();
        fireEvent.click(getByRole('button', { name: 'Focus only' }));

        fireEvent.keyDown(window, { key: 'j' });
        expect(document.activeElement?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId)
            .toBe('focused-task');
        fireEvent.keyDown(window, { key: 'j' });
        expect(document.activeElement?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId)
            .toBe('focused-task');
    });

    it('shows a review-due Next task only in Review Due and walks it once', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(nowIso));
        const reviewNext = makeAgendaTask('review-next', 'Review next task', {
            reviewAt: '2026-02-27T09:00:00.000Z',
        });
        const plainNext = makeAgendaTask('plain-next', 'Plain next task');
        const tasks = [reviewNext, plainNext];
        setAgendaTasks(tasks);

        const { container } = renderAgendaWithKeyboard();
        const reviewRow = container.querySelector<HTMLElement>('[data-task-id="review-next"]');

        expect(container.querySelectorAll('[data-task-id="review-next"]')).toHaveLength(1);
        expect(document.getElementById('agenda-section-reviewDue')).toContainElement(reviewRow);
        expect(document.getElementById('agenda-section-nextActions')).not.toContainElement(reviewRow);

        fireEvent.keyDown(window, { key: 'j' });
        expect(document.activeElement?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId)
            .toBe('plain-next');
        fireEvent.keyDown(window, { key: 'k' });
        expect(document.activeElement?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId)
            .toBe('review-next');
    });

    it('opens a project due for review from Focus', () => {
        const now = new Date();
        const reviewProject: Project = {
            id: 'review-project',
            title: 'Project to revisit',
            status: 'active',
            color: '#3b82f6',
            order: 0,
            tagIds: [],
            reviewAt: new Date(now.getTime() - 60_000).toISOString(),
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const onNavigate = vi.fn((event: Event) => (event as CustomEvent).detail);
        window.addEventListener(MINDWTR_NAVIGATE_EVENT, onNavigate as EventListener);

        useTaskStore.setState({
            tasks: [],
            _allTasks: [],
            projects: [reviewProject],
            _allProjects: [reviewProject],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        try {
            const { getByRole } = renderAgenda();

            fireEvent.click(getByRole('button', { name: /open project to revisit/i }));

            expect(useUiStore.getState().projectView.selectedProjectId).toBe('review-project');
            expect(onNavigate).toHaveReturnedWith({ view: 'projects' });
        } finally {
            window.removeEventListener(MINDWTR_NAVIGATE_EVENT, onNavigate as EventListener);
        }
    });

    it('filters focus tasks by project', () => {
        const projectTask: Task = {
            id: 'project-task',
            title: 'Project task',
            status: 'next',
            projectId: 'project-alpha',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const otherTask: Task = {
            id: 'other-task',
            title: 'Other task',
            status: 'next',
            projectId: 'project-beta',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const projects = [
            {
                id: 'project-alpha',
                title: 'Alpha project',
                status: 'active' as const,
                color: '#123456',
                order: 0,
                tagIds: [],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
            {
                id: 'project-beta',
                title: 'Beta project',
                status: 'active' as const,
                color: '#654321',
                order: 1,
                tagIds: [],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
        ];

        useTaskStore.setState({
            tasks: [projectTask, otherTask],
            _allTasks: [projectTask, otherTask],
            projects,
            _allProjects: projects,
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Projects' }));
        fireEvent.click(getByRole('button', { name: 'Alpha project' }));

        expect(getByText('Project task')).toBeInTheDocument();
        expect(queryByText('Other task')).not.toBeInTheDocument();
    });

    it('filters focus tasks with the no-project option', () => {
        const projectTask: Task = {
            id: 'project-task',
            title: 'Project task',
            status: 'next',
            projectId: 'project-alpha',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const noProjectTask: Task = {
            id: 'no-project-task',
            title: 'Standalone task',
            status: 'next',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const projects = [{
            id: 'project-alpha',
            title: 'Alpha project',
            status: 'active' as const,
            color: '#123456',
            order: 0,
            tagIds: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        }];

        useTaskStore.setState({
            tasks: [projectTask, noProjectTask],
            _allTasks: [projectTask, noProjectTask],
            projects,
            _allProjects: projects,
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Projects' }));
        fireEvent.click(getByRole('button', { name: 'No Project' }));

        expect(getByText('Standalone task')).toBeInTheDocument();
        expect(queryByText('Project task')).not.toBeInTheDocument();
    });

    it('filters focus tasks by energy level', () => {
        const lowEnergyTask: Task = {
            id: 'low-energy-task',
            title: 'Low energy task',
            status: 'next',
            energyLevel: 'low',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const highEnergyTask: Task = {
            id: 'high-energy-task',
            title: 'High energy task',
            status: 'next',
            energyLevel: 'high',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [lowEnergyTask, highEnergyTask],
            _allTasks: [lowEnergyTask, highEnergyTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Energy Level' }));
        fireEvent.click(getByRole('button', { name: 'High energy' }));

        expect(getByText('High energy task')).toBeInTheDocument();
        expect(queryByText('Low energy task')).not.toBeInTheDocument();
    });

    it('shows an empty state when filters match no visible focus tasks', () => {
        const lowEnergyTask: Task = {
            id: 'low-energy-task',
            title: 'Low energy task',
            status: 'next',
            energyLevel: 'low',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [lowEnergyTask],
            _allTasks: [lowEnergyTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            error: null,
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Energy Level' }));
        fireEvent.click(getByRole('button', { name: 'High energy' }));

        expect(queryByText('Low energy task')).not.toBeInTheDocument();
        expect(getByText('No tasks match these filters.')).toBeInTheDocument();
    });

    it('cycles a token chip to excluded and subtracts matching tasks from the list', () => {
        const deskTask: Task = {
            id: 'desk-task',
            title: 'Desk task',
            status: 'next',
            contexts: ['@desk'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const waitingTask: Task = {
            id: 'waiting-task',
            title: 'Waiting task',
            status: 'next',
            contexts: ['@desk'],
            tags: ['#waiting'],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [deskTask, waitingTask],
            _allTasks: [deskTask, waitingTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            error: null,
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Contexts & tags' }));

        fireEvent.click(getByRole('button', { name: '#waiting' }));
        expect(getByText('Waiting task')).toBeInTheDocument();
        expect(queryByText('Desk task')).not.toBeInTheDocument();


        fireEvent.click(getByRole('button', { name: '#waiting' }));
        expect(queryByText('Waiting task')).not.toBeInTheDocument();
        expect(getByText('Desk task')).toBeInTheDocument();


        fireEvent.click(getByRole('button', { name: '#waiting (Excluded)' }));
        expect(getByText('Waiting task')).toBeInTheDocument();
        expect(getByText('Desk task')).toBeInTheDocument();
    });

    it('shows store errors inside the Agenda surface', () => {
        useTaskStore.setState({
            error: 'Storage request timed out. Try again.',
        });

        const { getByRole, getByText } = renderAgenda();

        expect(getByRole('alert')).toBeInTheDocument();
        expect(getByText('Something went wrong')).toBeInTheDocument();
        expect(getByText('Storage request timed out. Try again.')).toBeInTheDocument();
    });

    it('clears an active saved Focus filter when its chip is clicked again without mutating it', () => {
        const deskTask: Task = {
            id: 'desk-task',
            title: 'Desk task',
            status: 'next',
            contexts: ['@desk'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const phoneTask: Task = {
            id: 'phone-task',
            title: 'Phone task',
            status: 'next',
            contexts: ['@phone'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [deskTask, phoneTask],
            _allTasks: [deskTask, phoneTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {
                savedFilters: [{
                    id: 'filter-desk',
                    name: 'Desk',
                    view: 'focus',
                    criteria: { contexts: ['@desk'] },
                    createdAt: nowIso,
                    updatedAt: nowIso,
                }],
            },
            highlightTaskId: null,
        });

        const savedFiltersBefore = useTaskStore.getState().settings.savedFilters;
        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Desk' }));

        expect(getByText('Desk task')).toBeInTheDocument();
        expect(queryByText('Phone task')).not.toBeInTheDocument();
        expect(getByRole('button', { name: 'Desk' })).toHaveAttribute('aria-pressed', 'true');

        fireEvent.click(getByRole('button', { name: 'Desk' }));

        expect(getByText('Desk task')).toBeInTheDocument();
        expect(getByText('Phone task')).toBeInTheDocument();
        expect(getByRole('button', { name: 'Desk' })).toHaveAttribute('aria-pressed', 'false');
        expect(queryByText('Delete saved filter?')).not.toBeInTheDocument();
        expect(useTaskStore.getState().settings.savedFilters).toEqual(savedFiltersBefore);
    });

    it('switches directly between saved Focus filters', () => {
        const deskTask = makeAgendaTask('desk-task', 'Desk task', { contexts: ['@desk'] });
        const phoneTask = makeAgendaTask('phone-task', 'Phone task', { contexts: ['@phone'] });
        useTaskStore.setState({
            tasks: [deskTask, phoneTask],
            _allTasks: [deskTask, phoneTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {
                savedFilters: [
                    {
                        id: 'filter-desk',
                        name: 'Desk',
                        view: 'focus',
                        criteria: { contexts: ['@desk'] },
                        createdAt: nowIso,
                        updatedAt: nowIso,
                    },
                    {
                        id: 'filter-phone',
                        name: 'Phone',
                        view: 'focus',
                        criteria: { contexts: ['@phone'] },
                        createdAt: nowIso,
                        updatedAt: nowIso,
                    },
                ],
            },
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Desk' }));
        expect(getByText('Desk task')).toBeInTheDocument();
        expect(queryByText('Phone task')).not.toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'Phone' }));
        expect(queryByText('Desk task')).not.toBeInTheDocument();
        expect(getByText('Phone task')).toBeInTheDocument();
        expect(getByRole('button', { name: 'Desk' })).toHaveAttribute('aria-pressed', 'false');
        expect(getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('keeps an ad hoc Focus filter summary visible when the controls collapse', () => {
        const deskTask = makeAgendaTask('desk-task', 'Desk task', { contexts: ['@desk'] });
        useTaskStore.setState({
            tasks: [deskTask],
            _allTasks: [deskTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getByRole, getByText, queryByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters/i }));
        fireEvent.click(getByRole('button', { name: 'Contexts & tags' }));
        fireEvent.click(getByRole('button', { name: '@desk' }));
        fireEvent.click(getByRole('button', { name: /^Filters/i }));

        expect(getByText('@desk')).toBeInTheDocument();
        expect(queryByRole('button', { name: '@desk' })).not.toBeInTheDocument();
    });

    it('restores the prior Focus sort and group when toggling a saved filter clear', () => {
        const highLaterTask: Task = {
            id: 'high-later-task',
            title: 'High later task',
            status: 'next',
            priority: 'urgent',
            startTime: '2026-02-03T09:00:00.000Z',
            contexts: [],
            tags: [],
            createdAt: '2026-02-01T08:00:00.000Z',
            updatedAt: '2026-02-01T08:00:00.000Z',
        };
        const lowEarlierTask: Task = {
            id: 'low-earlier-task',
            title: 'Low earlier task',
            status: 'next',
            priority: 'low',
            startTime: '2026-02-02T09:00:00.000Z',
            contexts: [],
            tags: [],
            createdAt: '2026-02-01T07:00:00.000Z',
            updatedAt: '2026-02-01T07:00:00.000Z',
        };

        useTaskStore.setState({
            tasks: [highLaterTask, lowEarlierTask],
            _allTasks: [highLaterTask, lowEarlierTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {
                savedFilters: [{
                    id: 'filter-start',
                    name: 'Start first',
                    view: 'focus',
                    criteria: {},
                    sortBy: 'start',
                    groupBy: 'project',
                    createdAt: nowIso,
                    updatedAt: nowIso,
                }],
            },
            highlightTaskId: null,
        });
        useUiStore.setState((state) => ({
            listOptions: { ...state.listOptions, focusGroupBy: 'context' },
        }));

        const { container, getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Start first' }));

        let taskIds = Array.from(container.querySelectorAll<HTMLElement>('[data-task-id]'))
            .map((element) => element.dataset.taskId);
        expect(taskIds).toEqual(['low-earlier-task', 'high-later-task']);
        expect(getByRole('combobox', { name: 'Group' })).toHaveTextContent('Project');

        fireEvent.click(getByRole('button', { name: 'Start first' }));

        taskIds = Array.from(container.querySelectorAll<HTMLElement>('[data-task-id]'))
            .map((element) => element.dataset.taskId);
        expect(taskIds).toEqual(['high-later-task', 'low-earlier-task']);
        expect(getByRole('combobox', { name: 'Group' })).toHaveTextContent('Tags');
    });

    it('cancels and confirms saved Focus filter deletion from its menu', async () => {
        const deskTask: Task = {
            id: 'desk-task',
            title: 'Desk task',
            status: 'next',
            contexts: ['@desk'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [deskTask],
            _allTasks: [deskTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {
                savedFilters: [{
                    id: 'filter-desk',
                    name: 'Desk',
                    view: 'focus',
                    criteria: { contexts: ['@desk'] },
                    createdAt: nowIso,
                    updatedAt: nowIso,
                }],
            },
            highlightTaskId: null,
        });

        const { getByRole, queryByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Desk' }));
        expect(queryByRole('button', { name: 'Delete saved filter Desk' })).not.toBeInTheDocument();

        const menuTrigger = getByRole('button', { name: 'More options: Desk' });
        fireEvent.click(menuTrigger);
        const keyboardMenuItem = getByRole('menuitem', { name: 'Delete saved filter Desk' });
        expect(keyboardMenuItem).toHaveFocus();
        expectMenuArrowKeys(getByRole('menu'));
        fireEvent.keyDown(keyboardMenuItem, { key: 'Escape' });
        expect(queryByRole('menuitem', { name: 'Delete saved filter Desk' })).not.toBeInTheDocument();
        expect(menuTrigger).toHaveFocus();

        fireEvent.click(menuTrigger);
        fireEvent.click(getByRole('menuitem', { name: 'Delete saved filter Desk' }));
        fireEvent.click(getByRole('button', { name: /^Cancel$/i }));

        expect(useTaskStore.getState().settings.savedFilters).toEqual([
            expect.objectContaining({ id: 'filter-desk' }),
        ]);
        expect(useTaskStore.getState().settings.savedFilters?.[0]?.deletedAt).toBeUndefined();
        expect(getByRole('button', { name: 'Desk' })).toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'More options: Desk' }));
        fireEvent.click(getByRole('menuitem', { name: 'Delete saved filter Desk' }));
        fireEvent.click(getByRole('button', { name: /^Delete$/i }));

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters).toEqual([
                expect.objectContaining({
                    id: 'filter-desk',
                    deletedAt: expect.any(String),
                }),
            ]);
        });
        expect(queryByRole('button', { name: 'Desk' })).not.toBeInTheDocument();
    });

    it('moves saved Focus filters left and right from their menus', async () => {
        const make = (id: string, name: string): SavedFilter => ({ id, name, view: 'focus', criteria: { contexts: [`@${id}`] }, createdAt: nowIso, updatedAt: nowIso });
        useTaskStore.setState({ settings: { savedFilters: [make('desk', 'Desk'), make('phone', 'Phone'), make('home', 'Home')] } });
        const { getByRole, queryByRole } = renderAgenda();
        const storedIds = () => useTaskStore.getState().settings.savedFilters?.map((filter) => filter.id);

        fireEvent.click(getByRole('button', { name: 'More options: Desk' }));
        expect(queryByRole('menuitem', { name: 'Move left' })).not.toBeInTheDocument();
        expect(getByRole('menuitem', { name: 'Move right' })).toHaveFocus();
        fireEvent.click(getByRole('menuitem', { name: 'Move right' }));
        await waitFor(() => expect(storedIds()).toEqual(['phone', 'desk', 'home']));
        expect(getByRole('button', { name: 'More options: Desk' })).toHaveFocus();

        fireEvent.click(getByRole('button', { name: 'More options: Home' }));
        expect(queryByRole('menuitem', { name: 'Move right' })).not.toBeInTheDocument();
        fireEvent.click(getByRole('menuitem', { name: 'Move left' }));
        await waitFor(() => expect(storedIds()).toEqual(['phone', 'home', 'desk']));

        const chips = Array.from(getByRole('button', { name: 'All' }).parentElement?.querySelectorAll('button[aria-pressed]') ?? []).map((node) => node.textContent);
        expect(chips).toEqual(['All', 'Phone', 'Home', 'Desk']);
    });

    it('deletes a saved Focus filter on the stored list, keeping a filter another device deleted meanwhile', async () => {
        const desk: SavedFilter = { id: 'filter-desk', name: 'Desk', view: 'focus', criteria: { contexts: ['@desk'] }, createdAt: nowIso, updatedAt: nowIso };
        const phone: SavedFilter = { id: 'filter-phone', name: 'Phone', view: 'focus', criteria: { contexts: ['@phone'] }, createdAt: nowIso, updatedAt: nowIso };
        useTaskStore.setState({ settings: { savedFilters: [desk, phone] } });
        const { getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'More options: Desk' }));
        fireEvent.click(getByRole('menuitem', { name: 'Delete saved filter Desk' }));

        const deletedAt = '2026-02-28T13:00:00.000Z';
        const finish = holdSyncSave(() => useTaskStore.setState({
            settings: { savedFilters: [desk, { ...phone, updatedAt: deletedAt, deletedAt }] },
        }));
        fireEvent.click(getByRole('button', { name: /^Delete$/i }));
        await finish();

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters).toEqual([
                expect.objectContaining({ id: 'filter-desk', deletedAt: expect.any(String) }),
                expect.objectContaining({ id: 'filter-phone', deletedAt }),
            ]);
        });
    });

    it('removes advanced synced criteria from the active saved Focus filter', async () => {
        const deskTask: Task = {
            id: 'desk-task',
            title: 'Desk task',
            status: 'next',
            contexts: ['@desk'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [deskTask],
            _allTasks: [deskTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {
                savedFilters: [{
                    id: 'filter-desk',
                    name: 'Desk',
                    view: 'focus',
                    criteria: {
                        contexts: ['@desk'],
                        dueDateRange: { preset: 'this_week' },
                        hasDescription: true,
                    },
                    createdAt: nowIso,
                    updatedAt: nowIso,
                }],
            },
            highlightTaskId: null,
        });

        const { getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Desk' }));
        fireEvent.click(getByRole('button', { name: /^Filters/i }));
        fireEvent.click(getByRole('button', { name: 'Remove filter: Due Date: This week' }));

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters?.[0]).toMatchObject({
                id: 'filter-desk',
                criteria: {
                    contexts: ['@desk'],
                    hasDescription: true,
                },
                updatedAt: expect.any(String),
            });
        });
    });

    it('removes one advanced criterion from the stored filter and keeps what this build does not know', async () => {
        const deskTask: Task = {
            id: 'desk-task',
            title: 'Desk task',
            status: 'next',
            contexts: ['@desk'],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        const stored = {
            id: 'filter-desk',
            name: 'Desk',
            view: 'focus',
            color: 'red',
            criteria: { contexts: ['@desk'], dueDateRange: { preset: 'this_week' }, futureCriterion: 'keep' },
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [deskTask],
            _allTasks: [deskTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: { savedFilters: [stored as unknown as SavedFilter] },
            highlightTaskId: null,
        });

        const { getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: 'Desk' }));
        fireEvent.click(getByRole('button', { name: /^Filters/i }));
        fireEvent.click(getByRole('button', { name: 'Remove filter: Due Date: This week' }));

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters).toEqual([{
                ...stored,
                criteria: { contexts: ['@desk'], futureCriterion: 'keep' },
                updatedAt: expect.any(String),
            }]);
        });
    });

    it('saves the current Focus filter from existing controls', async () => {
        const lowEnergyTask: Task = {
            id: 'low-energy-task',
            title: 'Low energy task',
            status: 'next',
            energyLevel: 'low',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const highEnergyTask: Task = {
            id: 'high-energy-task',
            title: 'High energy task',
            status: 'next',
            energyLevel: 'high',
            contexts: [],
            tags: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [lowEnergyTask, highEnergyTask],
            _allTasks: [lowEnergyTask, highEnergyTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getAllByRole, getByDisplayValue, getByRole, getByText } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Energy Level' }));
        fireEvent.click(getByRole('button', { name: 'High energy' }));
        fireEvent.click(getByRole('button', { name: /^Save$/i }));
        fireEvent.change(getByDisplayValue('High energy'), { target: { value: 'High energy preset' } });
        const saveButtons = getAllByRole('button', { name: /^Save$/i });
        fireEvent.click(saveButtons[saveButtons.length - 1]);

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters?.[0]).toMatchObject({
                name: 'High energy preset',
                view: 'focus',
                criteria: { energy: ['high'] },
            });
        });
        expect(getByText('High energy preset')).toBeInTheDocument();
    });

    it('persists context any matching when saving a Focus filter', async () => {
        const tasks: Task[] = [
            {
                id: 'desk-task',
                title: 'Desk task',
                status: 'next',
                contexts: ['@desk'],
                tags: [],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
            {
                id: 'phone-task',
                title: 'Phone task',
                status: 'next',
                contexts: ['@phone'],
                tags: [],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
        ];

        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getAllByRole, getByDisplayValue, getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Contexts & tags' }));
        fireEvent.click(getByRole('button', { name: '@desk' }));
        fireEvent.click(getByRole('button', { name: '@phone' }));
        fireEvent.click(getByRole('button', { name: 'Any' }));
        fireEvent.click(getByRole('button', { name: /^Save$/i }));
        fireEvent.change(getByDisplayValue('@desk + @phone'), { target: { value: 'Desk or phone' } });
        const saveButtons = getAllByRole('button', { name: /^Save$/i });
        fireEvent.click(saveButtons[saveButtons.length - 1]);

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters?.[0]).toMatchObject({
                name: 'Desk or phone',
                view: 'focus',
                criteria: {
                    contexts: ['@desk', '@phone'],
                    contextMatchMode: 'any',
                },
            });
        });
    });

    it('persists tag any matching when saving a Focus filter', async () => {
        const tasks: Task[] = [
            {
                id: 'quick-task',
                title: 'Quick task',
                status: 'next',
                contexts: [],
                tags: ['#quick'],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
            {
                id: 'calls-task',
                title: 'Calls task',
                status: 'next',
                contexts: [],
                tags: ['#calls'],
                createdAt: nowIso,
                updatedAt: nowIso,
            },
        ];

        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getAllByRole, getByDisplayValue, getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        fireEvent.click(getByRole('button', { name: 'Contexts & tags' }));
        fireEvent.click(getByRole('button', { name: '#quick' }));
        fireEvent.click(getByRole('button', { name: '#calls' }));
        fireEvent.click(getByRole('button', { name: 'Any' }));
        fireEvent.click(getByRole('button', { name: /^Save$/i }));
        fireEvent.change(getByDisplayValue('#quick + #calls'), { target: { value: 'Quick or calls' } });
        const saveButtons = getAllByRole('button', { name: /^Save$/i });
        fireEvent.click(saveButtons[saveButtons.length - 1]);

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters?.[0]).toMatchObject({
                name: 'Quick or calls',
                view: 'focus',
                criteria: {
                    tags: ['#quick', '#calls'],
                    tagMatchMode: 'any',
                },
            });
        });
    });

    it('saves Focus sort and group preferences without requiring criteria', async () => {
        useTaskStore.setState({
            tasks: [],
            _allTasks: [],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const { getAllByRole, getByDisplayValue, getByRole } = renderAgenda();

        fireEvent.click(getByRole('button', { name: /^Filters$/i }));
        selectToolbarOption('Sort', 'Start date', { getByRole });
        selectToolbarOption('Group', 'Project', { getByRole });
        fireEvent.click(getByRole('button', { name: /^Save$/i }));
        fireEvent.change(getByDisplayValue('Focus filter'), { target: { value: 'Start by project' } });
        const saveButtons = getAllByRole('button', { name: /^Save$/i });
        fireEvent.click(saveButtons[saveButtons.length - 1]);

        await waitFor(() => {
            expect(useTaskStore.getState().settings.savedFilters?.[0]).toMatchObject({
                name: 'Start by project',
                view: 'focus',
                criteria: {},
                sortBy: 'start',
                groupBy: 'project',
            });
        });
    });

    it('persists collapsed Focus sections after leaving and returning to the view', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 1, 28, 12, 0, 0, 0));
        const now = new Date();
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0).toISOString();
        const todayTask: Task = {
            id: 'today-task',
            title: 'Today task',
            status: 'next',
            startTime: startToday,
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const nextTask: Task = {
            id: 'next-task',
            title: 'Next task',
            status: 'next',
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [todayTask, nextTask],
            _allTasks: [todayTask, nextTask],
            projects: [],
            _allProjects: [],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const firstRender = renderAgenda();
        const todayButton = firstRender.getByRole('button', { name: /^Today\s*\(1\)$/i });
        const nextActionsButton = firstRender.getByRole('button', { name: /^Next Actions\s*\(1\)$/i });

        fireEvent.click(todayButton);
        fireEvent.click(nextActionsButton);
        expect(todayButton).toHaveAttribute('aria-expanded', 'false');
        expect(nextActionsButton).toHaveAttribute('aria-expanded', 'false');

        firstRender.unmount();

        const secondRender = renderAgenda();
        expect(secondRender.getByRole('button', { name: /^Today\s*\(1\)$/i })).toHaveAttribute('aria-expanded', 'false');
        expect(secondRender.getByRole('button', { name: /^Next Actions\s*\(1\)$/i })).toHaveAttribute('aria-expanded', 'false');
    });

    it('persists collapsed grouped next-action state by grouping mode', () => {
        const workProject: Project = {
            id: 'work-project',
            title: '#work',
            status: 'active',
            color: '#2563eb',
            order: 0,
            tagIds: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const workTask: Task = {
            id: 'work-task',
            title: 'Work task',
            status: 'next',
            projectId: workProject.id,
            contexts: [],
            tags: ['#work'],
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        const homeTask: Task = {
            id: 'home-task',
            title: 'Home task',
            status: 'next',
            contexts: [],
            tags: ['#home'],
            createdAt: nowIso,
            updatedAt: nowIso,
        };

        useTaskStore.setState({
            tasks: [workTask, homeTask],
            _allTasks: [workTask, homeTask],
            projects: [workProject],
            _allProjects: [workProject],
            areas: [],
            _allAreas: [],
            settings: {},
            highlightTaskId: null,
        });

        const firstRender = renderAgenda();
        selectToolbarOption('Group', 'Tags', firstRender);

        const workContextGroup = firstRender.getByRole('button', { name: /#work\s*1/i });
        fireEvent.click(workContextGroup);

        expect(firstRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'false');
        expect(firstRender.queryByText('Work task')).not.toBeInTheDocument();
        expect(firstRender.getByText('Home task')).toBeInTheDocument();

        const persisted = JSON.parse(window.localStorage.getItem(focusViewStateStorageKey) ?? '{}') as {
            collapsedGroups?: Record<string, string[]>;
        };
        // Contexts are tags in this fork: the group folds under the tag mode.
        expect(persisted.collapsedGroups?.tag).toEqual(['tag:#work']);
        expect(persisted.collapsedGroups?.project ?? []).toEqual([]);

        selectToolbarOption('Group', 'Project', firstRender);

        expect(firstRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'true');
        expect(firstRender.getByText('Work task')).toBeInTheDocument();

        selectToolbarOption('Group', 'Tags', firstRender);
        firstRender.unmount();

        const secondRender = renderAgenda();
        expect(secondRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'false');
        expect(secondRender.queryByText('Work task')).not.toBeInTheDocument();
        expect(secondRender.getByText('Home task')).toBeInTheDocument();
    });

    describe('Today\'s Focus drag reorder', () => {
        const focusTask = (id: string, title: string, focusOrder?: number): Task => ({
            id,
            title,
            status: 'next',
            isFocusedToday: true,
            focusOrder,
            tags: [],
            contexts: [],
            createdAt: nowIso,
            updatedAt: nowIso,
        });

        beforeEach(() => {
            capturedFocusDndProps = {};
        });

        it('preserves hidden slots across statuses before any manual Focus order exists', async () => {
            const tasks = [
                { ...focusTask('hidden', 'Home waiting'), status: 'waiting' as const, areaId: 'home' },
                { ...focusTask('task-a', 'Focus A'), areaId: 'work' },
                { ...focusTask('task-b', 'Focus B'), areaId: 'work' },
            ];
            const areas = ['work', 'home'].map((id, order) => ({
                id, name: id, order, createdAt: nowIso, updatedAt: nowIso,
            }));
            setAgendaTasks(tasks);
            useTaskStore.setState({ areas, _allAreas: areas, settings: { deviceId: 'test-device' } });
            const { getByTestId } = renderAgenda();
            const rowIds = () => Array.from(getByTestId('todays-focus-section').querySelectorAll('[data-task-id]'))
                .map((row) => row.getAttribute('data-task-id'));
            expect(rowIds()).toEqual(['hidden', 'task-a', 'task-b']);

            act(() => {
                useTaskStore.setState({ settings: { deviceId: 'test-device', filters: { areaIds: ['work'] } } });
            });
            expect(rowIds()).toEqual(['task-a', 'task-b']);
            await act(async () => {
                capturedFocusDndProps.onDragEnd?.({ active: { id: 'task-a' }, over: { id: 'task-b' } });
            });
            expect(rowIds()).toEqual(['task-b', 'task-a']);
            act(() => {
                useTaskStore.setState({ settings: { deviceId: 'test-device', filters: {} } });
            });
            expect(rowIds()).toEqual(['hidden', 'task-b', 'task-a']);
            expect(useTaskStore.getState().tasks.map(({ id, status, isFocusedToday }) => ({ id, status, isFocusedToday })))
                .toEqual(tasks.map(({ id, status, isFocusedToday }) => ({ id, status, isFocusedToday })));
        });

        it('commits a drop through reorderFocusedTasks with the new id order', () => {
            const taskA = focusTask('task-a', 'Focus A', 0);
            const taskB = focusTask('task-b', 'Focus B', 1);
            const tasks = [taskA, taskB];
            useTaskStore.setState({
                tasks,
                _allTasks: tasks,
                projects: [],
                _allProjects: [],
                areas: [],
                _allAreas: [],
                settings: {},
                highlightTaskId: null,
            });
            const reorderSpy = vi
                .spyOn(useTaskStore.getState(), 'reorderFocusedTasks')
                .mockResolvedValue({ success: true });

            renderAgenda();

            expect(capturedFocusDndProps.onDragEnd).toBeTypeOf('function');
            act(() => {
                capturedFocusDndProps.onDragEnd?.({ active: { id: 'task-a' }, over: { id: 'task-b' } });
            });

            expect(reorderSpy).toHaveBeenCalledWith(['task-b', 'task-a']);
        });

        it('renders no drag affordance under a non-default sort', () => {
            const tasks = [focusTask('task-a', 'Focus A', 0), focusTask('task-b', 'Focus B', 1)];
            useTaskStore.setState({
                tasks,
                _allTasks: tasks,
                projects: [],
                _allProjects: [],
                areas: [],
                _allAreas: [],
                settings: {},
                highlightTaskId: null,
            });

            const { getByRole, queryByRole, queryAllByRole } = renderAgenda();
            expect(queryAllByRole('button', { name: 'Reorder' }).length).toBeGreaterThan(0);

            fireEvent.click(getByRole('button', { name: /^Filters$/i }));
            selectToolbarOption('Sort', 'Start date', { getByRole });

            expect(queryByRole('button', { name: 'Reorder' })).toBeNull();
        });

        it('renders no drag affordance while a search query narrows the focus list', () => {


            const tasks = [focusTask('task-a', 'Focus A', 0), focusTask('task-b', 'Focus B', 1)];
            useTaskStore.setState({
                tasks,
                _allTasks: tasks,
                projects: [],
                _allProjects: [],
                areas: [],
                _allAreas: [],
                settings: {},
                highlightTaskId: null,
            });

            const { getByRole, getByPlaceholderText, getByText, queryByRole, queryAllByRole } = renderAgenda();
            expect(queryAllByRole('button', { name: 'Reorder' }).length).toBeGreaterThan(0);

            fireEvent.click(getByRole('button', { name: /^Filters$/i }));
            fireEvent.change(getByPlaceholderText('Search task titles'), { target: { value: 'Focus A' } });


            expect(getByText('Focus A')).toBeInTheDocument();
            expect(queryByRole('button', { name: 'Reorder' })).toBeNull();
        });

        it('renders no drag affordance while filter criteria narrow the focus list', () => {
            const highEnergy: Task = { ...focusTask('task-a', 'Focus A', 0), energyLevel: 'high' };
            const lowEnergy: Task = { ...focusTask('task-b', 'Focus B', 1), energyLevel: 'low' };
            const tasks = [highEnergy, lowEnergy];
            useTaskStore.setState({
                tasks,
                _allTasks: tasks,
                projects: [],
                _allProjects: [],
                areas: [],
                _allAreas: [],
                settings: {},
                highlightTaskId: null,
            });

            const { getByRole, getByText, queryByRole, queryAllByRole } = renderAgenda();
            expect(queryAllByRole('button', { name: 'Reorder' }).length).toBeGreaterThan(0);

            fireEvent.click(getByRole('button', { name: /^Filters$/i }));
            fireEvent.click(getByRole('button', { name: 'Energy Level' }));
            fireEvent.click(getByRole('button', { name: 'High energy' }));

            expect(getByText('Focus A')).toBeInTheDocument();
            expect(queryByRole('button', { name: 'Reorder' })).toBeNull();
        });
    });


    it('reports a failed focus-star write', async () => {
        const updateTask = vi.fn().mockResolvedValue({ success: false, error: 'Disk full' });
        useTaskStore.setState({ updateTask } as never);
        useUiStore.setState({ toasts: [] });

        const { getByLabelText } = renderAgenda();

        await act(async () => {
            fireEvent.click(getByLabelText('Remove from focus'));
        });

        await waitFor(() => {
            expect(useUiStore.getState().toasts.map((toast) => toast.message)).toContain('Disk full');
        });
    });
});

describe('AgendaView in Focus mode', () => {
    const otherTask = makeAgendaTask('other-task', 'Other task');
    const initialUiState = useUiStore.getState();

    beforeEach(() => {
        window.localStorage.removeItem(focusViewStateStorageKey);
        setAgendaTasks([focusedTask, otherTask]);
    });

    afterEach(() => {
        useUiStore.setState(initialUiState, true);
    });

    const setFocusMode = (value: boolean) => act(() => useUiStore.getState().setFocusMode(value));

    it('hides the filter panel but keeps a Clear chip while a search narrows Focus (#1302)', () => {
        const view = renderAgenda();
        fireEvent.click(view.getByRole('button', { name: /^Filters$/i }));
        fireEvent.change(view.getByPlaceholderText('Search task titles'), { target: { value: 'Focused' } });
        expect(view.queryByText('Other task')).not.toBeInTheDocument();

        setFocusMode(true);

        expect(view.queryByPlaceholderText('Search task titles')).not.toBeInTheDocument();
        const chip = view.getByTestId('focus-mode-filter-chip');
        fireEvent.click(within(chip).getByRole('button', { name: /^Clear: / }));
        expect(view.getByText('Other task')).toBeInTheDocument();
        expect(view.queryByTestId('focus-mode-filter-chip')).not.toBeInTheDocument();
    });
});
