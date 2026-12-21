import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { Area, Project, Task } from '@mindwtr/core';
import { useTaskStore } from '@mindwtr/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../contexts/language-context';
import { KeybindingProvider } from '../../contexts/keybinding-context';
import { useUiStore } from '../../store/ui-store';
import { restoreDeletedTasksWithFeedback } from './list/useTaskSelection';
import { ListView, reportArchivedTaskQueryFailure } from './ListView';
import { selectToolbarOption } from '../../test/toolbar-select';

const reportErrorMock = vi.hoisted(() => vi.fn());
const selectionInputs = vi.hoisted(() => ({ scrollCallbacks: [] as unknown[] }));

vi.mock('./list/useListSelection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./list/useListSelection')>();
  return {
    ...actual,
    useListSelection: (options: Parameters<typeof actual.useListSelection>[0]) => {
      selectionInputs.scrollCallbacks.push(options.scrollToVirtualIndex);
      return actual.useListSelection(options);
    },
  };
});

vi.mock('../../lib/report-error', () => ({
  reportError: reportErrorMock,
}));

const initialTaskState = useTaskStore.getState();
const initialUiState = useUiStore.getState();
const now = new Date().toISOString();
const referenceViewStateStorageKey = 'mindwtr:view:reference:v1';

const makeTask = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  status: 'next',
  tags: [],
  contexts: [],
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

const renderListView = (statusFilter: 'inbox' | 'next' | 'waiting' | 'someday' | 'done' | 'archived' | 'reference' = 'next', title = 'Next') =>
  render(
    <LanguageProvider>
      <KeybindingProvider currentView={statusFilter} onNavigate={() => {}}>
        <ListView title={title} statusFilter={statusFilter} />
      </KeybindingProvider>
    </LanguageProvider>
  );

