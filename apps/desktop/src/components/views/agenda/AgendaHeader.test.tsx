import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgendaHeader } from './AgendaHeader';
import { selectToolbarOption } from '../../../test/toolbar-select';

const resolveText = (key: string, fallback: string) => {
    if (key === 'tags.title') return 'Tags';
    return fallback;
};

const t = (key: string) => resolveText(key, key);

const renderHeader = (overrides: Partial<Parameters<typeof AgendaHeader>[0]> = {}) => render(
    <AgendaHeader
        selectionMode={false}
        onToggleSelection={vi.fn()}
        filterCount={0}
        filtersOpen={false}
        nextActionsCount={3}
        nextGroupBy="none"
        focusSortBy="default"
        canToggleOtherSections
        collapseOtherSections
        onChangeGroupBy={vi.fn()}
        onChangeSortBy={vi.fn()}
        onToggleDetails={vi.fn()}
        onToggleFilters={vi.fn()}
        onToggleOtherSections={vi.fn()}
        resolveText={resolveText}
        showListDetails={false}
        t={t}
        {...overrides}
    />
);

describe('AgendaHeader', () => {
    it('offers tag as a Focus grouping option', () => {
        const onChangeGroupBy = vi.fn();
        renderHeader({ onChangeGroupBy });

        selectToolbarOption('Group', 'Tags');

        expect(onChangeGroupBy).toHaveBeenCalledWith('tag');
    });


});
