import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTaskDraft, type Task } from '@mindwtr/core';

import { TaskItemEditor } from './TaskItemEditor';
import { LanguageProvider } from '../../contexts/language-context';

type EditorAi = Parameters<typeof TaskItemEditor>[0]['ai'];


const createAi = (overrides: Partial<EditorAi> = {}): EditorAi => ({
    aiEnabled: true,
    isAIWorking: false,
    aiClarifyResponse: null,
    clarifyArea: undefined,
    aiError: null,
    aiBreakdownSteps: null,
    copilotSuggestion: null,
    copilotContext: undefined,
    copilotEstimate: undefined,
    copilotTags: [],
    pendingCopilotParts: [],
    resetCopilotDraft: vi.fn(),
    resetAiState: vi.fn(),
    clearAiBreakdown: vi.fn(),
    clearAiClarify: vi.fn(),
    applyCopilotPart: vi.fn(),
    applyCopilotSuggestion: vi.fn(),
    addBreakdownStepsToChecklist: vi.fn(),
    selectClarifyOption: vi.fn(),
    applyClarifySuggestion: vi.fn(),
    applyClarifyArea: vi.fn(),
    handleAIClarify: vi.fn(async () => undefined),
    handleAIBreakdown: vi.fn(async () => undefined),
    ...overrides,
});

const baseTask: Task = {
    id: 'task-1',
    title: 'Reserve acupuncture',
    status: 'next',
    tags: [],
    contexts: [],
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
};

const translations: Record<string, string> = {
    'taskEdit.scheduling': 'Scheduling',
    'taskEdit.organization': 'Organization',
    'taskEdit.details': 'Details',
    'taskEdit.schedulingEmpty': 'No scheduling fields',
    'taskEdit.organizationEmpty': 'No organization fields',
    'taskEdit.detailsEmpty': 'No details fields',
    'areas.create': 'Create area',
    'areas.new': 'New area',
    'areas.search': 'Search areas',
    'areas.title': 'Areas',
    'common.none': 'None',
    'common.noMatches': 'No matches',
    'common.search': 'Search',
    'projects.addSection': 'Add section',
    'projects.create': 'Create project',
    'projects.new': 'New project',
    'projects.search': 'Search projects',
    'projects.title': 'Projects',
    'sections.search': 'Search sections',
    'taskEdit.areaLabel': 'Area',
    'taskEdit.locationLabel': 'Location',
    'taskEdit.noAreaOption': 'No Area',
    'taskEdit.noProjectOption': 'No Project',
    'taskEdit.noSectionOption': 'No Section',
    'taskEdit.sectionLabel': 'Section',
    'taskEdit.titleLabel': 'Task title',
    'task.destination': 'Destination',
    'taskEdit.editorLayoutHelpLabel': 'Editor layout help',
    'taskEdit.editorLayoutHelpText': 'You can customize which fields appear here in Settings -> GTD -> Task Editor Layout.',
    'task.aria.location': 'Location',
    'taskEdit.locationPlaceholder': 'Add location',
    'taskEdit.aiAssistant': 'AI assistant',
    'ai.working': 'Working...',
    'ai.breakdownTitle': 'Suggested steps',
    'ai.addSteps': 'Add steps',
    'ai.applySuggestion': 'Apply suggestion',
    'copilot.suggested': 'Suggested:',
    'copilot.applyHint': 'Click to apply',
    'copilot.applyAll': 'Apply all',
    'copilot.applied': 'Applied:',
    'common.delete': 'Delete',
    'common.save': 'Save',
    'common.cancel': 'Cancel',
    'viewSections.add': 'New section…',
    'viewSections.nameHint': 'Section name',
    'viewSections.namePlaceholder': 'Books to read',
    'viewSections.noSection': 'No section',
    'viewSections.somedaySection': 'Someday section',
    'status.done': 'Done',
    'status.next': 'Next',
    'status.waiting': 'Waiting',
    'status.someday': 'Someday',
    'reference.convertToAction': 'Convert to action',
    'common.notSet': 'Not set',
    'taskEdit.statusLabel': 'Status',
    'taskEdit.startDateLabel': 'Start Date',
    'taskEdit.dueDateLabel': 'Due Date',
    'taskEdit.reviewDateLabel': 'Review Date',
    'taskEdit.recurrenceLabel': 'Repeat',
    'taskEdit.priorityLabel': 'Priority',
    'priority.high': 'High',
    'task.dateIssue.startAfterDue': 'Starts after due date',
    'agenda.overdue': 'Overdue',
};