describe('ListView', () => {
  it('keeps Inbox global while other lists retain the selected area', () => {
    const work: Area = {
      id: 'area-work', name: 'Work', color: '#2563eb', order: 0, createdAt: now, updatedAt: now,
    };
    const personal: Area = { ...work, id: 'area-personal', name: 'Personal', order: 1 };
    const personalProject: Project = {
      id: 'project-personal', title: 'Personal project', status: 'active', color: '#16a34a',
      order: 0, tagIds: [], areaId: personal.id, createdAt: now, updatedAt: now,
    };
    const parkedProject: Project = { ...personalProject, id: 'project-parked', status: 'someday' };
    const tasks = [
      makeTask('work-inbox', { title: 'Work inbox', status: 'inbox', areaId: work.id }),
      makeTask('personal-inbox', { title: 'Personal inbox', status: 'inbox', areaId: personal.id }),
      makeTask('inherited-inbox', { title: 'Inherited inbox', status: 'inbox', projectId: personalProject.id }),
      makeTask('unassigned-inbox', { title: 'Unassigned inbox', status: 'inbox' }),
      makeTask('parked-inbox', { title: 'Parked inbox', status: 'inbox', projectId: parkedProject.id }),
      makeTask('deleted-inbox', { title: 'Deleted inbox', status: 'inbox', deletedAt: now }),
      makeTask('work-next', { title: 'Work next', status: 'next', areaId: work.id }),
      makeTask('personal-next', { title: 'Personal next', status: 'next', areaId: personal.id }),
    ];
    const filters = {
      areaId: work.id,
      areaIds: [work.id],
      excludedAreaIds: [personal.id, '__none__'],
    };
    useTaskStore.setState({
      _allAreas: [work, personal],
      _allProjects: [personalProject, parkedProject],
      _allTasks: tasks,
      settings: { filters },
      lastDataChangeAt: 1,
    });

    const inbox = renderListView('inbox', 'Inbox');
    expect(inbox.getByRole('radio', { name: 'All' })).toHaveAttribute('aria-checked', 'true');
    expect(inbox.getByText('Work inbox')).toBeInTheDocument();
    expect(inbox.getByText('Personal inbox')).toBeInTheDocument();
    expect(inbox.getByText('Inherited inbox')).toBeInTheDocument();
    expect(inbox.getByText('Unassigned inbox')).toBeInTheDocument();
    expect(inbox.queryByText('Parked inbox')).not.toBeInTheDocument();
    expect(inbox.queryByText('Deleted inbox')).not.toBeInTheDocument();
    expect(inbox.getByRole('button', { name: /Process Inbox \(4\)/i })).toBeInTheDocument();
    expect(useTaskStore.getState().settings.filters).toEqual(filters);
    inbox.unmount();

    const next = renderListView('next', 'Next');
    expect(next.getByText('Work next')).toBeInTheDocument();
    expect(next.queryByText('Personal next')).not.toBeInTheDocument();
  });

  beforeEach(() => {
    selectionInputs.scrollCallbacks = [];
    reportErrorMock.mockReset();
    window.localStorage.removeItem(referenceViewStateStorageKey);
    window.localStorage.removeItem('mindwtr:view:list:next:v1');

    useTaskStore.setState(initialTaskState, true);
    useUiStore.setState(initialUiState, true);

    useTaskStore.setState({
      _allTasks: [],
      _allProjects: [],
      _allAreas: [],
      settings: {},
      lastDataChangeAt: 0,
    });
    useUiStore.setState((state) => ({
      ...state,
      listFilters: {
        criteria: {},
        open: false,
      },
      listOptions: {
        showDetails: false,
        focusGroupBy: 'none', inboxGroupBy: 'none', nextGroupBy: 'none',
        waitingGroupBy: 'none', somedayGroupBy: 'none',
        referenceGroupBy: 'area', doneGroupBy: 'none', archivedGroupBy: 'none',
      },
      projectView: {
        selectedProjectId: null,
      },
      editingTaskId: null,
      expandedTaskIds: {},
    }));
  });

  it('omits redundant Details in Reference while preserving its preview and other list controls', () => {
    useTaskStore.setState({
      _allTasks: [makeTask('reference', {
        title: 'Reference note',
        status: 'reference',
        description: 'Always-visible reference preview',
      })],
      lastDataChangeAt: 1,
    });

    const reference = renderListView('reference', 'Reference');
    const referenceSort = reference.getByRole('combobox', { name: 'Sort' });
    const referenceGroup = reference.getByRole('combobox', { name: 'Group' });

    expect(reference.queryByRole('button', { name: 'Show details' })).not.toBeInTheDocument();
    expect(reference.queryByRole('button', { name: 'Hide details' })).not.toBeInTheDocument();
    expect(reference.getByText('Always-visible reference preview')).toBeInTheDocument();
    expect(referenceSort).toHaveClass('bg-card');
    expect(referenceGroup).toHaveClass('bg-card');
    expect(referenceSort).not.toHaveClass('bg-primary/10');
    expect(referenceGroup).not.toHaveClass('bg-primary/10');
    expect(useUiStore.getState().listOptions.showDetails).toBe(false);
    reference.unmount();

    const next = renderListView('next', 'Next');
    expect(next.getByRole('button', { name: 'Show details' })).toBeInTheDocument();
  });

  it('filters Inbox titles within the current date and context without narrowing Process Inbox', () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('milk', { title: 'Buy milk', status: 'inbox', contexts: ['@shop'], dueDate: now }),
        makeTask('bread', { title: 'Buy bread', status: 'inbox', contexts: ['@shop'], dueDate: now }),
        makeTask('home', { title: 'List milk brands', status: 'inbox', contexts: ['@home'], dueDate: now }),
        makeTask('undated', { title: 'Compare milk prices', status: 'inbox', contexts: ['@shop'] }),
      ],
      lastDataChangeAt: 1,
    });
    const view = renderListView('inbox', 'Inbox');
    const search = view.getByRole('textbox', { name: 'Search...' });
    act(() => useUiStore.getState().setListFilters({ criteria: { contexts: ['@shop'], anyDateRange: { preset: 'today' } } }));
    fireEvent.change(search, { target: { value: 'MILK' } });
    const titles = within(view.getByRole('list', { name: 'Task list' }));
    expect(titles.getByText('Buy milk')).toBeInTheDocument();
    for (const hidden of ['Buy bread', 'List milk brands', 'Compare milk prices']) {
      expect(titles.queryByText(hidden)).not.toBeInTheDocument();
    }
    fireEvent.change(search, { target: { value: '' } });
    expect(titles.getByText('Buy bread')).toBeInTheDocument();
    expect(titles.queryByText('Compare milk prices')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'no matches' } });
    fireEvent.click(view.getByRole('button', { name: 'Process Inbox (4)' }));
    expect(view.queryByRole('textbox', { name: 'Search...' })).not.toBeInTheDocument();
  });

  it('keeps Mind Sweep open when the first capture populates an empty inbox', async () => {
    const addTask = vi.fn(async (title: string, initialProps?: Partial<Task>) => {
      const task = makeTask('captured', {
        title,
        status: initialProps?.status ?? 'inbox',
      });
      useTaskStore.setState({
        tasks: [task],
        _allTasks: [task],
        lastDataChangeAt: 1,
      });
      return { success: true, task };
    });
    useTaskStore.setState({ addTask, tasks: [], _allTasks: [] });

    const { getAllByRole, getByRole } = renderListView('inbox', 'Inbox');
    fireEvent.click(getAllByRole('button', { name: /mind sweep/i })[0]);

    const introDialog = getByRole('dialog');
    fireEvent.click(within(introDialog).getByRole('button', { name: /start/i }));
    const input = within(introDialog).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'First captured thought' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(addTask).toHaveBeenCalledWith('First captured thought', { status: 'inbox' });
      expect(getByRole('dialog')).toBeInTheDocument();
      expect(within(getByRole('dialog')).getByText('First captured thought')).toBeInTheDocument();
    });
  });

  it('persists a separate Done sort without changing the synced list preference', () => {
    useTaskStore.setState({
      settings: { taskSortBy: 'title' },
      _allTasks: [makeTask('done', { status: 'done' })],
      lastDataChangeAt: 1,
    });

    const done = renderListView('done', 'Done');
    selectToolbarOption('Sort', 'Completion date', done);

    expect(useUiStore.getState().listOptions.doneSortBy).toBe('completed');
    expect(useTaskStore.getState().settings.taskSortBy).toBe('title');
    done.unmount();

    useTaskStore.setState({
      _allTasks: [makeTask('next', { status: 'next' })],
      lastDataChangeAt: 2,
    });
    const next = renderListView('next', 'Next');
    expect(next.getByRole('combobox', { name: 'Sort' })).toHaveTextContent('Title');
  });

  it.each([
    ['waiting', 'Waiting'],
    ['someday', 'Someday'],
  ] as const)('opens the default quick-add pane from the %s view using a', (statusFilter, title) => {
    const quickAddListener = vi.fn();
    window.addEventListener('mindwtr:quick-add', quickAddListener);

    renderListView(statusFilter, title);

    fireEvent.keyDown(window, { key: 'a' });

    expect(quickAddListener).toHaveBeenCalledTimes(1);
    expect((quickAddListener.mock.calls[0]?.[0] as CustomEvent).detail).toBeUndefined();

    window.removeEventListener('mindwtr:quick-add', quickAddListener);
  });

  it.each(['someday', 'waiting'] as const)('renders collapsible, area-filtered %s projects with open and reactivate actions', async (status) => {
    const workArea = {
      id: 'area-work',
      name: 'Work',
      color: '#3b82f6',
      order: 0,
      createdAt: now,
      updatedAt: now,
    };
    const personalArea = {
      ...workArea,
      id: 'area-personal',
      name: 'Personal',
      order: 1,
    };
    const workProject = {
      id: 'project-work-someday',
      title: 'Plan Japan trip',
      status,
      color: '#8b5cf6',
      order: 0,
      tagIds: [],
      areaId: workArea.id,
      createdAt: now,
      updatedAt: now,
    };
    const personalProject = {
      ...workProject,
      id: 'project-personal-someday',
      title: 'Remodel kitchen',
      areaId: personalArea.id,
    };
    const updateProject = vi.fn(async () => ({ success: true }));

    useTaskStore.setState({
      _allAreas: [workArea, personalArea],
      _allProjects: [workProject, personalProject],
      _allTasks: [],
      lastDataChangeAt: 1,
      settings: { filters: { areaId: workArea.id } },
      updateProject,
    });

    const view = renderListView(status, status);

    expect(view.getByRole('button', { name: 'Projects: Plan Japan trip' })).toBeInTheDocument();
    expect(view.queryByText('Remodel kitchen')).not.toBeInTheDocument();

    const disclosure = view.getByRole('button', { name: 'Projects (1)' });
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(view.queryByRole('button', { name: 'Projects: Plan Japan trip' })).not.toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(view.getByRole('button', { name: 'Projects: Plan Japan trip' }));
    expect(useUiStore.getState().projectView.selectedProjectId).toBe(workProject.id);

    fireEvent.click(view.getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => {
      expect(updateProject).toHaveBeenCalledWith(workProject.id, { status: 'active' });
    });
  });

  it('renders orphaned Someday assignments under No section without an inline admin panel', () => {
    const known = makeTask('known-section', {
      title: 'Read DDIA',
      status: 'someday',
      viewSectionIds: { someday: 'books' },
    });
    const orphan = makeTask('orphan-section', {
      title: 'Learn pottery',
      status: 'someday',
      viewSectionIds: { someday: 'heading-from-another-device' },
    });
    const orphanBeforeRender = JSON.stringify(orphan);
    const updateTask = vi.fn(async () => ({ success: true }));
    useTaskStore.setState({
      _allTasks: [known, orphan],
      _allProjects: [],
      lastDataChangeAt: 1,
      settings: {
        gtd: {
          viewSections: {
            someday: [{ id: 'books', title: 'Books to read', order: 0 }],
          },
        },
      },
      updateTask,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: { ...state.listOptions, somedayGroupBy: 'viewSection' },
    }));

    const view = renderListView('someday', 'Someday');

    expect(view.getAllByText('Books to read')).toHaveLength(1);
    expect(view.queryByText('Someday sections')).not.toBeInTheDocument();
    expect(view.getByText('No section')).toBeInTheDocument();
    expect(view.getByText('Learn pottery')).toBeInTheDocument();
    expect(JSON.stringify(orphan)).toBe(orphanBeforeRender);
    expect(updateTask).not.toHaveBeenCalled();

    expect(updateTask).not.toHaveBeenCalled();
    expect(orphan.viewSectionIds?.someday).toBe('heading-from-another-device');
  });

  it('searches Reference title and description by every whitespace-separated term', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', {
          title: 'Printer handbook',
          description: 'Default admin password',
          status: 'reference',
        }),
        makeTask('2', {
          title: 'Printer warranty',
          description: 'Renewal details',
          status: 'reference',
        }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: { ...state.listOptions, referenceGroupBy: 'none' },
    }));

    const view = renderListView('reference', 'Reference');
    fireEvent.change(view.getByRole('textbox', { name: /Search/ }), {
      target: { value: 'printer ADMIN' },
    });

    await waitFor(() => {
      expect(view.getByText('Printer handbook')).toBeInTheDocument();
      expect(view.queryByText('Printer warranty')).not.toBeInTheDocument();
    });
  });

  it('includes archived-project references only when requested and excludes tombstones', async () => {
    const batchMoveTasks = vi.fn(async () => ({ success: true }));
    const activeProject: Project = {
      id: 'project-active',
      title: 'Active project',
      status: 'active',
      color: '#2563eb',
      order: 0,
      tagIds: [],
      createdAt: now,
      updatedAt: now,
    };
    const archivedProject: Project = {
      ...activeProject,
      id: 'project-archived',
      title: 'Archived project',
      status: 'archived',
      cancelledAt: now,
    };
    const deletedProject: Project = {
      ...archivedProject,
      id: 'project-deleted',
      title: 'Deleted project',
      deletedAt: now,
    };
    useTaskStore.setState({
      _allProjects: [activeProject, archivedProject, deletedProject],
      _allTasks: [
        makeTask('active', { title: 'Active note', status: 'reference', projectId: activeProject.id, tags: ['#active'] }),
        makeTask('archived', { title: 'Historical note', status: 'reference', projectId: archivedProject.id, tags: ['#history'] }),
        makeTask('deleted-project', { title: 'Deleted project note', status: 'reference', projectId: deletedProject.id }),
        makeTask('deleted-task', { title: 'Deleted task note', status: 'reference', deletedAt: now }),
        makeTask('purged-task', { title: 'Purged task note', status: 'reference', purgedAt: now }),
      ],
      batchMoveTasks,
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listFilters: { ...state.listFilters, open: true },
      listOptions: { ...state.listOptions, referenceGroupBy: 'none' },
    }));

    const view = renderListView('reference', 'Reference');
    const includeArchived = view.getByRole('checkbox', { name: 'Include archived projects' });

    expect(includeArchived).not.toBeChecked();
    expect(view.getByText('Active note')).toBeInTheDocument();
    expect(view.queryByText('Historical note')).not.toBeInTheDocument();
    expect(view.queryByRole('button', { name: /^#history/ })).not.toBeInTheDocument();

    fireEvent.click(includeArchived);
    fireEvent.click(view.getByRole('button', { name: 'Contexts & tags' }));

    await waitFor(() => {
      expect(view.getByText('Historical note')).toBeInTheDocument();
      expect(view.getByRole('button', { name: /^#history/ })).toBeInTheDocument();
    });
    expect(view.queryByText('Deleted project note')).not.toBeInTheDocument();
    expect(view.queryByText('Deleted task note')).not.toBeInTheDocument();
    expect(view.queryByText('Purged task note')).not.toBeInTheDocument();

    fireEvent.click(view.getByRole('button', { name: 'Select' }));
    const activeRow = view.getByText('Active note').closest('[data-task-id]') as HTMLElement;
    const historicalRow = view.getByText('Historical note').closest('[data-task-id]') as HTMLElement;
    expect(within(activeRow).getByRole('checkbox', { name: 'Select task' })).not.toBeChecked();
    expect(within(historicalRow).queryByRole('checkbox', { name: 'Select task' })).not.toBeInTheDocument();
    expect(within(historicalRow).getByRole('button', { name: /Toggle task details/ })).not.toBeDisabled();

    fireEvent.click(view.getByRole('button', { name: 'Select All' }));
    expect(within(activeRow).getByRole('checkbox', { name: 'Select task' })).toBeChecked();
    fireEvent.change(view.getByRole('combobox', { name: 'Status' }), {
      target: { value: 'next' },
    });

    await waitFor(() => {
      expect(batchMoveTasks).toHaveBeenCalledWith(['active'], 'next');
    });
    expect(useTaskStore.getState()._allTasks.find((task) => task.id === 'archived')).toMatchObject({
      status: 'reference',
      projectId: archivedProject.id,
    });
    expect(useTaskStore.getState()._allProjects.find((project) => project.id === archivedProject.id)).toMatchObject({
      status: 'archived',
    });

    fireEvent.click(includeArchived);

    await waitFor(() => {
      expect(view.queryByText('Historical note')).not.toBeInTheDocument();
      expect(view.queryByRole('checkbox', { name: 'Select task' })).not.toBeInTheDocument();
    });
  });

  it('drops a selected Reference when its project becomes archived while the row stays visible', async () => {
    const activeProject: Project = {
      id: 'project-active',
      title: 'Active project',
      status: 'active',
      color: '#2563eb',
      order: 0,
      tagIds: [],
      createdAt: now,
      updatedAt: now,
    };
    useTaskStore.setState({
      _allProjects: [activeProject],
      _allTasks: [makeTask('reference', {
        title: 'Changing project note',
        status: 'reference',
        projectId: activeProject.id,
      })],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listFilters: { ...state.listFilters, open: true },
      listOptions: { ...state.listOptions, referenceGroupBy: 'none' },
    }));

    const view = renderListView('reference', 'Reference');
    fireEvent.click(view.getByRole('checkbox', { name: 'Include archived projects' }));
    fireEvent.click(view.getByRole('button', { name: 'Select' }));
    fireEvent.click(view.getByRole('checkbox', { name: 'Select task' }));
    expect(view.getByRole('combobox', { name: 'Status' })).toBeInTheDocument();

    act(() => {
      useTaskStore.setState({
        _allProjects: [{ ...activeProject, status: 'archived', updatedAt: new Date().toISOString() }],
        lastDataChangeAt: 2,
      });
    });

    await waitFor(() => {
      expect(view.getByText('Changing project note')).toBeInTheDocument();
      expect(view.queryByRole('checkbox', { name: 'Select task' })).not.toBeInTheDocument();
      expect(view.queryByRole('combobox', { name: 'Status' })).not.toBeInTheDocument();
    });
  });

  it('does not count criteria this view never applies as active filters', async () => {
    useTaskStore.setState({
      _allTasks: [makeTask('plain', { title: 'Unprioritized task' })],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listFilters: { criteria: { priority: ['high'] }, open: true },
    }));

    const view = renderListView('next', 'Next');


    await waitFor(() => expect(view.getByText('Unprioritized task')).toBeInTheDocument());
    expect(view.queryByText('No tasks match these filters.')).not.toBeInTheDocument();
    const summaryRow = view.getByText('1 task').parentElement as HTMLElement;
    expect(within(summaryRow).queryByText(/High/)).toBeNull();


    const chip = view.getByRole('button', { name: 'Remove filter: High' }).parentElement as HTMLElement;
    expect(chip.className).toContain('opacity-60');
    fireEvent.click(view.getByRole('button', { name: 'Remove filter: High' }));
    await waitFor(() => expect(useUiStore.getState().listFilters.criteria).not.toHaveProperty('priority'));
  });

  it('masks context criteria in Reference without clearing them or disabling tag filters', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('kept', {
          title: 'Tagged reference',
          status: 'reference',
          contexts: ['@blocked'],
          tags: ['#reading'],
        }),
        makeTask('filtered', {
          title: 'Other reference',
          status: 'reference',
          contexts: ['@other'],
          tags: ['#other'],
        }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listFilters: {
        criteria: {
          contexts: ['@missing'],
          excludedContexts: ['@blocked'],
          tags: ['#reading'],
        },
        open: true,
      },
      listOptions: { ...state.listOptions, referenceGroupBy: 'none' },
    }));

    const view = renderListView('reference', 'Reference');

    await waitFor(() => {
      expect(view.getByText('Tagged reference')).toBeInTheDocument();
      expect(view.queryByText('Other reference')).not.toBeInTheDocument();
    });
    expect(view.getByText('@missing')).toBeInTheDocument();
    expect(view.getByText('@blocked')).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'Contexts & tags' }));
    await waitFor(() => {
      expect(view.getByRole('button', { name: '#reading' })).toHaveAttribute('aria-pressed', 'true');
    });
    expect(useUiStore.getState().listFilters.criteria).toMatchObject({
      contexts: ['@missing'],
      excludedContexts: ['@blocked'],
      tags: ['#reading'],
    });
  });

  it('groups reference tasks by each tag when tag grouping is selected', () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Dual-tag reference', status: 'reference', tags: ['#alpha', '#beta'] }),
        makeTask('2', { title: 'Untagged reference', status: 'reference' }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        referenceGroupBy: 'tag',
      },
    }));

    const { getAllByText, queryByText } = renderListView('reference', 'Reference');

    expect(getAllByText('#alpha').length).toBeGreaterThanOrEqual(1);
    expect(getAllByText('#beta').length).toBeGreaterThanOrEqual(1);
    expect(queryByText('No tags')).toBeInTheDocument();
    expect(getAllByText('Dual-tag reference')).toHaveLength(2);
  });

  it('keeps each list grouping to its own view (#1063)', () => {
    useTaskStore.setState({
      _allTasks: [makeTask('1', { title: 'Inbox item', status: 'inbox', tags: ['#work'] })],
      lastDataChangeAt: 1,
    });

    const waiting = renderListView('waiting', 'Waiting');
    selectToolbarOption('Group', 'Tags', waiting);

    expect(useUiStore.getState().listOptions.waitingGroupBy).toBe('tag');
    expect(useUiStore.getState().listOptions.nextGroupBy).toBe('none');
    expect(useUiStore.getState().listOptions.focusGroupBy).toBe('none');
    waiting.unmount();

    const next = renderListView('next', 'Next');
    expect(next.getByRole('combobox', { name: 'Group' })).toHaveTextContent('No grouping');
  });

  // Contexts are tags in this fork: a stored legacy 'context' grouping shows the Tags grouping.
  it('groups reference tasks by context when context grouping is selected', () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Work reference', status: 'reference', tags: ['#work'] }),
        makeTask('2', { title: 'Home reference', status: 'reference', tags: ['#home'] }),
        makeTask('3', { title: 'Loose reference', status: 'reference' }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        referenceGroupBy: 'context',
      },
    }));

    const { getByRole, queryByText } = renderListView('reference', 'Reference');

    expect(getByRole('combobox', { name: 'Group' })).toHaveTextContent('Tags');
    expect(queryByText('#home')).toBeInTheDocument();
    expect(queryByText('#work')).toBeInTheDocument();
    expect(queryByText('No tags')).toBeInTheDocument();
  });

  it('persists collapsed reference groups by grouping mode', () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Work reference', status: 'reference', tags: ['#work'] }),
        makeTask('2', { title: 'Home reference', status: 'reference', tags: ['#home'] }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        referenceGroupBy: 'tag',
      },
    }));

    const firstRender = renderListView('reference', 'Reference');
    const workGroup = firstRender.getByRole('button', { name: /#work\s*1/i });

    fireEvent.click(workGroup);

    expect(firstRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'false');
    expect(firstRender.queryByText('Work reference')).not.toBeInTheDocument();
    expect(firstRender.getByText('Home reference')).toBeInTheDocument();

    const persisted = JSON.parse(window.localStorage.getItem(referenceViewStateStorageKey) ?? '{}') as {
      collapsedGroups?: Record<string, string[]>;
    };
    // Contexts are tags in this fork: the context grouping is the tag grouping.
    expect(persisted.collapsedGroups?.tag).toEqual(['tag:#work']);
    firstRender.unmount();

    const secondRender = renderListView('reference', 'Reference');
    expect(secondRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'false');
    expect(secondRender.queryByText('Work reference')).not.toBeInTheDocument();
    expect(secondRender.getByText('Home reference')).toBeInTheDocument();
  });


  it('expands the collapsed group holding a task sent here by global search', () => {
    window.localStorage.removeItem('mindwtr:view:list:done:v1');
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Work done', status: 'done', tags: ['#work'], completedAt: now }),
        makeTask('2', { title: 'Home done', status: 'done', tags: ['#home'], completedAt: now }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        doneGroupBy: 'context',
      },
    }));

    const view = renderListView('done', 'Done');
    fireEvent.click(view.getByRole('button', { name: /#work\s*1/i }));
    expect(view.queryByText('Work done')).not.toBeInTheDocument();

    act(() => {
      useTaskStore.setState({ highlightTaskId: '1' });
    });

    expect(view.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'true');
    expect(view.getByText('Work done')).toBeInTheDocument();
    window.localStorage.removeItem('mindwtr:view:list:done:v1');
  });

  it('collapses groups on any status list, not just Reference (#963)', () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Work next', status: 'next', tags: ['#work'] }),
        makeTask('2', { title: 'Home next', status: 'next', tags: ['#home'] }),
      ],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        nextGroupBy: 'tag',
      },
    }));

    const firstRender = renderListView('next', 'Next');
    fireEvent.click(firstRender.getByRole('button', { name: /#work\s*1/i }));

    expect(firstRender.getByRole('button', { name: /#work\s*1/i })).toHaveAttribute('aria-expanded', 'false');
    expect(firstRender.queryByText('Work next')).not.toBeInTheDocument();
    expect(firstRender.getByText('Home next')).toBeInTheDocument();


    const persisted = JSON.parse(window.localStorage.getItem('mindwtr:view:list:next:v1') ?? '{}') as {
      collapsedGroups?: Record<string, string[]>;
    };
    expect(persisted.collapsedGroups?.tag).toEqual(['tag:#work']);

    firstRender.unmount();
    const secondRender = renderListView('next', 'Next');
    expect(secondRender.queryByText('Work next')).not.toBeInTheDocument();
  });

  it('collapses expanded task details when page details are turned off', async () => {
    const expandedTask = makeTask('1', {
      title: 'Expanded task',
      description: 'Expanded task note',
    });
    useTaskStore.setState({
      _allTasks: [expandedTask],
      lastDataChangeAt: 1,
    });
    useUiStore.setState((state) => ({
      ...state,
      listOptions: {
        ...state.listOptions,
        showDetails: true,
      },
      expandedTaskIds: { '1': true },
    }));

    const { getByRole, queryByText } = renderListView();

    expect(queryByText('Expanded task note')).toBeInTheDocument();

    fireEvent.click(getByRole('button', { name: /^hide details$/i }));

    await waitFor(() => {
      expect(queryByText('Expanded task note')).not.toBeInTheDocument();
      expect(useUiStore.getState().listOptions.showDetails).toBe(false);
      expect(useUiStore.getState().expandedTaskIds).toEqual({});
    });
  });

  it('cycles a Filters panel chip to excluded and subtracts matching tasks (#982)', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Computer task', contexts: ['@computer'] }),
        makeTask('2', { title: 'Errand task', contexts: ['@errands'] }),
      ],
      lastDataChangeAt: 1,
    });

    const { queryByText } = renderListView();
    act(() => {
      useUiStore.getState().setListFilters({ open: true });
    });
    const panel = () => within(document.getElementById('list-filters-panel') as HTMLElement);

    fireEvent.click(panel().getByRole('button', { name: 'Contexts & tags' }));
    fireEvent.click(panel().getByRole('button', { name: /^@computer/ }));
    await waitFor(() => {
      expect(queryByText('Computer task')).toBeInTheDocument();
      expect(queryByText('Errand task')).not.toBeInTheDocument();
    });


    fireEvent.click(panel().getByRole('button', { name: /^@computer/ }));
    await waitFor(() => {
      expect(queryByText('Computer task')).not.toBeInTheDocument();
      expect(queryByText('Errand task')).toBeInTheDocument();
    });
    expect(useUiStore.getState().listFilters.criteria.excludedContexts).toEqual(['@computer']);
    expect(panel().getByRole('button', { name: '@computer (Excluded)' })).toHaveAttribute('aria-pressed', 'mixed');


    fireEvent.click(panel().getByRole('button', { name: '@computer (Excluded)' }));
    await waitFor(() => {
      expect(queryByText('Computer task')).toBeInTheDocument();
      expect(queryByText('Errand task')).toBeInTheDocument();
    });
    expect(useUiStore.getState().listFilters.criteria).not.toHaveProperty('excludedContexts');
  });

  it('offers a parent context filter and keeps it clearable after its task completes', async () => {
    const tasks = [
      makeTask('tool', { title: 'Tool task', contexts: ['@tools/excavator'] }),
      makeTask('home', { title: 'Home task', contexts: ['@home'] }),
    ];
    useTaskStore.setState({ _allTasks: tasks, lastDataChangeAt: 1 });
    const view = renderListView();
    act(() => useUiStore.getState().setListFilters({ open: true }));
    const panel = () => within(document.getElementById('list-filters-panel') as HTMLElement);
    fireEvent.click(panel().getByRole('button', { name: 'Contexts & tags' }));
    fireEvent.click(panel().getByRole('button', { name: /^@tools(?:\s|$)/ }));
    expect(view.getByText('Tool task')).toBeInTheDocument();
    expect(view.queryByText('Home task')).not.toBeInTheDocument();

    act(() => useTaskStore.setState({
      _allTasks: tasks.map((task) => task.id === 'tool' ? { ...task, status: 'done' as const } : task),
      lastDataChangeAt: 2,
    }));
    expect(panel().getByRole('button', { name: /^@tools(?:\s|$)/ })).toHaveAttribute('aria-pressed', 'true');
    expect(view.queryByText('Home task')).not.toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: /^@tools(?:\s|$)/ }));
    fireEvent.click(panel().getByRole('button', { name: /^@tools(?:\s|$)/ }));
    expect(useUiStore.getState().listFilters.criteria).not.toHaveProperty('contexts');
    expect(view.getByText('Home task')).toBeInTheDocument();
  });

  it('selects and clears all visible tasks from the shared list toolbar', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'First visible task' }),
        makeTask('2', { title: 'Second visible task' }),
      ],
      lastDataChangeAt: 1,
    });

    const { getAllByRole, getByRole } = renderListView();

    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Select All' }));

    await waitFor(() => {
      expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
        (checkbox as HTMLInputElement).checked
      ))).toEqual([true, true]);
    });

    fireEvent.click(getByRole('button', { name: 'Clear' }));

    expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
      (checkbox as HTMLInputElement).checked
    ))).toEqual([false, false]);
  });

  it('moves selected tasks to Trash immediately without a confirmation dialog', async () => {
    const batchDeleteTasks = vi.fn(async () => ({ success: true }));
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'First deletable task' }),
        makeTask('2', { title: 'Second deletable task' }),
      ],
      batchDeleteTasks,
      lastDataChangeAt: 1,
    });

    const { getByRole, queryByRole } = renderListView();

    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Select All' }));
    fireEvent.click(getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(batchDeleteTasks).toHaveBeenCalledWith(['1', '2']);
    });
    expect(queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('removes several picked tags from the selection and leaves untagged tasks alone', async () => {
    const batchUpdateTasks = vi.fn(async () => ({ success: true }));
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'First tagged task', tags: ['#ops', '#urgent', '#keep'] }),
        makeTask('2', { title: 'Second tagged task', tags: ['#urgent'] }),
        makeTask('3', { title: 'Untagged task', tags: ['#keep'] }),
      ],
      batchUpdateTasks,
      lastDataChangeAt: 1,
    });

    const { getByRole } = renderListView();

    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Select All' }));
    fireEvent.click(getByRole('button', { name: 'Remove tag' }));

    fireEvent.click(getByRole('button', { name: '#ops' }));
    fireEvent.click(getByRole('button', { name: '#urgent' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(batchUpdateTasks).toHaveBeenCalledWith([
        { id: '1', updates: { tags: ['#keep'] } },
        { id: '2', updates: { tags: [] } },
      ]);
    });
  });

  it('disables Remove tag when the selection carries no tags', async () => {
    useTaskStore.setState({
      _allTasks: [makeTask('1', { title: 'Plain task' })],
      lastDataChangeAt: 1,
    });

    const { getByRole } = renderListView();

    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Select All' }));

    await waitFor(() => {
      expect(getByRole('button', { name: 'Remove tag' })).toBeDisabled();
    });
  });

  it('selects a visible range with shift-click in selection mode', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'First range task' }),
        makeTask('2', { title: 'Second range task' }),
        makeTask('3', { title: 'Third range task' }),
        makeTask('4', { title: 'Fourth range task' }),
      ],
      lastDataChangeAt: 1,
    });

    const { getAllByRole, getByRole } = renderListView();

    fireEvent.click(getByRole('button', { name: 'Select' }));
    const checkboxes = getAllByRole('checkbox', { name: 'Select task' });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[2], { shiftKey: true });

    await waitFor(() => {
      expect(getAllByRole('checkbox', { name: 'Select task' }).map((checkbox) => (
        (checkbox as HTMLInputElement).checked
      ))).toEqual([true, true, true, false]);
    });
  });

  it('does not scroll back to the selected row after a background refresh', async () => {
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewMock,
    });

    useTaskStore.setState({
      _allTasks: [makeTask('1'), makeTask('2')],
      lastDataChangeAt: 1,
    });

    const { queryByText } = renderListView();

    await waitFor(() => {
      expect(queryByText('Task 2')).toBeInTheDocument();
    });

    scrollIntoViewMock.mockClear();

    act(() => {
      useTaskStore.setState({
        _allTasks: [makeTask('1'), makeTask('2'), makeTask('3')],
        lastDataChangeAt: 2,
      });
    });

    await waitFor(() => {
      expect(queryByText('Task 3')).toBeInTheDocument();
    });

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it('shows an error toast when loading archived tasks fails', () => {
    const showToast = vi.fn();

    reportArchivedTaskQueryFailure(new Error('disk read failed'), showToast, 'Kunde inte läsa in arkiverade uppgifter');


    expect(reportErrorMock).toHaveBeenCalledWith('Failed to load archived tasks', expect.any(Error));
    expect(showToast).toHaveBeenCalledWith('Kunde inte läsa in arkiverade uppgifter', 'error');
  });

  it('shows an error toast when a batch undo restore returns a failed result', async () => {
    const showToast = vi.fn();

    await restoreDeletedTasksWithFeedback(
      ['1', '2'],
      vi.fn()
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false, error: 'Task not found' }),
      showToast,
    );

    expect(reportErrorMock).toHaveBeenCalledWith('Failed to restore deleted tasks', expect.any(Error));
    expect(showToast).toHaveBeenCalledWith('Task not found', 'error');
  });

  it('does not show an error toast when batch undo restore succeeds', async () => {
    const showToast = vi.fn();

    await restoreDeletedTasksWithFeedback(
      ['1', '2'],
      vi.fn().mockResolvedValue({ success: true }),
      showToast,
    );

    expect(reportErrorMock).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('narrows the completed list when a context chip is selected in the panel', async () => {
    useTaskStore.setState({
      _allTasks: [
        makeTask('1', { title: 'Work done task', status: 'done', contexts: ['@work'] }),
        makeTask('2', { title: 'Home done task', status: 'done', contexts: ['@home'] }),
      ],
      lastDataChangeAt: 1,
    });

    const { getByRole, queryByText } = renderListView('done', 'Completed');

    expect(queryByText('Work done task')).toBeInTheDocument();
    expect(queryByText('Home done task')).toBeInTheDocument();

    fireEvent.click(getByRole('button', { name: 'Filters' }));
    const panel = document.getElementById('list-filters-panel');
    expect(panel).not.toBeNull();
    fireEvent.click(within(panel!).getByRole('button', { name: 'Contexts & tags' }));
    fireEvent.click(within(panel!).getByRole('button', { name: /@work/ }));

    await waitFor(() => {
      expect(queryByText('Work done task')).toBeInTheDocument();
      expect(queryByText('Home done task')).not.toBeInTheDocument();
    });
  });
});

