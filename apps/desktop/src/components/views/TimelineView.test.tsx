import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TimelineView } from './TimelineView';
import { LanguageProvider } from '../../contexts/language-context';
import { configureDateFormatting, useTaskStore, type Area, type Project, type Section, type Task } from '@mindwtr/core';

const iso = (offsetDays: number): string => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + offsetDays);
    return date.toISOString();
};

const makeTask = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'next',
    tags: [],
    contexts: [],
    createdAt: iso(-30),
    updatedAt: iso(-30),
    ...overrides,
} as Task);

const setStore = ({
    tasks = [],
    projects = [],
    areas = [],
    sections = [],
}: { tasks?: Task[]; projects?: Project[]; areas?: Area[]; sections?: Section[] }) => {
    useTaskStore.setState({
        tasks,
        projects,
        areas,
        sections,
        settings: {},
        _allTasks: tasks,
        _allProjects: projects,
        _allAreas: areas,
        _allSections: sections,
    });
};

const renderTimeline = () => render(
    <LanguageProvider>
        <TimelineView />
    </LanguageProvider>
);

const bars = () => Array.from(document.querySelectorAll('[data-testid="timeline-bar"]')) as HTMLElement[];
const projectBarFor = (projectId: string) => document.querySelector(
    `[data-testid="timeline-project-bar"][data-project-id="${projectId}"]`,
) as HTMLElement | null;

const barFor = (taskId: string) => document.querySelector(`[data-testid="timeline-bar"][data-task-id="${taskId}"]`) as HTMLElement | null;

const rowLabels = () => Array.from(
    document.querySelectorAll('[data-testid="timeline-group"], [data-testid="timeline-row-label"]'),
).map((node) => node.textContent);

