import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProjectTaskToolbarMenu } from './ProjectTaskToolbarMenu';
import { expectMenuArrowKeys } from '../../../test/menu-keyboard';

const renderMenu = (onToggleColumns = vi.fn()) => {
    render(
        <ProjectTaskToolbarMenu
            triggerLabel="More options: Tasks"
            columnsLabel="Columns"
            columnsLayout={false}
            showColumns
            onToggleColumns={onToggleColumns}
            completedLabel="Show completed"
            showCompletedTasks={false}
            completedTaskCount={3}
            showCompletedControl
            onToggleShowCompletedTasks={vi.fn()}
            addSectionLabel="Add section"
            showAddSection
            onAddSection={vi.fn()}
        />,
    );
};

describe('ProjectTaskToolbarMenu', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns focus to the trigger after an in-place action', () => {
        const onToggleColumns = vi.fn();
        renderMenu(onToggleColumns);
        const trigger = screen.getByRole('button', { name: 'More options: Tasks' });

        fireEvent.click(trigger);
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Columns' }));

        expect(onToggleColumns).toHaveBeenCalledTimes(1);
        expect(trigger).toHaveFocus();
    });

    it('steps through its items with arrow keys', () => {
        renderMenu();
        fireEvent.click(screen.getByRole('button', { name: 'More options: Tasks' }));
        expectMenuArrowKeys(screen.getByRole('menu'));
    });

});