const t = (key: string) => translations[key] ?? key;


Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
});

const createDataTransfer = (types: string[], files: File[] = []) =>
    ({ types, files }) as unknown as DataTransfer;

const baseProps: Parameters<typeof TaskItemEditor>[0] = {
    t,
    draft: createTaskDraft(baseTask),
    setField: vi.fn(),
    autoFocusTitle: false,
    ai: createAi({ aiEnabled: false }),
    timeEstimatesEnabled: false,
    projects: [],
    sections: [],
    areas: [],
    somedaySections: [],
    onCreateProject: vi.fn().mockResolvedValue(null),
    onCreateArea: vi.fn().mockResolvedValue(null),
    onCreateSection: vi.fn().mockResolvedValue(null),
    onCreateSomedaySection: vi.fn().mockResolvedValue(null),
    organizerFields: [],
    basicFieldsBeforeOrganizers: [],
    basicFieldsAfterOrganizers: [],
    schedulingFields: ['recurrence'],
    organizationFields: ['contexts'],
    detailsFields: ['description'],
    sectionCounts: {
        scheduling: 0,
        organization: 0,
        details: 0,
    },
    sectionOpenDefaults: {
        basic: true,
        scheduling: false,
        organization: false,
        details: false,
    },
    renderField: (fieldId) => <div>{`field:${fieldId}`}</div>,
    language: 'en',
    inputContexts: [],
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
};

describe('TaskItemEditor', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('assigns a Someday section without changing project or project-section membership', () => {
        const setField = vi.fn();
        const somedayTask: Task = {
            ...baseTask,
            status: 'someday',
            projectId: 'project-1',
            sectionId: 'project-section-1',
            viewSectionIds: { waiting: 'waiting-heading' },
        };
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                draft={createTaskDraft(somedayTask)}
                setField={setField}
                somedaySections={[{ id: 'books', title: 'Books to read', order: 0 }]}
            />
        );

        fireEvent.change(getByRole('combobox', { name: 'Someday section' }), {
            target: { value: 'books' },
        });

        expect(setField).toHaveBeenCalledWith('viewSectionIds', {
            someday: 'books',
            waiting: 'waiting-heading',
        });
        expect(setField).not.toHaveBeenCalledWith('projectId', expect.anything());
        expect(setField).not.toHaveBeenCalledWith('sectionId', expect.anything());
    });

    it('creates and assigns a new Someday section from the assignment picker', async () => {
        const setField = vi.fn();
        const onCreateSomedaySection = vi.fn().mockResolvedValue('career');
        const somedayTask: Task = {
            ...baseTask,
            status: 'someday',
            viewSectionIds: { waiting: 'waiting-heading' },
        };
        const view = render(
            <LanguageProvider>
                <TaskItemEditor
                    {...baseProps}
                    draft={createTaskDraft(somedayTask)}
                    setField={setField}
                    onCreateSomedaySection={onCreateSomedaySection}
                />
            </LanguageProvider>
        );

        fireEvent.change(view.getByRole('combobox', { name: 'Someday section' }), {
            target: { value: '__new-someday-section__' },
        });
        fireEvent.change(view.getByPlaceholderText('Books to read'), {
            target: { value: 'Career ideas' },
        });
        fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: 'Save' }));

        await waitFor(() => {
            expect(onCreateSomedaySection).toHaveBeenCalledWith('Career ideas');
            expect(setField).toHaveBeenCalledWith('viewSectionIds', {
                someday: 'career',
                waiting: 'waiting-heading',
            });
        });
    });

    it('keeps manual section choices for the rest of the editing session', () => {
        const props = { ...baseProps, sectionCounts: { scheduling: 1, organization: 0, details: 0 } };
        const { getByRole, rerender } = render(<TaskItemEditor {...props} />);
        fireEvent.click(getByRole('button', { name: /^Scheduling/i }));
        rerender(<TaskItemEditor {...props} sectionCounts={{ scheduling: 2, organization: 1, details: 0 }} />);

        expect(getByRole('button', { name: /^Scheduling/i })).toHaveAttribute('aria-expanded', 'false');
        expect(getByRole('button', { name: /^Organization/i })).toHaveAttribute('aria-expanded', 'false');
    });

    it('calls the edit-mode delete action when provided', () => {
        const onDeleteTask = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                onDeleteTask={onDeleteTask}
            />
        );

        fireEvent.click(getByRole('button', { name: 'Delete' }));

        expect(onDeleteTask).toHaveBeenCalledTimes(1);
    });

    it('calls the title-row done action when provided', () => {
        const onMarkDone = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                onMarkDone={onMarkDone}
            />
        );

        const doneButton = getByRole('button', { name: 'Done' });
        expect(doneButton).toHaveAttribute('aria-pressed', 'false');
        expect(doneButton).toHaveClass('focus-visible:ring-2');
        expect(doneButton).not.toHaveClass('focus:ring-2');
        fireEvent.click(doneButton);

        expect(onMarkDone).toHaveBeenCalledTimes(1);
    });

    it('keeps the secondary Convert to action shortcut for Reference', () => {
        const setField = vi.fn();
        const referenceTask: Task = {
            ...baseTask,
            status: 'reference',
        };
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                draft={createTaskDraft(referenceTask)}
                setField={setField}
            />
        );

        fireEvent.click(getByRole('button', { name: 'Convert to action' }));

        expect(setField).toHaveBeenCalledWith('status', 'next');
    });

    it('requests a completion time when the title-row done action is right-clicked', () => {
        const onMarkDone = vi.fn();
        const onRequestBackdatedComplete = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                onMarkDone={onMarkDone}
                onRequestBackdatedComplete={onRequestBackdatedComplete}
            />
        );

        fireEvent.contextMenu(getByRole('button', { name: 'Done' }));

        expect(onRequestBackdatedComplete).toHaveBeenCalledTimes(1);
        expect(onMarkDone).not.toHaveBeenCalled();
    });

});