describe('ListView in Focus mode', () => {
  beforeEach(() => {
    useTaskStore.setState(initialTaskState, true);
    useUiStore.setState(initialUiState, true);
    useTaskStore.setState({
      _allTasks: [
        makeTask('inbox-a', { title: 'Reply to Sam', status: 'inbox' }),
        makeTask('inbox-b', { title: 'Buy milk', status: 'inbox' }),
      ],
      _allProjects: [],
      _allAreas: [],
      settings: {},
      lastDataChangeAt: 1,
    });
  });

  const setFocusMode = (value: boolean) => act(() => useUiStore.getState().setFocusMode(value));

  it('keeps a filtered chip with Clear while a hidden search narrows the list (#1302)', () => {
    const view = renderListView('inbox', 'Inbox');
    fireEvent.change(view.getByRole('textbox', { name: 'Search...' }), { target: { value: 'milk' } });
    expect(view.queryByText('Reply to Sam')).not.toBeInTheDocument();

    setFocusMode(true);

    const chip = view.getByTestId('focus-mode-filter-chip');
    expect(chip).toHaveTextContent('milk');
    fireEvent.click(within(chip).getByRole('button', { name: /^Clear: / }));
    expect(view.getByText('Reply to Sam')).toBeInTheDocument();
    expect(view.queryByTestId('focus-mode-filter-chip')).not.toBeInTheDocument();

    setFocusMode(false);
    expect(view.getByRole('textbox', { name: 'Search...' })).toHaveValue('');
  });

  it('counts one task in Focus mode and lets the user clear a hidden area filter (#1302)', () => {
    useTaskStore.setState({
      _allAreas: [{ id: 'work', name: 'Work', color: '#2563eb', order: 0, createdAt: now, updatedAt: now }],
      _allTasks: [
        makeTask('inbox-a', { title: 'Reply to Sam', status: 'inbox', areaId: 'work' }),
        makeTask('inbox-b', { title: 'Buy milk', status: 'inbox' }),
      ],
      lastDataChangeAt: 2,
    });
    const view = renderListView('inbox', 'Inbox');
    fireEvent.click(view.getByRole('radio', { name: 'Work' }));
    expect(view.queryByText('Buy milk')).not.toBeInTheDocument();
    setFocusMode(true);
    expect(view.getByText('1 task')).toBeInTheDocument();
    expect(view.queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument();
    const chip = view.getByTestId('focus-mode-filter-chip');
    expect(chip).toHaveTextContent('Work');
    fireEvent.click(within(chip).getByRole('button', { name: /^Clear: / }));
    expect(view.getByText('Buy milk')).toBeInTheDocument();
    setFocusMode(false);
    expect(view.getByRole('radio', { name: 'All' })).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps j/k selection and opens the quick-add dialog from the a key (#1302)', () => {
    const quickAdd = vi.fn();
    window.addEventListener('mindwtr:quick-add', quickAdd);
    try {
      const view = renderListView('inbox', 'Inbox');
      setFocusMode(true);
      const selectedTaskId = () => view.container.querySelector<HTMLElement>('[data-task-selected]')?.dataset.taskId;
      const first = selectedTaskId();
      expect(first).toBeDefined();
      fireEvent.keyDown(window, { key: 'j' });
      expect(selectedTaskId()).toBeDefined();
      expect(selectedTaskId()).not.toBe(first);
      fireEvent.keyDown(window, { key: 'k' });
      expect(selectedTaskId()).toBe(first);
      fireEvent.keyDown(window, { key: 'a', code: 'KeyA' });
      expect(quickAdd).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('mindwtr:quick-add', quickAdd);
    }
  });
});
