import { describe, expect, it } from 'vitest';
import {
    buildReviewSuggestionUpdates,
    decorateReviewOverviewGroups,
    filterReviewSuggestions,
    getWeeklyReviewCalendar,
    getReviewExpansionControl,
    getReviewOverviewText,
    getWeeklyReviewLabels,
    getWeeklyReviewProjects,
    getWeeklyReviewRecapPage,
    planDailyReviewFollowUp,
    restoreReviewSession,
} from './review-views-model';
import type { Project, Task } from './types';


describe('review view models', () => {
    it('pages completed actions across group boundaries with full group counts', () => {
        const makeGroup = (id: string, count: number) => ({
            id, title: id, tasks: Array.from({ length: count }, (_, index) => ({ id: `${id}-${index}`, title: `${id} ${index}` })),
        });
        const groups = [makeGroup('first', 20), makeGroup('second', 27), makeGroup('third', 4)];
        const firstPage = getWeeklyReviewRecapPage(groups, 0);
        const secondPage = getWeeklyReviewRecapPage(groups, 1);
        const lastPage = getWeeklyReviewRecapPage(groups, 10);

        expect([firstPage.pageCount, secondPage.pageCount, lastPage.pageCount]).toEqual([3, 3, 3]);
        expect([...firstPage.groups, ...secondPage.groups, ...lastPage.groups].flatMap((group) => group.tasks))
            .toEqual(groups.flatMap((group) => group.tasks));
        expect(firstPage.groups.map(({ count, tasks }) => [count, tasks.length])).toEqual([[20, 20], [27, 4]]);
        expect(secondPage.groups.map(({ count, tasks }) => [count, tasks.length])).toEqual([[27, 23], [4, 1]]);
        expect(lastPage.page).toBe(2);
    });

    it('cycles the expansion: areas, then projects, then nothing', () => {
        const text = getReviewOverviewText((key) => key);
        const groups = [{ id: 'area:a', projectGroups: [{ id: 'project:p' }, { id: 'single:area:a' }] }] as never;
        const none = { areaIds: new Set<string>(), projectIds: new Set<string>() };
        expect(getReviewExpansionControl(groups, none, text).next).toEqual({ areaIds: ['area:a'], projectIds: [] });
        const areas = { areaIds: new Set(['area:a']), projectIds: new Set<string>() };
        expect(getReviewExpansionControl(groups, areas, text).next).toEqual({ areaIds: ['area:a'], projectIds: ['project:p', 'single:area:a'] });
        const all = { areaIds: new Set(['area:a']), projectIds: new Set(['project:p', 'single:area:a']) };
        expect(getReviewExpansionControl(groups, all, text)).toMatchObject({ allExpanded: true, next: { areaIds: [], projectIds: [] } });
        expect(getReviewExpansionControl([], none, text)).toMatchObject({ disabled: true, next: null });
    });

    it('resumes a paused review only within its week or day', () => {
        const now = new Date(2026, 8, 23, 10);

        const stored = JSON.stringify({ step: 'projects', startedAt: new Date(2026, 8, 20, 9).toISOString() });
        expect(restoreReviewSession('weekly', stored, { now })).toMatchObject({ resumed: true, session: { step: 'projects' } });
        expect(restoreReviewSession('weekly', stored, { now, weekStart: 'monday' })).toMatchObject({ resumed: false, session: { step: 'inbox' } });
        expect(restoreReviewSession('daily', stored, { now })).toEqual({ resumed: false, session: { step: 'today', startedAt: now.toISOString() } });
    });

    it('follows up a waiting item once, at the start of the review day', () => {
        const today = new Date(2026, 8, 23);
        const task = { id: 't', title: 'T', status: 'waiting', reviewAt: '2026-10-05' } as Task;
        expect(planDailyReviewFollowUp(task, today)).toEqual({ reviewAt: '2026-09-23' });
        expect(planDailyReviewFollowUp({ ...task, reviewAt: today.toISOString() }, today)).toBeNull();
    });

    it('keeps a date-only due date free of clock time', () => {
        const task = { id: 'due', title: 'Due', dueDate: '2026-09-23' } as Task;
        const labels = getWeeklyReviewLabels();
        const format = (_date: Date, pattern: string) => pattern;
        expect(getWeeklyReviewCalendar([], [{ task, date: new Date(2026, 8, 23), kind: 'due' }], labels, format).tasks[0].meta).toBe('Due · P');
    });

    it('does not claim a project lacks a next action from a due-only subset', () => {
        const groups = [{ areaId: 'area', taskCount: 1, projectCount: 1, needsActionCount: 1,
            projectGroups: [{ project: { id: 'project', title: 'Project' }, tasks: [{ id: 'due', status: 'someday' }], nextActionState: 'none' }] }] as never;
        const [area] = decorateReviewOverviewGroups(groups, {
            areaById: new Map([['area', { id: 'area', name: 'Area' } as never]]),
            text: getReviewOverviewText((key) => key), unassignedAreaColor: undefined, scope: 'due',
        });
        expect(area.summary).not.toContain('needs action');
        expect(area.projectGroups[0]).toMatchObject({ statusTone: null, summaryTone: 'secondary' });
        expect(area.projectGroups[0].summary).not.toContain('Needs Action');
    });

    it('applies only selected someday and archive suggestions for tasks', () => {
        const now = new Date('2026-09-23T14:00:00.000Z');
        const updates = buildReviewSuggestionUpdates([
            { id: 'a', action: 'someday', reason: '' },
            { id: 'b', action: 'archive', reason: '' },
            { id: 'project:p', action: 'archive', reason: '' },
            { id: 'c', action: 'keep', reason: '' },
            { id: 'd', action: 'someday', reason: '' },
        ], new Set(['a', 'b', 'project:p', 'c']), now);
        expect(updates).toEqual([
            { id: 'a', updates: { status: 'someday' } },
            { id: 'b', updates: { status: 'archived', completedAt: now.toISOString() } },
        ]);
    });

    it('keeps a suggestion title after its task leaves the stale bucket', () => {
        const [suggestion] = filterReviewSuggestions([{ id: 'task', action: 'someday', reason: 'old' }],
            [{ id: 'task', title: 'Fix bike' } as never]);
        expect(suggestion.title).toBe('Fix bike');
    });
});

describe('calendar commitments in project review', () => {
    it('shows the named last-known commitment without claiming a task Next Action or hiding review needs', () => {
        const project: Project = { id: 'p', title: 'Proposal', status: 'active', color: '#123456', order: 0, tagIds: [],
            createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
            calendarReference: { sourceId: 'feed', uid: 'meeting', sourceName: 'Work', title: 'Proposal meeting',
                start: '2026-11-19T14:00:00Z', end: '2026-11-19T15:00:00Z', allDay: false } };
        const labels = getWeeklyReviewLabels(key => key);
        const entry = { project, tasks: [], currentTasks: [], laterTasks: [], nextActionState: 'none' as const };
        const [row] = getWeeklyReviewProjects([entry], new Map(), labels);
        expect(row.badge.label).toContain('Proposal meeting');
        expect(row.badge.label).toContain('Last known event details');
        expect(row.badge.label).not.toContain(labels.hasNext);
        expect(row.nextActionState).toBe('none');
        expect(project.status).toBe('active');
        const [next] = getWeeklyReviewProjects([{ ...entry, nextActionState: 'next' }], new Map(), labels);
        expect(next.badge.label).toBe(labels.hasNext);
    });
});
