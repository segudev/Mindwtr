import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Area, Project, Task } from '@mindwtr/core';
import { safeFormatDate, useTaskStore } from '@mindwtr/core';
import * as core from '@mindwtr/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../contexts/language-context';
import { ContextsView } from './ContextsView';
import { CONTEXTS_VIEW_STATE_STORAGE_KEY, dispatchContextsTokenSelection } from '../../lib/contexts-view-state';
import { selectToolbarOption } from '../../test/toolbar-select';
import * as dataTransfer from '../../lib/data-transfer';
import { useUiStore } from '../../store/ui-store';
import { CALENDAR_TASK_DRAG_MIME, setCalendarTaskDragData } from '../../lib/calendar-task-drag';
import { clearUndoableAction, takeUndoableAction } from '../../lib/undo-registry';
import { holdSyncSave } from '../../test/hold-sync-save';


const CONTEXTS_GROUP_COLLAPSE_STORAGE_KEY = 'mindwtr:view:contexts:groups:v1';

const initialTaskState = useTaskStore.getState();
const initialShowToast = useUiStore.getState().showToast;
const now = '2026-05-12T12:00:00.000Z';

const makeTask = (id: string, overrides: Partial<Task>): Task => ({
    id,
    title: `Task ${id}`,
    status: 'next',
    tags: [],
    contexts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
});

const renderContextsView = () => render(
    <LanguageProvider>
        <ContextsView />
    </LanguageProvider>
);