describe('TaskItemEditor AI panels', () => {
    it('lists breakdown steps and turns them into checklist items', () => {
        const addBreakdownStepsToChecklist = vi.fn();
        const clearAiBreakdown = vi.fn();
        const { getByText } = render(
            <TaskItemEditor
                {...baseProps}
                ai={createAi({
                    aiBreakdownSteps: ['Call the clinic', 'Book a slot'],
                    addBreakdownStepsToChecklist,
                    clearAiBreakdown,
                })}
            />
        );

        const panel = getByText('Suggested steps').parentElement!;
        expect(within(panel).getByText('1. Call the clinic')).toBeInTheDocument();
        expect(within(panel).getByText('2. Book a slot')).toBeInTheDocument();

        fireEvent.click(within(panel).getByRole('button', { name: 'Add steps' }));
        expect(addBreakdownStepsToChecklist).toHaveBeenCalledTimes(1);

        fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
        expect(clearAiBreakdown).toHaveBeenCalledTimes(1);
    });

    it('offers each clarify option and the suggested action', () => {
        const selectClarifyOption = vi.fn();
        const applyClarifySuggestion = vi.fn();
        const { getByText } = render(
            <TaskItemEditor
                {...baseProps}
                ai={createAi({
                    aiClarifyResponse: {
                        question: 'What does done look like?',
                        options: [
                            { label: 'Book it', action: 'Book the acupuncture slot' },
                            { label: 'Ask first', action: 'Ask about availability' },
                        ],
                        suggestedAction: { title: 'Book the acupuncture slot' },
                    },
                    selectClarifyOption,
                    applyClarifySuggestion,
                })}
            />
        );

        const panel = getByText('What does done look like?').parentElement!;

        fireEvent.click(within(panel).getByRole('button', { name: 'Ask first' }));
        expect(selectClarifyOption).toHaveBeenCalledWith('Ask about availability');

        fireEvent.click(within(panel).getByRole('button', { name: 'Apply suggestion' }));
        expect(applyClarifySuggestion).toHaveBeenCalledTimes(1);
    });

    it('applies one suggested part per chip, and the rest through apply all', () => {
        const applyCopilotPart = vi.fn();
        const applyCopilotSuggestion = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                timeEstimatesEnabled
                ai={createAi({
                    copilotSuggestion: { context: '@phone', timeEstimate: '15min', tags: ['#health'] },
                    pendingCopilotParts: [
                        { kind: 'context', value: '@phone' },
                        { kind: 'timeEstimate', value: '15min' },
                        { kind: 'tag', value: '#health' },
                    ],
                    applyCopilotPart,
                    applyCopilotSuggestion,
                })}
            />
        );

        fireEvent.click(getByRole('button', { name: '#health' }));
        expect(applyCopilotPart).toHaveBeenCalledTimes(1);
        expect(applyCopilotPart).toHaveBeenCalledWith({ kind: 'tag', value: '#health' });
        expect(applyCopilotSuggestion).not.toHaveBeenCalled();

        fireEvent.click(getByRole('button', { name: 'Apply all' }));
        expect(applyCopilotSuggestion).toHaveBeenCalledTimes(1);
    });

    it('shows the AI error text when a request fails', () => {
        const { getByText } = render(
            <TaskItemEditor {...baseProps} ai={createAi({ aiError: 'Rate limited by the provider' })} />
        );

        expect(getByText('Rate limited by the provider')).toBeInTheDocument();
    });
});