describe('TimelineView (#1111)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        setStore({});
    });

    afterEach(() => {
        vi.useRealTimers();
        configureDateFormatting({ language: 'en', calendarSystem: 'gregorian' });
    });

    it('leaves out undated, done and deleted tasks', () => {
        setStore({
            tasks: [
                makeTask({ id: 'dated', title: 'Dated', dueDate: iso(1) }),
                makeTask({ id: 'undated', title: 'Undated' }),
                makeTask({ id: 'finished', title: 'Finished', status: 'done', dueDate: iso(1) }),
                makeTask({ id: 'gone', title: 'Gone', dueDate: iso(1), deletedAt: iso(0) }),
            ],
        });
        renderTimeline();
        expect(bars().map((bar) => bar.dataset.taskId)).toEqual(['dated']);
    });

    it('keeps active statuses selected by default and persists a multi-status selection across zoom and remount', () => {
        setStore({ tasks: [
            ...(['inbox', 'next', 'waiting', 'someday', 'done', 'reference'] as const).map((status) =>
                makeTask({ id: status, title: status, status, dueDate: iso(1) })),
            makeTask({ id: 'archived', title: 'archived', status: 'archived', dueDate: iso(1) }),
            makeTask({ id: 'cancelled', title: 'cancelled', status: 'archived', cancelledAt: iso(0), dueDate: iso(1) }),
        ] });
        const view = renderTimeline();
        expect(bars().map((bar) => bar.dataset.taskId)).toEqual(['inbox', 'next', 'waiting', 'someday']);
        fireEvent.click(screen.getByRole('button', { name: 'Status' }));
        const filter = screen.getByRole('dialog', { name: 'Status' });
        for (const name of ['Inbox', 'Next', 'Someday']) {
            fireEvent.click(within(filter).getByRole('checkbox', { name }));
        }
        fireEvent.click(within(filter).getByRole('checkbox', { name: 'Completed' }));
        expect(bars().map((bar) => bar.dataset.taskId)).toEqual(['waiting', 'done', 'archived']);
        fireEvent.keyDown(filter, { key: 'Escape' });
        expect(screen.getByRole('button', { name: 'Status' })).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'Day' }));
        expect(JSON.parse(window.localStorage.getItem('mindwtr:view:timeline:v1') ?? '{}')).toEqual({
            zoom: 'day', statuses: ['waiting', 'done'],
        });
        view.unmount();
        renderTimeline();
        expect(bars().map((bar) => bar.dataset.taskId)).toEqual(['waiting', 'done', 'archived']);
    });

    it.each([
        { saved: { statuses: ['done', 'reference', 'done', null, 1], zoom: 'invalid' }, expected: ['done'] },
        { saved: { statuses: 'done' }, expected: ['next'] },
        { saved: { statuses: ['invalid'] }, expected: ['next'] },
        { saved: { statuses: [] }, expected: [] },
    ])('sanitizes saved status selection $saved', ({ saved, expected }) => {
        window.localStorage.setItem('mindwtr:view:timeline:v1', JSON.stringify(saved));
        setStore({ tasks: [
            makeTask({ id: 'next', title: 'Next', dueDate: iso(1) }),
            makeTask({ id: 'done', title: 'Done', status: 'done', dueDate: iso(1) }),
        ] });
        renderTimeline();
        expect(bars().map((bar) => bar.dataset.taskId)).toEqual(expected);
        expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('allows an empty selection and resets to the default statuses', () => {
        setStore({ tasks: [makeTask({ id: 'next', title: 'Next', dueDate: iso(1) })] });
        renderTimeline();
        fireEvent.click(screen.getByRole('button', { name: 'Status' }));
        const filter = screen.getByRole('dialog', { name: 'Status' });
        for (const input of within(filter).getAllByRole('checkbox')) {
            if ((input as HTMLInputElement).checked) fireEvent.click(input);
        }
        expect(bars()).toHaveLength(0);
        expect(JSON.parse(window.localStorage.getItem('mindwtr:view:timeline:v1') ?? '{}').statuses).toEqual([]);
        fireEvent.click(within(filter).getByRole('button', { name: 'Reset' }));
        expect(barFor('next')).not.toBeNull();
    });

    it('retains archived project names, dates and area color for completed history while honoring the area filter', () => {
        const projects: Project[] = [
            { id: 'closed', title: 'Finished project', status: 'archived', areaId: 'work', startDate: iso(-3), dueDate: iso(2), createdAt: iso(-30), updatedAt: iso(0) } as Project,
            { id: 'deleted', title: 'Deleted project', status: 'archived', deletedAt: iso(0), startDate: iso(-3), dueDate: iso(2), createdAt: iso(-30), updatedAt: iso(0) } as Project,
        ];
        setStore({ projects, areas: [{ id: 'work', name: 'Work', color: '#ff0000' } as Area], tasks: [
            makeTask({ id: 'completed', title: 'Completed work', status: 'archived', projectId: 'closed', startTime: iso(-1), dueDate: iso(1) }),
            makeTask({ id: 'other', title: 'Other area', status: 'done', dueDate: iso(1) }),
            makeTask({ id: 'deleted-task', title: 'Deleted task', status: 'done', deletedAt: iso(0), dueDate: iso(1) }),
        ] });
        useTaskStore.setState((state) => ({ settings: { ...state.settings, filters: { areaIds: ['work'] } } }));
        renderTimeline();
        expect(rowLabels()).not.toContain('Finished project');
        fireEvent.click(screen.getByRole('button', { name: 'Status' }));
        fireEvent.click(screen.getByRole('checkbox', { name: 'Completed' }));
        expect(rowLabels()).toEqual(['Finished project', 'Completed work']);
        expect(projectBarFor('closed')).not.toBeNull();
        expect(projectBarFor('deleted')).toBeNull();
        expect(barFor('completed')?.style.backgroundColor).toBe('rgba(255, 0, 0, 0.25)');
        expect(projectBarFor('closed')?.style.backgroundColor).toBe('rgb(255, 0, 0)');
        expect(useTaskStore.getState()._allProjects.find((project) => project.id === 'closed')?.status).toBe('archived');
    });

    it('opens archived completed tasks as read-only history', () => {
        window.localStorage.setItem('mindwtr:view:timeline:v1', JSON.stringify({ statuses: ['done'] }));
        setStore({ tasks: [makeTask({ id: 'archived', title: 'Completed work', status: 'archived', dueDate: iso(1) })] });
        renderTimeline();
        fireEvent.click(screen.getByTestId('timeline-row-label'));
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText('Completed work')).toBeInTheDocument();
        expect(dialog.querySelector('[data-task-edit-trigger]')).toBeDisabled();
        expect(within(dialog).queryByRole('button', { name: /Restore|Delete|Duplicate/i })).toBeNull();
        fireEvent.keyDown(dialog, { key: 'e' });
        expect(dialog.querySelector('input')).toBeNull();
        expect(useTaskStore.getState()._allTasks[0].status).toBe('archived');
    });

    it('draws a default project fallback black in E-Ink without changing its stored color', () => {
        setStore({
            tasks: [makeTask({ id: 'plain', title: 'Plain', projectId: 'p1', startTime: iso(0), dueDate: iso(1) })],
            projects: [{ id: 'p1', title: 'Plain project', status: 'active', color: '#94a3b8', order: 0, tagIds: [], createdAt: iso(-60), updatedAt: iso(-60) }],
        });
        useTaskStore.setState({ settings: { theme: 'eink' } });
        renderTimeline();
        expect(screen.getByTestId('timeline-group').querySelector('.rounded-full')).toHaveStyle({ backgroundColor: '#000000' });
        expect(useTaskStore.getState().projects[0].color).toBe('#94a3b8');
    });

    it('keeps scheduled tasks recoverable when the bounded window omits them', () => {
        setStore({
            tasks: [
                makeTask({ id: 'early', title: 'Early task', dueDate: iso(-365) }),
                makeTask({ id: 'late', title: 'Late task', dueDate: iso(365) }),
            ],
        });
        renderTimeline();

        expect(screen.queryByText('Nothing scheduled yet')).toBeNull();
        expect(screen.getByTestId('timeline-omitted-notice')).toHaveTextContent('2 more');
        expect(bars()).toHaveLength(0);

        fireEvent.click(screen.getByRole('button', { name: 'Earlier' }));
        expect(barFor('early')).not.toBeNull();
        expect(barFor('late')).toBeNull();
        expect(screen.getByTestId('timeline-omitted-notice')).toHaveTextContent('1 more');

        fireEvent.click(screen.getByRole('button', { name: 'Later' }));
        expect(barFor('early')).toBeNull();
        expect(barFor('late')).not.toBeNull();
    });

});
