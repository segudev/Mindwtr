import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTaskStore } from '@mindwtr/core';

import { ListHeader } from './ListHeader';
import { expectMenuArrowKeys } from '../../../test/menu-keyboard';

const translations: Record<string, string> = {
    'bulk.select': 'Select',
    'common.tasks': 'tasks',
    'common.viewOptions': 'View options',
    'filters.label': 'Filters',
    'filters.priority': 'Priority',
    'focus.group.energy': 'Energy',
    'list.details': 'Details',
    'list.showDetails': 'Show details',
    'list.hideDetails': 'Hide details',
    'list.groupBy': 'Group',
    'list.groupByArea': 'Area',
    'list.groupByContext': 'Context',
    'list.groupByNone': 'No grouping',
    'list.groupByProject': 'Project',
    'people.title': 'People',
    'sort.created': 'Oldest',
    'sort.created-desc': 'Newest',
    'sort.default': 'Default',
    'sort.due': 'Due date',
    'sort.label': 'Sort',
    'sort.review': 'Review',
    'sort.start': 'Start date',
    'sort.timeEstimate': 'Time estimate',
    'sort.title': 'Title',
    'taskEdit.tagsLabel': 'Tags',
};

const t = (key: string) => translations[key] ?? key;

const setTimeEstimatesEnabled = (enabled: boolean) => {
    act(() => {
        useTaskStore.setState((state) => ({
            ...state,
            settings: { ...state.settings, features: { ...state.settings?.features, timeEstimates: enabled } },
        } as never));
    });
};

const setPrioritiesEnabled = (enabled: boolean) => {
    act(() => {
        useTaskStore.setState((state) => ({
            ...state,
            settings: { ...state.settings, features: { ...state.settings?.features, priorities: enabled } },
        } as never));
    });
};

describe('ListHeader', () => {
    afterEach(() => {
        setTimeEstimatesEnabled(true);
        setPrioritiesEnabled(true);
    });


    it('moves focus into the overflow menu and handles its arrow keys', () => {
        render(
            <ListHeader
                title="Someday"
                showNextCount={false}
                nextCount={0}
                taskCount={3}
                hasFilters={false}
                filterSummaryLabel=""
                filterSummarySuffix=""
                sortBy="default"
                onChangeSortBy={vi.fn()}
                selectionMode={false}
                onToggleSelection={vi.fn()}
                showListDetails={false}
                onToggleDetails={vi.fn()}
                onNewSomedaySection={vi.fn()}
                t={t}
            />
        );
        const trigger = screen.getByRole('button', { name: 'More options' });
        fireEvent.click(trigger);
        expectMenuArrowKeys(screen.getByRole('menu'));
        fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });
        expect(trigger).toHaveFocus();
    });

    it('renders a Filters toggle that reflects and drives the panel open state', () => {
        const onToggleFilters = vi.fn();
        render(
            <ListHeader
                title="Completed"
                showNextCount={false}
                nextCount={0}
                taskCount={3}
                hasFilters={false}
                filterSummaryLabel=""
                filterSummarySuffix=""
                sortBy="default"
                onChangeSortBy={vi.fn()}
                showGroupBy
                groupBy="none"
                onChangeGroupBy={vi.fn()}
                showFiltersButton
                filtersOpen={false}
                onToggleFilters={onToggleFilters}
                selectionMode={false}
                onToggleSelection={vi.fn()}
                showListDetails
                onToggleDetails={vi.fn()}
                t={t}
            />
        );

        const button = screen.getByRole('button', { name: 'Filters' });
        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(button).toHaveAttribute('aria-controls', 'list-filters-panel');

        fireEvent.click(button);
        expect(onToggleFilters).toHaveBeenCalledTimes(1);
    });
});