describe('TaskItemEditor file drop', () => {
    it('ignores a task drag (non-Files dataTransfer types) so calendar/sidebar dragging still works', () => {
        const onFilesDropped = vi.fn();
        const { container } = render(<TaskItemEditor {...baseProps} onFilesDropped={onFilesDropped} />);
        const form = container.querySelector('form')!;

        const dataTransfer = createDataTransfer(['application/x-mindwtr-task']);
        fireEvent.dragOver(form, { dataTransfer });
        fireEvent.drop(form, { dataTransfer });

        expect(onFilesDropped).not.toHaveBeenCalled();
    });

    it('attaches OS files dropped anywhere on the editor', () => {
        const onFilesDropped = vi.fn();
        const file = new File(['hi'], 'a.txt');
        const { container } = render(<TaskItemEditor {...baseProps} onFilesDropped={onFilesDropped} />);
        const form = container.querySelector('form')!;

        const dataTransfer = createDataTransfer(['Files'], [file]);
        fireEvent.dragOver(form, { dataTransfer });
        fireEvent.drop(form, { dataTransfer });

        expect(onFilesDropped).toHaveBeenCalledWith([file]);
    });

});

describe('TaskItemEditor two-column resizing and flexible field sections (#1635)', () => {
    it('renders a resizable column divider in two-column modal mode and persists keyboard and reset changes', () => {
        window.localStorage.clear();
        const { getByTestId, unmount } = render(
            <TaskItemEditor
                {...baseProps}
                isModalEditor
                basicFieldsBeforeOrganizers={['status']}
                detailsFields={['description']}
                sectionOpenDefaults={{ basic: true, scheduling: false, organization: false, details: true }}
            />
        );

        const divider = getByTestId('task-editor-column-divider');
        expect(divider).toHaveAttribute('role', 'separator');
        expect(divider).toHaveAttribute('aria-valuenow', '380');

        fireEvent.keyDown(divider, { key: 'ArrowLeft' });
        expect(divider).toHaveAttribute('aria-valuenow', '404');
        expect(window.localStorage.getItem('mindwtr:desktop:taskEditorRightColumnWidth:v1')).toBe('404');

        fireEvent.keyDown(divider, { key: 'ArrowRight' });
        expect(divider).toHaveAttribute('aria-valuenow', '380');

        fireEvent.keyDown(divider, { key: 'ArrowLeft', shiftKey: true });
        expect(divider).toHaveAttribute('aria-valuenow', '428');

        unmount();

        const second = render(
            <TaskItemEditor
                {...baseProps}
                isModalEditor
                basicFieldsBeforeOrganizers={['status']}
                detailsFields={['description']}
                sectionOpenDefaults={{ basic: true, scheduling: false, organization: false, details: true }}
            />
        );
        const restoredDivider = second.getByTestId('task-editor-column-divider');
        expect(restoredDivider).toHaveAttribute('aria-valuenow', '428');

        fireEvent.doubleClick(restoredDivider);
        expect(restoredDivider).toHaveAttribute('aria-valuenow', '380');
        expect(window.localStorage.getItem('mindwtr:desktop:taskEditorRightColumnWidth:v1')).toBeNull();
    });

    it('renders status, destination, and project section when assigned to non-basic sections', () => {
        const projectTask: Task = {
            ...baseTask,
            projectId: 'proj-1',
            sectionId: 'sec-1',
        };
        const onCancel = vi.fn();
        const { getByRole, getByPlaceholderText } = render(
            <TaskItemEditor
                {...baseProps}
                onCancel={onCancel}
                isModalEditor
                draft={createTaskDraft(projectTask)}
                projects={[{
                    id: 'proj-1',
                    title: 'Alpha',
                    status: 'active',
                    color: '#3b82f6',
                    order: 0,
                    tagIds: [],
                    createdAt: '2026-03-01T00:00:00.000Z',
                    updatedAt: '2026-03-01T00:00:00.000Z',
                }]}
                sections={[{
                    id: 'sec-1',
                    projectId: 'proj-1',
                    title: 'Phase 1',
                    order: 0,
                    createdAt: '2026-03-01T00:00:00.000Z',
                    updatedAt: '2026-03-01T00:00:00.000Z',
                }]}
                detailsFields={['status', 'project', 'section']}
                organizationFields={['tags']}
                sectionOpenDefaults={{ basic: true, scheduling: false, organization: true, details: true }}
            />
        );

        expect(getByRole('button', { name: /^Status/ })).toBeInTheDocument();
        expect(getByRole('button', { name: 'Destination' })).toBeInTheDocument();
        const sectionTrigger = getByRole('button', { name: 'Section' });
        expect(sectionTrigger).toHaveTextContent('Phase 1');
        fireEvent.click(sectionTrigger);
        fireEvent.keyDown(getByPlaceholderText('Search sections'), { key: 'Escape' });
        expect(onCancel).not.toHaveBeenCalled();
        expect(sectionTrigger).toHaveFocus();
    });

    it('gives the Destination row the same hover and keyboard focus ring as popover rows (#1302)', () => {
        const { getByRole } = render(
            <TaskItemEditor {...baseProps} basicFieldsBeforeOrganizers={['status']} organizerFields={['project']} />
        );

        const destinationRow = getByRole('button', { name: 'Destination' }).closest('[data-field-row]');
        const statusRow = getByRole('button', { name: /^Status/ });
        expect(destinationRow).not.toBeNull();
        for (const name of ['hover:bg-muted/50', 'cursor-pointer']) expect(destinationRow).toHaveClass(name);
        expect(destinationRow!.className).toMatch(/has-\[:focus-visible\]:ring-2/);
        expect(statusRow).toHaveClass('hover:bg-muted/50', 'focus-visible:ring-2');
    });

    it('opens one popover per row and Escape closes only that layer (#1302)', () => {
        const onCancel = vi.fn();
        const { getByRole, queryByRole, queryByText } = render(
            <TaskItemEditor
                {...baseProps}
                onCancel={onCancel}
                basicFieldsBeforeOrganizers={['status', 'dueDate']}
            />
        );

        const due = getByRole('button', { name: /^Due Date/ });
        expect(due).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(due);
        const popover = getByRole('dialog', { name: 'Due Date' });
        expect(within(popover).getByText('field:dueDate')).toBeInTheDocument();
        expect(due).toHaveAttribute('aria-expanded', 'true');

        fireEvent.keyDown(popover, { key: 'Escape' });
        expect(queryByRole('dialog', { name: 'Due Date' })).not.toBeInTheDocument();
        expect(queryByText('field:dueDate')).not.toBeInTheDocument();
        expect(onCancel).not.toHaveBeenCalled();
        expect(due).toHaveFocus();
    });

    it('blurs the focused popover field before closing so its pending text commits (#1302)', () => {
        const onBlur = vi.fn();
        const { getByRole, getByLabelText, queryByRole } = render(
            <TaskItemEditor
                {...baseProps}
                basicFieldsBeforeOrganizers={['dueDate']}
                renderField={(fieldId) => <input aria-label={`input:${fieldId}`} onBlur={onBlur} />}
            />
        );

        fireEvent.click(getByRole('button', { name: /^Due Date/ }));
        const input = getByLabelText('input:dueDate');
        expect(input).toHaveFocus();
        fireEvent.pointerDown(document.body);
        expect(onBlur).toHaveBeenCalledTimes(1);
        expect(queryByRole('dialog', { name: 'Due Date' })).not.toBeInTheDocument();
    });

});