describe('ContextsView', () => {
    it('collapses and restores its own navigation without losing token selection', () => {
        const view = renderContextsView();
        const navigation = view.container.querySelector('[data-context-navigation-root]');
        fireEvent.click(view.getByRole('button', { name: '@Office (1)' }));
        fireEvent.click(view.getByRole('button', { name: 'Collapse contexts panel' }));
        expect(navigation).toHaveClass('hidden');
        expect(navigation).toHaveAttribute('hidden');
        expect(window.localStorage.getItem('mindwtr:view:contexts:sidebar-collapsed:v1')).toBe('true');
        view.unmount();
        const restored = renderContextsView();
        fireEvent.click(restored.getByRole('button', { name: 'Expand contexts panel' }));
        expect(restored.container.querySelector('[data-context-navigation-root]')).not.toHaveAttribute('hidden');
        expect(restored.getByRole('button', { name: '@Office (1)' })).toHaveAttribute('aria-pressed', 'true');
    });

    beforeEach(() => {
        vi.restoreAllMocks();
        clearUndoableAction();
        window.localStorage.clear();
        useTaskStore.setState(initialTaskState, true);
        useUiStore.setState((state) => ({
            ...state,
            showToast: initialShowToast,
            expandedTaskIds: {},
            listOptions: { ...state.listOptions, showDetails: false },
        }));
        const tasks = [
            makeTask('task-1', {
                title: 'Plan launch',
                contexts: ['@Office'],
                tags: ['#ERP', '#Finance'],
            }),
            makeTask('task-2', {
                title: 'Write brief',
                contexts: ['@Home'],
                tags: [],
            }),
        ];
        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects: [],
            areas: [],
            settings: {},
        });
    });

    it('removes a saved status chip without dropping raw date/area criteria and resets statuses on deselect', () => {
        const tasks = [
            makeTask('next', { title: 'Next meeting', contexts: ['@Office'], areaId: 'a', dueDate: '2026-11-01' }),
            makeTask('someday', { title: 'Someday meeting', status: 'someday', contexts: ['@Office'], areaId: 'a', dueDate: '2026-11-01' }),
            makeTask('far', { title: 'Far future meeting', contexts: ['@Office'], areaId: 'a', dueDate: '2030-01-01' }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks, settings: { savedFilters: [{ id: 'emma', name: 'Emma saved', view: 'contexts',
            criteria: { contexts: ['@Office'], statuses: ['next', 'someday'], areas: ['a'], dueDateRange: { from: '2026-10-31', to: '2026-11-05' } },
            createdAt: now, updatedAt: now }] } });
        renderContextsView();
        fireEvent.click(screen.getByRole('button', { name: 'Emma saved' }));
        expect(screen.getByText('Next meeting')).toBeInTheDocument();
        expect(screen.getByText('Someday meeting')).toBeInTheDocument();
        expect(screen.queryByText('Far future meeting')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove filter: Someday' }));
        expect(screen.queryByText('Someday meeting')).not.toBeInTheDocument();
        expect(screen.getByText('Next meeting')).toBeInTheDocument();
        expect(screen.queryByText('Far future meeting')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Emma saved' }));
        fireEvent.click(screen.getByRole('button', { name: 'Emma saved' }));
        expect(screen.getByText('Far future meeting')).toBeInTheDocument();
        expect(screen.getByText('Someday meeting')).toBeInTheDocument();
    });

    const taskDrag = (id: string) => {
        const values: Record<string, string> = {};
        const transfer = {
            types: [] as string[],
            effectAllowed: 'none' as DataTransfer['effectAllowed'],
            dropEffect: 'none' as DataTransfer['dropEffect'],
            getData: (type: string) => values[type] ?? '',
            setData: (type: string, value: string) => {
                values[type] = value;
                transfer.types.push(type);
            },
        };
        setCalendarTaskDragData(transfer, id);
        return transfer;
    };
    const mockContextWrite = () => {
        const updateTask = vi.fn(async (id: string, updates: Partial<Task>) => {
            const tasks = useTaskStore.getState()._allTasks.map((task) => task.id === id ? { ...task, ...updates } : task);
            useTaskStore.setState({ _allTasks: tasks });
            return { success: true };
        });
        useTaskStore.setState({ updateTask });
        return updateTask;
    };

    it('adds and undoes a dropped context on the contexts a sync save published while each write waited', async () => {
        vi.spyOn(core, 'flushPendingSave').mockResolvedValue(undefined);
        const toast = vi.spyOn(useUiStore.getState(), 'showToast');
        const view = renderContextsView();
        const target = view.getByRole('button', { name: '@Office (1)' });
        const transfer = taskDrag('task-2');
        // Contexts are tags in this fork: the sync save publishes tags, and the drop lands as a tag.
        const publishTags = (tags: string[]) => holdSyncSave(() => useTaskStore.setState({
            _allTasks: useTaskStore.getState()._allTasks.map((task) => task.id === 'task-2' ? { ...task, contexts: [], tags } : task),
        }));

        let finish = publishTags(['#Home', '#Phone']);
        fireEvent.dragOver(target, { dataTransfer: transfer });
        await act(async () => { fireEvent.drop(target, { dataTransfer: transfer }); });
        await act(finish);
        await vi.waitFor(() => expect(useTaskStore.getState()._tasksById.get('task-2')?.tags).toEqual(['#Home', '#Phone', '#Office']));

        await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Added @Office', 'info', 5000, expect.objectContaining({ label: 'Undo' })));
        const undo = toast.mock.calls[0]![3]!.onClick;
        finish = publishTags(['#Home', '#Phone', '#Office', '#Later']);
        await act(async () => { undo(); });
        await act(finish);
        await vi.waitFor(() => expect(useTaskStore.getState()._tasksById.get('task-2')?.tags).toEqual(['#Home', '#Phone', '#Later']));
    });

    // Contexts are tags in this fork: a drop on @Office adds and undoes #Office in the task tags.
    it('adds the dropped context only after a durable save and undoes only that addition', async () => {
        const updateTask = mockContextWrite();
        let finishSave!: () => void;
        const save = vi.spyOn(core, 'flushPendingSave').mockImplementationOnce(() => new Promise<void>((resolve) => {
            finishSave = resolve;
        })).mockResolvedValue(undefined);
        const toast = vi.spyOn(useUiStore.getState(), 'showToast');
        const view = renderContextsView();
        const target = view.getByRole('button', { name: '@Office (1)' });
        const transfer = taskDrag('task-2');
        fireEvent.dragOver(target, { dataTransfer: transfer });
        expect(target).toHaveClass('ring-2');
        expect(view.getByText('Add @Office')).toBeInTheDocument();
        const childLeave = new Event('dragleave', { bubbles: true });
        Object.defineProperty(childLeave, 'relatedTarget', { value: target.querySelector('span') });
        fireEvent(target, childLeave);
        expect(target).toHaveClass('ring-2');
        fireEvent.dragEnd(window);
        expect(target).not.toHaveClass('ring-2');
        fireEvent.dragOver(target, { dataTransfer: transfer });
        await act(async () => { fireEvent.drop(target, { dataTransfer: transfer }); });
        expect(updateTask).toHaveBeenCalledWith('task-2', { tags: ['#Office'] });
        expect(toast).not.toHaveBeenCalled();
        expect(takeUndoableAction()).toBeNull();
        await act(async () => { finishSave(); });
        expect(toast).toHaveBeenCalledWith('Added @Office', 'info', 5000, expect.objectContaining({ label: 'Undo' }));
        const undo = toast.mock.calls[0]![3]!.onClick;
        const latest = useTaskStore.getState()._allTasks.map((task) => task.id === 'task-2'
            ? { ...task, title: 'Edited after drop', tags: ['#New', ...task.tags], projectId: 'later-project', status: 'waiting' as const, order: 17 }
            : task);
        act(() => useTaskStore.setState({ _allTasks: latest }));
        await act(async () => { undo(); });
        expect(useTaskStore.getState()._tasksById.get('task-2')).toMatchObject({
            title: 'Edited after drop', tags: ['#New'], projectId: 'later-project', status: 'waiting', order: 17,
        });
        expect(save).toHaveBeenCalledTimes(2);
        await act(async () => { undo(); });
        expect(updateTask).toHaveBeenCalledTimes(2);
    });

    it('ignores existing normalized membership, tags, foreign, malformed, missing, and deleted drags', async () => {
        const updateTask = mockContextWrite();
        const save = vi.spyOn(core, 'flushPendingSave').mockResolvedValue(undefined);
        const tasks = useTaskStore.getState()._allTasks.map((task) => task.id === 'task-2' ? { ...task, tags: ['Office'] } : task);
        const deleted = makeTask('deleted', { deletedAt: now, contexts: ['@Home'] });
        useTaskStore.setState({ _allTasks: [...tasks, deleted] });
        const view = renderContextsView();
        const target = view.getByRole('button', { name: '@Office (1)' });
        const textOnly = { types: ['text/plain'], getData: () => 'mindwtr-task:task-2' };
        const malformed = { types: [CALENDAR_TASK_DRAG_MIME], getData: () => ' ' };
        await act(async () => {
            for (const transfer of [taskDrag('task-2'), textOnly, malformed, taskDrag('missing'), taskDrag('deleted')]) {
                fireEvent.drop(target, { dataTransfer: transfer });
            }
            fireEvent.drop(view.getByRole('button', { name: '#ERP (1)' }), { dataTransfer: taskDrag('task-2') });
            fireEvent.drop(view.getByRole('button', { name: /No context/ }), { dataTransfer: taskDrag('task-1') });
        });
        expect(updateTask).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        fireEvent.dragOver(target, { dataTransfer: taskDrag('task-2') });
        expect(target).not.toHaveClass('ring-2');
        expect(takeUndoableAction()).toBeNull();
    });

    it('guards overlapping drops and keeps keyboard undo when undo notifications are disabled', async () => {
        const updateTask = mockContextWrite();
        let finishSave!: () => void;
        vi.spyOn(core, 'flushPendingSave').mockImplementationOnce(() => new Promise<void>((resolve) => {
            finishSave = resolve;
        })).mockResolvedValue(undefined);
        useTaskStore.setState({ settings: { undoNotificationsEnabled: false } });
        const toast = vi.spyOn(useUiStore.getState(), 'showToast');
        const view = renderContextsView();
        const target = view.getByRole('button', { name: '@Office (1)' });
        await act(async () => {
            fireEvent.drop(target, { dataTransfer: taskDrag('task-2') });
            fireEvent.drop(target, { dataTransfer: taskDrag('task-2') });
        });
        expect(updateTask).toHaveBeenCalledTimes(1);
        await act(async () => { finishSave(); });
        expect(toast).toHaveBeenCalledWith('Added @Office', 'success');
        const undo = takeUndoableAction();
        expect(undo).not.toBeNull();
        await act(async () => { undo!(); });
        expect(useTaskStore.getState()._tasksById.get('task-2')?.tags).toEqual([]);
    });

    it('shows save and undo failures without reporting success for failed saves', async () => {
        const updateTask = mockContextWrite();
        const save = vi.spyOn(core, 'flushPendingSave').mockRejectedValueOnce(new Error('disk full'));
        const toast = vi.spyOn(useUiStore.getState(), 'showToast');
        const view = renderContextsView();
        await act(async () => { fireEvent.drop(view.getByRole('button', { name: '@Office (1)' }), { dataTransfer: taskDrag('task-2') }); });
        expect(toast).toHaveBeenCalledWith('Could not save the context assignment.', 'error');
        expect(takeUndoableAction()).toBeNull();
        const tasks = useTaskStore.getState()._allTasks.map((task) => task.id === 'task-2' ? { ...task, tags: [] } : task);
        act(() => useTaskStore.setState({ _allTasks: tasks }));
        save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('undo disk full'));
        await act(async () => { fireEvent.drop(view.getByRole('button', { name: '@Office (1)' }), { dataTransfer: taskDrag('task-2') }); });
        await act(async () => { takeUndoableAction()!(); });
        expect(toast).toHaveBeenLastCalledWith('Could not undo the context assignment.', 'error');
        expect(updateTask).toHaveBeenCalledTimes(3);
        expect(save).toHaveBeenCalledTimes(3);
    });

    it.each(['deleted', 'removed'])('does not undo a task/context %s after the drop or later re-addition', async (change) => {
        const updateTask = mockContextWrite();
        vi.spyOn(core, 'flushPendingSave').mockResolvedValue(undefined);
        const view = renderContextsView();
        await act(async () => { fireEvent.drop(view.getByRole('button', { name: '@Office (1)' }), { dataTransfer: taskDrag('task-2') }); });
        const undo = takeUndoableAction()!;
        let tasks = useTaskStore.getState()._allTasks.map((task) => task.id === 'task-2'
            ? { ...task, ...(change === 'deleted' ? { deletedAt: now } : { tags: [] }) }
            : task);
        act(() => useTaskStore.setState({ _allTasks: tasks }));
        await act(async () => { undo(); });
        tasks = tasks.map((task) => task.id === 'task-2' ? { ...task, tags: ['#Office'], deletedAt: undefined } : task);
        act(() => useTaskStore.setState({ _allTasks: tasks }));
        await act(async () => { undo(); });
        expect(updateTask).toHaveBeenCalledTimes(1);
        expect(useTaskStore.getState()._tasksById.get('task-2')?.tags).toEqual(['#Office']);
    });

    it('shows a rejected store write without saving or registering undo', async () => {
        const updateTask = vi.fn(async () => ({ success: false, error: 'Rejected' }));
        useTaskStore.setState({ updateTask });
        const save = vi.spyOn(core, 'flushPendingSave').mockResolvedValue(undefined);
        const toast = vi.spyOn(useUiStore.getState(), 'showToast');
        const view = renderContextsView();
        await act(async () => { fireEvent.drop(view.getByRole('button', { name: '@Office (1)' }), { dataTransfer: taskDrag('task-2') }); });
        expect(toast).toHaveBeenCalledWith('Could not save the context assignment.', 'error');
        expect(save).not.toHaveBeenCalled();
        expect(takeUndoableAction()).toBeNull();
    });

    it('offers parent filters and keeps a selected parent with zero matches', () => {
        const tasks = [
            makeTask('excavator', { title: 'Excavator', contexts: ['@tools/excavator'] }),
            makeTask('chainsaw', { title: 'Chainsaw', contexts: ['@tools/chainsaw'] }),
            makeTask('home', { title: 'Home', contexts: ['@home'] }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const view = renderContextsView();
        fireEvent.click(view.getByRole('button', { name: '@tools (2)' }));
        expect(view.getByText('Excavator')).toBeInTheDocument();
        expect(view.getByText('Chainsaw')).toBeInTheDocument();
        const completed = tasks.map((entry) => entry.id === 'excavator' ? { ...entry, status: 'done' as const } : entry);
        act(() => useTaskStore.setState({ tasks: completed, _allTasks: completed }));
        expect(view.getByRole('button', { name: '@tools (1)' })).toHaveAttribute('aria-pressed', 'true');
        expect(view.queryByText('Excavator')).not.toBeInTheDocument();
        expect(view.getByText('Chainsaw')).toBeInTheDocument();
        const empty = completed.map((entry) => entry.id === 'chainsaw' ? { ...entry, status: 'done' as const } : entry);
        act(() => useTaskStore.setState({ tasks: empty, _allTasks: empty }));
        expect(view.getByRole('button', { name: '@tools (0)' })).toHaveAttribute('aria-pressed', 'true');
        expect(view.queryByRole('button', { name: '@tools/chainsaw (0)' })).not.toBeInTheDocument();
        expect(view.queryByText('Home')).not.toBeInTheDocument();
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
        fireEvent(window, new Event('resize'));
        expect(view.getByRole('button', { name: 'Remove filter @tools' })).toBeInTheDocument();
        fireEvent.click(view.getByRole('button', { name: 'Remove filter @tools' }));
        expect(view.getByText('Home')).toBeInTheDocument();
    });

    it('switches token on click and combines on Ctrl/Cmd-click or Ctrl/Cmd+Enter', () => {
        const tasks = [
            makeTask('alice', { title: 'Alice only', contexts: ['@alice'] }),
            makeTask('bob', { title: 'Bob only', contexts: ['@bob'] }),
            makeTask('both', { title: 'Alice and Bob', contexts: ['@alice', '@bob'] }),
            makeTask('none', { title: 'Untagged' }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const view = renderContextsView();
        const alice = () => view.getByRole('button', { name: '@alice (2)' });
        const bob = () => view.getByRole('button', { name: '@bob (2)' });
        const none = () => view.getByRole('button', { name: /No context/ });
        fireEvent.click(alice());
        fireEvent.click(bob());
        expect(alice()).toHaveAttribute('aria-pressed', 'false');
        expect(view.getByRole('heading', { name: '@bob' })).toBeInTheDocument();
        expect(view.getByText('Bob only')).toBeInTheDocument();
        expect(view.queryByText('Alice only')).not.toBeInTheDocument();
        fireEvent.click(bob());
        expect(view.getByText('Alice only')).toBeInTheDocument();
        expect(view.getByText('Bob only')).toBeInTheDocument();

        fireEvent.click(alice());
        fireEvent.click(bob(), { metaKey: true });
        expect(view.getByRole('heading', { name: '@alice + @bob' })).toBeInTheDocument();
        fireEvent.click(bob(), { ctrlKey: true });
        expect(view.getByRole('heading', { name: '@alice' })).toBeInTheDocument();
        fireEvent.keyDown(bob(), { key: 'Enter', ctrlKey: true });
        expect(view.getByRole('heading', { name: '@alice + @bob' })).toBeInTheDocument();
        fireEvent.click(alice());
        expect(view.getByRole('heading', { name: '@alice' })).toBeInTheDocument();

        fireEvent.click(none());
        expect(view.getByText('Untagged')).toBeInTheDocument();
        expect(view.queryByText('Alice only')).not.toBeInTheDocument();
        fireEvent.click(alice());
        expect(view.getByRole('heading', { name: '@alice' })).toBeInTheDocument();
        fireEvent.click(none());
        fireEvent.click(none());
        expect(view.getByText('Alice only')).toBeInTheDocument();
        expect(view.getByText('Bob only')).toBeInTheDocument();
    });

    it('combines context and tag tokens with All or Any without duplicate rows', () => {
        const tasks = [
            makeTask('alice', { title: 'Alice only', contexts: ['@alice'] }),
            makeTask('bob', { title: 'Bob only', tags: ['#bob'] }),
            makeTask('both', { title: 'Alice and Bob', contexts: ['@alice'], tags: ['#bob'] }),
            makeTask('other', { title: 'Other', contexts: ['@other'] }),
            makeTask('none', { title: 'Untagged' }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const view = renderContextsView();
        fireEvent.click(view.getByRole('button', { name: '@alice (2)' }));
        expect(view.queryByRole('button', { name: 'Any' })).not.toBeInTheDocument();
        fireEvent.click(view.getByRole('button', { name: '#bob (2)' }), { ctrlKey: true });

        expect(view.getByRole('button', { name: '@alice (2)' })).toHaveAttribute('aria-pressed', 'true');
        expect(view.getByRole('button', { name: '#bob (2)' })).toHaveAttribute('aria-pressed', 'true');
        expect(view.getByText('Alice and Bob')).toBeInTheDocument();
        expect(view.queryByText('Alice only')).not.toBeInTheDocument();
        expect(view.queryByText('Bob only')).not.toBeInTheDocument();
        expect(view.queryByText('Other')).not.toBeInTheDocument();
        expect(view.getAllByRole('button', { name: 'All' }).find((button) => button.hasAttribute('aria-pressed')))
            .toHaveAttribute('aria-pressed', 'true');

        fireEvent.click(view.getByRole('button', { name: 'Any' }));
        expect(view.getByRole('heading', { name: '@alice / #bob' })).toBeInTheDocument();
        expect(view.getByText('Alice only')).toBeInTheDocument();
        expect(view.getByText('Bob only')).toBeInTheDocument();
        expect(view.getByText('Alice and Bob')).toBeInTheDocument();
        expect(view.container.querySelectorAll('[data-task-id="both"]')).toHaveLength(1);
        expect(view.queryByText('Other')).not.toBeInTheDocument();

        fireEvent.click(view.getByRole('button', { name: /No context/ }));
        expect(view.getByText('Untagged')).toBeInTheDocument();
        expect(view.queryByRole('button', { name: 'Any' })).not.toBeInTheDocument();
    });

    it('migrates the old single persisted token and adds tokens from the compact selector', () => {
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
        window.localStorage.setItem(CONTEXTS_VIEW_STATE_STORAGE_KEY,
            JSON.stringify({ selectedContext: '@Office', statusFilters: [], groupBy: 'none' }));
        const view = renderContextsView();
        expect(view.getByRole('heading', { name: '@Office' })).toBeInTheDocument();
        const compactSelect = view.getByRole('combobox', { name: 'Contexts & Tags' });
        fireEvent.change(compactSelect, { target: { value: '#ERP' } });
        expect(view.getByRole('button', { name: 'Remove filter #ERP' })).toBeInTheDocument();
        expect(view.getByRole('button', { name: 'Any' })).toBeInTheDocument();
        const state = JSON.parse(window.localStorage.getItem(CONTEXTS_VIEW_STATE_STORAGE_KEY) ?? '{}') as {
            selectedContexts?: string[];
            matchMode?: string;
        };
        expect(state.selectedContexts).toEqual(['@Office', '#ERP']);
        expect(state.matchMode).toBe('all');
        fireEvent.click(view.getByRole('button', { name: 'Remove filter #ERP' }));
        expect(view.getByRole('heading', { name: '@Office' })).toBeInTheDocument();
    });

    it('shows the direct Details toggle and propagates it to compact task metadata', () => {
        const dueDate = '2030-01-15';
        const tasks = [makeTask('due-context', {
            title: 'Due context task',
            contexts: ['@Office'],
            dueDate,
        })];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const view = renderContextsView();
        const formattedDueDate = safeFormatDate(dueDate, 'P');

        expect(view.getByRole('button', { name: 'Show details' })).toBeInTheDocument();
        const compactDueMeta = () => view
            .queryAllByTitle((title) => title.endsWith(`: ${formattedDueDate}`))
            .filter((element) => !element.hasAttribute('data-task-row-deadline'));
        expect(compactDueMeta()).toHaveLength(0);
        expect(view.container.querySelector('[data-task-row-deadline]')).toBeInTheDocument();

        fireEvent.click(view.getByRole('button', { name: 'Show details' }));

        expect(view.getByRole('button', { name: 'Hide details' })).toBeInTheDocument();
        expect(compactDueMeta().length).toBeGreaterThan(0);
        expect(useUiStore.getState().listOptions.showDetails).toBe(true);
    });

    it('collapses expanded rows when hiding Details', () => {
        useUiStore.setState((state) => ({
            ...state,
            expandedTaskIds: { 'task-1': true },
            listOptions: { ...state.listOptions, showDetails: true },
        }));
        const view = renderContextsView();

        fireEvent.click(view.getByRole('button', { name: 'Hide details' }));

        expect(view.getByRole('button', { name: 'Show details' })).toBeInTheDocument();
        expect(useUiStore.getState().listOptions.showDetails).toBe(false);
        expect(useUiStore.getState().expandedTaskIds).toEqual({});
    });

    it('folds a context group and keeps it folded across a remount', () => {
        const tasks = [
            makeTask('grp-erp', { title: 'ERP task', tags: ['#ERP'] }),
            makeTask('grp-finance', { title: 'Finance task', tags: ['#Finance'] }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const firstRender = renderContextsView();

        selectToolbarOption('Group', 'Tags', firstRender);

        const erpGroup = firstRender.getByRole('button', { name: /#ERP\s*1/i });
        expect(erpGroup).toHaveAttribute('aria-expanded', 'true');

        fireEvent.click(erpGroup);

        expect(firstRender.getByRole('button', { name: /#ERP\s*1/i })).toHaveAttribute('aria-expanded', 'false');
        expect(firstRender.queryByText('ERP task')).not.toBeInTheDocument();
        expect(firstRender.getByText('Finance task')).toBeInTheDocument();

        const persisted = JSON.parse(
            window.localStorage.getItem(CONTEXTS_GROUP_COLLAPSE_STORAGE_KEY) ?? '{}'
        ) as { collapsedGroups?: Record<string, string[]> };
        expect(persisted.collapsedGroups?.tag).toEqual(['tag:#ERP']);

        firstRender.unmount();
        const secondRender = renderContextsView();

        expect(secondRender.getByRole('button', { name: /#ERP\s*1/i })).toHaveAttribute('aria-expanded', 'false');
        expect(secondRender.queryByText('ERP task')).not.toBeInTheDocument();
    });

    it('leaves a folded group out of Select all', () => {
        const tasks = [
            makeTask('grp-erp', { title: 'ERP task', tags: ['#ERP'] }),
            makeTask('grp-finance', { title: 'Finance task', tags: ['#Finance'] }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks });
        const view = renderContextsView();

        selectToolbarOption('Group', 'Tags', view);
        fireEvent.click(view.getByRole('button', { name: /#ERP\s*1/i }));
        fireEvent.click(view.getByRole('button', { name: 'Select' }));
        fireEvent.click(view.getByRole('button', { name: 'Select All' }));

        expect(view.getByText('1 selected - 1 task')).toBeInTheDocument();

        expect(view.getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
            (checkbox as HTMLInputElement).checked
        ))).toEqual([true]);
    });

    it('allows multiple status filters while keeping Done hidden until selected', () => {
        const tasks = [
            makeTask('next-office', {
                title: 'Next office task',
                status: 'next',
                contexts: ['@Office'],
            }),
            makeTask('waiting-office', {
                title: 'Waiting office task',
                status: 'waiting',
                contexts: ['@Office'],
            }),
            makeTask('done-office', {
                title: 'Done office task',
                status: 'done',
                contexts: ['@Office'],
            }),
        ];
        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects: [],
            areas: [],
            settings: {},
        });

        const { getAllByRole, getByText, queryByText } = renderContextsView();
        const statusButton = (label: string) => {
            const button = getAllByRole('button', { name: label }).find((item) => item.hasAttribute('aria-pressed'));
            expect(button).toBeTruthy();
            return button!;
        };

        expect(getByText('Next office task')).toBeInTheDocument();
        expect(getByText('Waiting office task')).toBeInTheDocument();
        expect(queryByText('Done office task')).not.toBeInTheDocument();

        const nextButton = statusButton('Next');
        fireEvent.click(nextButton);

        expect(nextButton).toHaveAttribute('aria-pressed', 'true');
        expect(nextButton).toHaveClass('bg-primary', 'text-primary-foreground');
        expect(getByText('Next office task')).toBeInTheDocument();
        expect(queryByText('Waiting office task')).not.toBeInTheDocument();
        expect(queryByText('Done office task')).not.toBeInTheDocument();

        fireEvent.click(statusButton('Waiting'));

        expect(getByText('Next office task')).toBeInTheDocument();
        expect(getByText('Waiting office task')).toBeInTheDocument();
        expect(queryByText('Done office task')).not.toBeInTheDocument();

        fireEvent.click(statusButton('Done'));

        expect(getByText('Next office task')).toBeInTheDocument();
        expect(getByText('Waiting office task')).toBeInTheDocument();
        expect(getByText('Done office task')).toBeInTheDocument();
    });

    it('offers the Priority sort while Priorities is on and stores it as the shared list sort', () => {
        const tasks = [
            makeTask('task-low', { title: 'Low task', contexts: ['@Office'], priority: 'low' }),
            makeTask('task-none', { title: 'Unranked task', contexts: ['@Office'] }),
            makeTask('task-high', { title: 'High task', contexts: ['@Office'], priority: 'high' }),
        ];
        useTaskStore.setState({ tasks, _allTasks: tasks, projects: [], areas: [], settings: {} });

        const { container } = renderContextsView();
        selectToolbarOption('Sort', 'Priority');

        expect(useTaskStore.getState().settings.taskSortBy).toBe('priority');
        const text = container.textContent ?? '';
        expect(text.indexOf('High task')).toBeLessThan(text.indexOf('Low task'));
        expect(text.indexOf('Low task')).toBeLessThan(text.indexOf('Unranked task'));
    });

    it('applies task token navigation while the context view is mounted', () => {
        const { getByRole, getByText } = renderContextsView();

        act(() => {
            dispatchContextsTokenSelection('#ERP');
        });

        expect(getByRole('heading', { name: '#ERP' })).toBeInTheDocument();
        expect(getByText('Plan launch')).toBeInTheDocument();
        expect(window.localStorage.getItem(CONTEXTS_VIEW_STATE_STORAGE_KEY)).toContain('"selectedContexts":["#ERP"]');
    });

    it('selects and clears all visible tasks in context selection mode', () => {
        const { getAllByRole, getByRole } = renderContextsView();

        fireEvent.click(getByRole('button', { name: 'Select' }));

        expect(getByRole('button', { name: 'Select All' })).toBeEnabled();
        expect(getByRole('button', { name: 'Clear' })).toBeDisabled();

        fireEvent.click(getByRole('button', { name: 'Select All' }));

        expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
            (checkbox as HTMLInputElement).checked
        ))).toEqual([true, true]);
        expect(getByRole('button', { name: 'Select All' })).toBeDisabled();
        expect(getByRole('button', { name: 'Clear' })).toBeEnabled();

        fireEvent.click(getByRole('button', { name: 'Clear' }));

        expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
            (checkbox as HTMLInputElement).checked
        ))).toEqual([false, false]);
    });

    it('selects all only within the current context search results', () => {
        const { getAllByRole, getByPlaceholderText, getByRole, getByText, queryByText } = renderContextsView();

        fireEvent.change(getByPlaceholderText('Search...'), {
            target: { value: 'Plan' },
        });
        expect(getByText('Plan launch')).toBeInTheDocument();
        expect(queryByText('Write brief')).not.toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'Select' }));
        fireEvent.click(getByRole('button', { name: 'Select All' }));

        expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
            (checkbox as HTMLInputElement).checked
        ))).toEqual([true]);
    });

    it('exports only selected customer tasks across projects in the active area', async () => {
        const workArea: Area = {
            id: 'area-work',
            name: 'Work',
            color: '#3b82f6',
            order: 0,
            createdAt: now,
            updatedAt: now,
        };
        const homeArea: Area = { ...workArea, id: 'area-home', name: 'Home', order: 1 };
        const project = (id: string, areaId: string): Project => ({
            id,
            title: id,
            status: 'active',
            color: '#3b82f6',
            order: 0,
            tagIds: [],
            areaId,
            createdAt: now,
            updatedAt: now,
        });
        const projects = [
            project('work-one', workArea.id),
            project('work-two', workArea.id),
            project('home-one', homeArea.id),
        ];
        const tasks = [
            makeTask('work-customer-1', { projectId: 'work-one', contexts: ['@customer1'] }),
            makeTask('work-customer-2', { projectId: 'work-two', contexts: ['@customer1'] }),
            makeTask('home-customer', { projectId: 'home-one', contexts: ['@customer1'] }),
            makeTask('work-other', { projectId: 'work-one', contexts: ['@other'] }),
        ];
        useTaskStore.setState({
            tasks,
            _allTasks: tasks,
            projects,
            _allProjects: projects,
            areas: [workArea, homeArea],
            _allAreas: [workArea, homeArea],
            settings: { filters: { areaId: workArea.id } },
        });
        const exportDesktopCsv = vi.spyOn(dataTransfer, 'exportDesktopCsv').mockResolvedValue(true);
        const view = renderContextsView();

        fireEvent.click(view.getByRole('button', { name: '@customer1 (2)' }));
        fireEvent.click(view.getByRole('button', { name: 'Select' }));
        fireEvent.click(view.getByRole('button', { name: 'Select All' }));
        await act(async () => {
            fireEvent.click(view.getByRole('button', { name: 'Export selected tasks as CSV' }));
            await vi.waitFor(() => expect(exportDesktopCsv).toHaveBeenCalledTimes(1));
        });
        const [snapshot, exportedTasks = []] = exportDesktopCsv.mock.calls[0]!;
        expect(snapshot.projects.map((item) => item.id).sort()).toEqual([
            'home-one',
            'work-one',
            'work-two',
        ]);
        expect(exportedTasks.map((item) => item.id).sort()).toEqual([
            'work-customer-1',
            'work-customer-2',
        ]);
        expect(exportedTasks).not.toContainEqual(expect.objectContaining({ id: 'home-customer' }));
        expect(exportedTasks).not.toContainEqual(expect.objectContaining({ id: 'work-other' }));
        exportDesktopCsv.mockRestore();
    });
});

