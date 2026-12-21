import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { Task } from '@mindwtr/core';
import { useTaskStore } from '@mindwtr/core';

import { LanguageProvider } from '../../contexts/language-context';
import { TaskItemDisplay } from './TaskItemDisplay';

const initialTaskState = useTaskStore.getState();

const baseTask: Task = {
    id: 'task-1',
    title: 'Localized age',
    status: 'inbox',
    tags: [],
    contexts: [],
    createdAt: new Date(Date.now() - (15 * 24 * 60 * 60 * 1000)).toISOString(),
    updatedAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
};

describe('TaskItemDisplay', () => {
    beforeEach(() => {
        act(() => {
            useTaskStore.setState(initialTaskState, true);
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('opens a URL in a checklist item instead of toggling it, while row clicks still toggle (#1048)', () => {
        const onToggleChecklistItem = vi.fn();
        const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
        const { getByRole, getByText } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{
                        ...baseTask,
                        checklist: [
                            { id: 'c1', title: 'Read https://example.com/docs before standup', isCompleted: false },
                        ],
                    }}
                    language="en"
                    selectionMode={false}
                    isViewOpen
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                        onToggleChecklistItem,
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        const link = getByRole('link', { name: 'https://example.com/docs' });
        fireEvent.click(link);
        expect(openSpy).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
        expect(onToggleChecklistItem).not.toHaveBeenCalled();

        fireEvent.click(getByText(/before standup/));
        expect(onToggleChecklistItem).toHaveBeenCalledWith(0);

        openSpy.mockRestore();
    });

    type TaskItemDisplayActions = ComponentProps<typeof TaskItemDisplay>['actions'];

    const renderWithRename = (props: {
        onRenameTitle: NonNullable<TaskItemDisplayActions['onRenameTitle']>;
        onEdit?: TaskItemDisplayActions['onEdit'];
        renameRequestToken?: number;
    }) => (
        <LanguageProvider>
            <TaskItemDisplay
                task={baseTask}
                language="en"
                selectionMode={false}
                isViewOpen={false}
                actions={{
                    onToggleView: vi.fn(),
                    onEdit: props.onEdit ?? vi.fn(),
                    onRenameTitle: props.onRenameTitle,
                    onDelete: vi.fn(),
                    onDuplicate: vi.fn(),
                    onStatusChange: vi.fn(),
                    openAttachment: vi.fn(),
                }}
                visibleAttachments={[]}
                recurrenceRule=""
                recurrenceStrategy="strict"
                prioritiesEnabled={false}
                timeEstimatesEnabled={false}
                isStagnant={false}
                showQuickDone={false}
                readOnly={false}
                renameRequestToken={props.renameRequestToken ?? 0}
                t={(key: string) => key}
            />
        </LanguageProvider>
    );

    it('opens the full editor on double-click even when inline rename is available', () => {
        const onRenameTitle = vi.fn();
        const onEdit = vi.fn();
        const { getByText, queryByLabelText } = render(renderWithRename({ onRenameTitle, onEdit }));

        fireEvent.doubleClick(getByText('Localized age'));

        expect(onEdit).toHaveBeenCalled();
        expect(queryByLabelText('Rename task')).not.toBeInTheDocument();
        expect(onRenameTitle).not.toHaveBeenCalled();
    });

    it('renames the title in place on rename request and saves with Enter', () => {
        const onRenameTitle = vi.fn();
        const onEdit = vi.fn();
        const { rerender, getByLabelText, queryByLabelText } = render(
            renderWithRename({ onRenameTitle, onEdit, renameRequestToken: 0 })
        );

        rerender(renderWithRename({ onRenameTitle, onEdit, renameRequestToken: 1 }));

        const input = getByLabelText('Rename task') as HTMLInputElement;
        expect(input.value).toBe('Localized age');
        expect(onEdit).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { value: 'Renamed task' } });
        fireEvent.keyDown(input, { key: 'Enter' });

        expect(onRenameTitle).toHaveBeenCalledWith('Renamed task');
        expect(queryByLabelText('Rename task')).not.toBeInTheDocument();
    });

    it('cancels the inline rename with Escape without saving', () => {
        const onRenameTitle = vi.fn();
        const { rerender, getByLabelText, queryByLabelText } = render(
            renderWithRename({ onRenameTitle, renameRequestToken: 0 })
        );

        rerender(renderWithRename({ onRenameTitle, renameRequestToken: 1 }));
        const input = getByLabelText('Rename task') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'Discarded' } });
        fireEvent.keyDown(input, { key: 'Escape' });

        expect(onRenameTitle).not.toHaveBeenCalled();
        expect(queryByLabelText('Rename task')).not.toBeInTheDocument();
    });

    it('opens the full editor on double-click when inline rename is unavailable', () => {
        const onEdit = vi.fn();
        const { getByText } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={baseTask}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit,
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.doubleClick(getByText('Localized age'));

        expect(onEdit).toHaveBeenCalled();
    });

    it.each([
        ['waiting', 'Mark Done', 'done', 'Next'],
        ['someday', 'Next', 'next', 'Mark Done'],
    ] as const)('quick action on a %s task offers %s', (status, buttonName, expectedStatus, absentButton) => {
        const onStatusChange = vi.fn();
        const { getByRole, queryByRole, unmount } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{ ...baseTask, status }}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange,
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone
                    readOnly={false}
                    t={(key: string) => ({
                        'status.next': 'Next',
                        'status.done': 'Done',
                        'review.markDone': 'Mark Done',
                    }[key] ?? key)}
                />
            </LanguageProvider>
        );

        const quickAction = getByRole('button', { name: buttonName });
        expect(quickAction.hasAttribute('data-task-complete')).toBe(expectedStatus === 'done');
        fireEvent.click(quickAction);
        expect(onStatusChange).toHaveBeenCalledWith(expectedStatus);
        expect(queryByRole('button', { name: absentButton })).not.toBeInTheDocument();
        unmount();
    });

    it('copies the canonical task link without opening or selecting the row', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        const onRowClick = vi.fn();
        const onToggleView = vi.fn();
        const onToggleSelect = vi.fn();
        const onEdit = vi.fn();
        const { getByRole } = render(<div onClick={onRowClick}>
            <LanguageProvider><TaskItemDisplay
                task={{ ...baseTask, id: 'task /?&' }} language="en" selectionMode={false} isViewOpen={false}
                actions={{ onToggleView, onToggleSelect, onEdit, onDelete: vi.fn(),
                    onDuplicate: vi.fn(), onStatusChange: vi.fn(), openAttachment: vi.fn() }}
                visibleAttachments={[]} recurrenceRule="" recurrenceStrategy="strict"
                prioritiesEnabled={false} timeEstimatesEnabled={false} isStagnant={false}
                showQuickDone readOnly={false} t={(key) => key}
            /></LanguageProvider>
        </div>);
        const copyLink = getByRole('button', { name: 'Copy Mindwtr link' });
        copyLink.focus();
        expect(copyLink).toHaveFocus();
        fireEvent.pointerDown(copyLink);
        fireEvent.click(copyLink, { detail: 0 });
        await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith('mindwtr://open?task=task%20%2F%3F%26'));
        expect(onRowClick).not.toHaveBeenCalled();
        expect(onToggleSelect).not.toHaveBeenCalled();
        expect(onToggleView).not.toHaveBeenCalled();
        expect(onEdit).not.toHaveBeenCalled();
    });

    it('keeps a completed quick-control slot visibly checked without completing again', () => {
        const onStatusChange = vi.fn();
        const { getByRole, queryByRole } = render(<LanguageProvider><TaskItemDisplay
            task={{ ...baseTask, status: 'done' }} language="en" selectionMode={false} isViewOpen={false}
            actions={{ onToggleView: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(),
                onDuplicate: vi.fn(), onStatusChange, openAttachment: vi.fn() }}
            visibleAttachments={[]} recurrenceRule="" recurrenceStrategy="strict"
            prioritiesEnabled={false} timeEstimatesEnabled={false} isStagnant={false}
            showQuickDone readOnly t={(key) => key}
        /></LanguageProvider>);
        expect(getByRole('img', { name: 'status.done' })).toBeInTheDocument();
        expect(queryByRole('button', { name: 'Mark Done' })).not.toBeInTheDocument();
        expect(onStatusChange).not.toHaveBeenCalled();
    });


    it('lets the row status menu send a task to Reference', () => {
        const onStatusChange = vi.fn();
        const { getByRole } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{ ...baseTask, status: 'next' }}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange,
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByRole('combobox', { name: 'task.aria.status' }));
        const referenceOption = getByRole('option', { name: 'status.reference' });
        expect(referenceOption).toBeInTheDocument();
        fireEvent.click(referenceOption);
        expect(onStatusChange).toHaveBeenCalledWith('reference');
    });

    it('opens a URL in the collapsed description preview without toggling the row (#1425)', () => {
        const onToggleView = vi.fn();
        const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
        const { getByRole, getByText, container } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{ ...baseTask, description: 'See https://example.com/spec before the call' }}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView,
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByRole('link', { name: 'https://example.com/spec' }));
        expect(openSpy).toHaveBeenCalledWith('https://example.com/spec', '_blank', 'noopener,noreferrer');
        expect(onToggleView).not.toHaveBeenCalled();


        fireEvent.click(getByText(/before the call/));
        expect(onToggleView).not.toHaveBeenCalled();
        fireEvent.click(container.querySelector('[data-task-view-toggle]')!);
        expect(onToggleView).toHaveBeenCalledTimes(1);

        openSpy.mockRestore();
    });

    it('opens a bare www. address in the collapsed description preview, as the opened description does (#1425)', () => {
        const onToggleView = vi.fn();
        const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
        const { getByRole, getByText, container } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{ ...baseTask, description: 'www.google.com before the call' }}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView,
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByRole('link', { name: 'www.google.com' }));
        expect(openSpy).toHaveBeenCalledWith('http://www.google.com', '_blank', 'noopener,noreferrer');
        expect(onToggleView).not.toHaveBeenCalled();


        fireEvent.click(getByText(/before the call/));
        expect(onToggleView).not.toHaveBeenCalled();
        fireEvent.click(container.querySelector('[data-task-view-toggle]')!);
        expect(onToggleView).toHaveBeenCalledTimes(1);

        openSpy.mockRestore();
    });

    it('opens context and tag metadata tokens from task badges', () => {
        const onOpenContextToken = vi.fn();
        const taggedTask: Task = {
            ...baseTask,
            contexts: ['@desk'],
            tags: ['#admin'],
        };

        const { getByRole } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={taggedTask}
                    language="en"
                    selectionMode={false}
                    isViewOpen
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        onOpenContextToken,
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByRole('button', { name: 'Filter tasks: @desk' }));
        fireEvent.keyDown(getByRole('button', { name: 'Filter tasks: #admin' }), { key: 'Enter' });

        expect(onOpenContextToken).toHaveBeenNthCalledWith(1, '@desk');
        expect(onOpenContextToken).toHaveBeenNthCalledWith(2, '#admin');
    });

    it('opens external URL notes from expanded task details', () => {
        const open = vi.fn(() => ({}));
        vi.stubGlobal('open', open);

        const { getByRole } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={{
                        ...baseTask,
                        description: 'https://example.com',
                    }}
                    language="en"
                    selectionMode={false}
                    isViewOpen
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByRole('link', { name: 'https://example.com' }));

        expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
    });

    it('renders inline image attachment previews in expanded details', () => {
        const openAttachment = vi.fn();
        const imageAttachment = {
            id: 'attachment-1',
            kind: 'file' as const,
            title: 'Sunset',
            uri: 'file:///tmp/sunset.png',
            mimeType: 'image/png',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        };

        const { getByRole } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={baseTask}
                    language="en"
                    selectionMode={false}
                    isViewOpen
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment,
                    }}
                    visibleAttachments={[imageAttachment]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        expect(getByRole('img', { name: 'Sunset' })).toBeInTheDocument();

        fireEvent.click(getByRole('button', { name: 'Open: Sunset' }));

        expect(openAttachment).toHaveBeenCalledWith(imageAttachment);
    });

    it('renders a reference list with checkboxes that tick its entries, without a progress count (#1416)', () => {
        const onToggleChecklistItem = vi.fn();
        const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
        const referenceTask: Task = {
            ...baseTask,
            title: 'Reference checklist',
            status: 'reference',
            description: 'Existing description',
            checklist: [
                { id: 'item-1', title: '**Finished** [source](https://example.com)', isCompleted: true },
                { id: 'item-2', title: 'First line\nsecond line', isCompleted: false },
            ],
        };

        const { container, getByRole, getByText, queryByText } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={referenceTask}
                    language="en"
                    selectionMode={false}
                    isViewOpen
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                        onToggleChecklistItem,
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly={false}
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        expect(queryByText('1/2')).not.toBeInTheDocument();
        expect(getByText('Existing description')).toBeInTheDocument();
        const boxes = Array.from(container.querySelectorAll('[aria-pressed]'));
        expect(boxes.map((box) => box.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
        expect(container.querySelector('.line-through')?.textContent).toBe('Finished source');
        const sourceLink = getByRole('link', { name: 'source' });

        fireEvent.click(sourceLink);
        expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
        expect(onToggleChecklistItem).not.toHaveBeenCalled();
        fireEvent.click(boxes[1]);
        expect(onToggleChecklistItem).toHaveBeenCalledWith(1);
    });

    it('keeps the completion timestamp clickable on read-only done rows', () => {
        const onEditCompletedAt = vi.fn();
        const doneTask: Task = {
            ...baseTask,
            title: 'Finished task',
            status: 'done',
            completedAt: '2026-01-02T10:00:00.000Z',
        };

        const { getByLabelText } = render(
            <LanguageProvider>
                <TaskItemDisplay
                    task={doneTask}
                    language="en"
                    selectionMode={false}
                    isViewOpen={false}
                    actions={{
                        onToggleView: vi.fn(),
                        onEdit: vi.fn(),
                        onDelete: vi.fn(),
                        onDuplicate: vi.fn(),
                        onStatusChange: vi.fn(),
                        openAttachment: vi.fn(),
                        onEditCompletedAt,
                    }}
                    visibleAttachments={[]}
                    recurrenceRule=""
                    recurrenceStrategy="strict"
                    prioritiesEnabled={false}
                    timeEstimatesEnabled={false}
                    isStagnant={false}
                    showQuickDone={false}
                    readOnly
                    t={(key: string) => key}
                />
            </LanguageProvider>
        );

        fireEvent.click(getByLabelText('Edit completion time'));

        expect(onEditCompletedAt).toHaveBeenCalled();
    });

});
