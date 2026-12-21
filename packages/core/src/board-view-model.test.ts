import { describe, expect, it } from 'vitest';
import {
    applyBoardFilterEdit,
    BOARD_CARD_SWIPES,
    EMPTY_BOARD_FILTER_STATE,
    getBoardFilterOptions,
    getBoardCard,
    getBoardFilterSummary,
    planBoardDrop,
    toggleBoardDuePreset,
} from './board-view-model';
import type { Task } from './types';

describe('Board view model', () => {
    const t = (key: string) => ({
        'filters.label': 'Filters', 'common.search': 'Search', 'search.due.label': 'Due date', 'filters.datePreset.overdue': 'Overdue',
    }[key] ?? key);

    it('runs only the action on the opened swipe side', () => {
        expect(BOARD_CARD_SWIPES.left.actions).toEqual(['duplicate']);
        expect(BOARD_CARD_SWIPES.right.actions).toEqual(['trash']);
    });

    it('offers parent filter choices without assigning parent labels to tasks', () => {
        const task = { id: 'tool', status: 'next', contexts: ['@tools/excavator'], tags: ['#gear/heavy'] } as Task;
        const options = getBoardFilterOptions({
            tasks: [task], projects: [], areaFilter: { mode: 'all' }, areaById: new Map(), badges: new Map(), t,
        });
        expect(options.tokens).toEqual(['@tools', '@tools/excavator', '#gear', '#gear/heavy']);
        expect(task.contexts).toEqual(['@tools/excavator']);
    });

    it('toggles a due-date preset: sets it, replaces another, clears itself', () => {
        expect(toggleBoardDuePreset({}, 'overdue')).toEqual({ dueDateRange: { preset: 'overdue' } });
        expect(toggleBoardDuePreset({ dueDateRange: { preset: 'today' } }, 'overdue')).toEqual({ dueDateRange: { preset: 'overdue' } });
        expect(toggleBoardDuePreset({ dueDateRange: { preset: 'overdue' } }, 'overdue')).toEqual({});
    });

    it('counts every criterion, the due date and the search on the Filters button', () => {
        const summary = getBoardFilterSummary({
            criteria: { contexts: ['@a', '@b'], tags: ['#x'], projects: ['p1', 'p2'], excludedTags: ['#later'], dueDateRange: { preset: 'overdue' } },
            searchQuery: ' rent ',
            t,
        });
        expect(summary).toMatchObject({ activeCount: 8, filterLabel: 'Filters (8)', active: true, duePreset: 'overdue' });
        expect(summary.chips).toEqual([{ id: 'board-search', label: 'Search: rent' }, { id: 'board-due-date', label: 'Due date: Overdue' }]);
        expect(getBoardFilterSummary({ criteria: {}, searchQuery: '  ', t })).toMatchObject({ activeCount: 0, filterLabel: 'Filters', active: false });
    });

    it('plans a drop: a status change across columns, a reorder inside one, nothing when the card is already there', () => {
        const task = { id: 'b', status: 'next' as const };
        const columnIds = ['a', 'b', 'c'];
        expect(planBoardDrop({ task, status: 'waiting', columnIds: [] })).toEqual({ kind: 'status', taskId: 'b', status: 'waiting' });
        expect(planBoardDrop({ task, status: 'next', columnIds, afterId: null })).toEqual({ kind: 'reorder', status: 'next', orderedIds: ['b', 'a', 'c'], taskId: 'b' });
        expect(planBoardDrop({ task, status: 'next', columnIds, afterId: 'c' })).toEqual({ kind: 'reorder', status: 'next', orderedIds: ['a', 'c', 'b'], taskId: 'b' });
        expect(planBoardDrop({ task, status: 'next', columnIds, afterId: 'a' })).toBeNull();
        expect(planBoardDrop({ task, status: 'next', columnIds })).toBeNull();
        expect(planBoardDrop({ task, status: 'next', columnIds, afterId: 'missing' })).toBeNull();
        expect(planBoardDrop({ task: { id: 'r', status: 'reference' }, status: 'next', columnIds })).toBeNull();
    });

    it('shows a project badge in its area color, never the project placeholder', () => {
        const badges = new Map([['p', { title: 'Launch', color: '#2563eb' }], ['q', { title: 'Loose' }]]);
        const task = { id: 't', title: 'T', status: 'next', projectId: 'p', tags: [], contexts: [], createdAt: '', updatedAt: '' } as Task;
        expect(getBoardCard(task, { badges, timeEstimatesEnabled: true, t })).toMatchObject({ projectTitle: 'Launch', projectColor: '#2563eb', showMetaRow: true });
        expect(getBoardCard({ ...task, projectId: 'q' }, { badges, timeEstimatesEnabled: true, t })).toMatchObject({ projectTitle: 'Loose', projectColor: null });
        expect(getBoardCard({ ...task, projectId: undefined, timeEstimate: '2hr' }, { badges, timeEstimatesEnabled: false, t }).showMetaRow).toBe(false);
    });

    it('formats preset and custom time estimates with the Board language', () => {
        const task = { id: 't', title: 'T', status: 'next', tags: [], contexts: [], createdAt: '', updatedAt: '' } as Task;
        const units = (key: string) => ({
            'units.minutesShort': '{minutes} min.',
            'units.hoursShort': '{hours} h.',
            'units.hoursMinutesShort': '{hours} h. {minutes} min.',
        }[key] ?? key);
        const options = { badges: new Map(), timeEstimatesEnabled: true, t: units };
        expect(getBoardCard({ ...task, timeEstimate: '30min' }, options).timeEstimateLabel).toBe('30 min.');
        expect(getBoardCard({ ...task, timeEstimate: 'custom:45' }, options).timeEstimateLabel).toBe('45 min.');
    });

    it('keeps match modes on any until a second token of the kind is picked, and Clear empties everything', () => {
        let state = applyBoardFilterEdit(EMPTY_BOARD_FILTER_STATE, { type: 'setMatchMode', kind: 'context', value: 'all' });
        expect(state.contextMatchMode).toBe('any');
        state = applyBoardFilterEdit(state, { type: 'toggleToken', value: '@a' });
        state = applyBoardFilterEdit(state, { type: 'setMatchMode', kind: 'context', value: 'all' });
        expect(state).toMatchObject({ tokens: ['@a'], contextMatchMode: 'all' });
        state = applyBoardFilterEdit(state, { type: 'toggleToken', value: '@a' });
        expect(state).toMatchObject({ tokens: [], excludedTokens: ['@a'], contextMatchMode: 'any' });
        state = applyBoardFilterEdit({ ...state, searchQuery: 'x', duePreset: 'today' }, { type: 'clear' });
        expect(state).toEqual(EMPTY_BOARD_FILTER_STATE);
    });
});