describe('TaskItemEditor Status buttons when the row has room (#1302)', () => {
    const widths = { row: 0, labeled: 600, labeledStacked: 450, compact: 300, stacked: 250 };
    let resizeCallbacks: Array<() => void> = [];

    beforeEach(() => {
        widths.row = 0;
        resizeCallbacks = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) {
                resizeCallbacks.push(callback);
            }
            observe() {}
            disconnect() {}
        });
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const tier = this.getAttribute('data-fit-measure');
            const tierWidth = [widths.labeled, widths.labeledStacked, widths.compact, widths.stacked][Number(tier)];
            const width = tier !== null ? tierWidth : this.hasAttribute('data-fit-row') ? widths.row : 0;
            return { width, height: 36, top: 0, left: 0, right: width, bottom: 36, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        });
        return () => {
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
        };
    });

    it('sets the status with one click and colors the selected button with its status color', () => {
        widths.row = 800;
        const setField = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor {...baseProps} setField={setField} basicFieldsBeforeOrganizers={['status']} />
        );
        const group = getByRole('group', { name: 'task.aria.status' });

        const next = within(group).getByRole('button', { name: 'Next' });
        expect(next).toHaveAttribute('aria-pressed', 'true');
        expect(next).toHaveClass('text-[hsl(var(--status-next))]', 'border-[hsl(var(--status-next))]');
        expect(next).not.toHaveClass('bg-primary');
        expect(within(group).getByRole('button', { name: 'Waiting' })).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(within(group).getByRole('button', { name: 'Waiting' }));
        expect(setField).toHaveBeenCalledWith('status', 'waiting');
    });

    it('keeps one tab stop on the selected status and moves focus with arrow keys', () => {
        widths.row = 800;
        const { getByRole } = render(
            <TaskItemEditor {...baseProps} basicFieldsBeforeOrganizers={['status']} />
        );
        const group = getByRole('group', { name: 'task.aria.status' });
        const buttons = within(group).getAllByRole('button');

        expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([within(group).getByRole('button', { name: 'Next' })]);
        buttons[1].focus();
        fireEvent.keyDown(buttons[1], { key: 'ArrowRight' });
        expect(buttons[2]).toHaveFocus();
        fireEvent.keyDown(buttons[2], { key: 'Home' });
        expect(buttons[0]).toHaveFocus();
    });

    it('sets the status with one click in the compact buttons and keeps right-click Done for the date', () => {
        widths.row = 400;
        const setField = vi.fn();
        const onRequestBackdatedComplete = vi.fn();
        const { getByRole } = render(
            <TaskItemEditor
                {...baseProps}
                setField={setField}
                onRequestBackdatedComplete={onRequestBackdatedComplete}
                basicFieldsBeforeOrganizers={['status']}
            />
        );
        const group = getByRole('group', { name: 'task.aria.status' });

        fireEvent.click(within(group).getByRole('button', { name: 'Waiting' }));
        expect(setField).toHaveBeenCalledWith('status', 'waiting');
        fireEvent.contextMenu(within(group).getByRole('button', { name: 'Done' }));
        expect(onRequestBackdatedComplete).toHaveBeenCalledTimes(1);
    });

});
