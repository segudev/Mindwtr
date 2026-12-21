import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { SectionNotesBlock } from './SectionNotesBlock';

const t = (key: string) => ({
    'common.more': 'More',
    'common.less': 'Less',
}[key] ?? key);

describe('SectionNotesBlock', () => {
    it('opens editing on double-click when active, and ignores read-only sections', () => {
        const onEditActive = vi.fn();
        const active = render(
            <SectionNotesBlock
                markdown="* Topic 1"
                readOnly={false}
                onEdit={onEditActive}
                t={t}
            />
        );
        fireEvent.doubleClick(active.container.querySelector('[data-section-notes-body]')!);
        expect(onEditActive).toHaveBeenCalledTimes(1);
        active.unmount();

        const onEditReadOnly = vi.fn();
        const readOnlyView = render(
            <SectionNotesBlock
                markdown="* Topic 1"
                readOnly
                onEdit={onEditReadOnly}
                t={t}
            />
        );
        fireEvent.doubleClick(readOnlyView.container.querySelector('[data-section-notes-body]')!);
        expect(onEditReadOnly).not.toHaveBeenCalled();
    });
});
