import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveAreaFilterSelection } from './area-filter';
import { loadTranslations } from './i18n/i18n-loader';
import { loadInboxViewFixture, seedInboxStore } from './inbox-view-model.replay';
import { buildStatusListModel, selectStatusListTasks } from './menu-views-model';
import { flushPendingSave, resetForTests, useTaskStore } from './store';
import type { AppSettings } from './types';

const fixture = loadInboxViewFixture();

describe('Inbox view model: React Native parity', () => {
    const originalTz = process.env.TZ;
    let t: (key: string) => string = (key) => key;
    beforeAll(async () => {
        process.env.TZ = fixture.timeZone;
        const english = await loadTranslations('en');
        t = (key) => english[key] ?? key;
    });
    afterAll(() => {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });
    afterEach(async () => {
        vi.useRealTimers();
        await flushPendingSave();
        resetForTests();
    });

    it('drops Time estimate from the sort sheet while that feature is off, and reads a stored time sort as default', async () => {
        const writes: unknown[] = [];
        await seedInboxStore(fixture, { settings: 'base' }, writes);
        const settings: AppSettings = { taskSortBy: 'timeEstimate', features: { timeEstimates: false } };
        const state = useTaskStore.getState();
        const tasks = selectStatusListTasks({
            kind: 'inbox', tasks: state.tasks, projects: state.projects, allProjects: state._allProjects,
            resolvedAreaFilter: resolveAreaFilterSelection(state.settings.filters, state.areas), areaById: new Map(),
        });
        const model = buildStatusListModel({
            kind: 'inbox', tasks, projects: state.projects, areas: state.areas, settings,
            groupBy: 'none', criteria: {}, searchQuery: '', collapsedGroupIds: new Set(), t,
        });
        expect(model.sortBy).toBe('default');
        expect(model.sortOptions.map((option) => option.value)).not.toContain('timeEstimate');
        expect(model.sortOptions.find((option) => option.selected)?.value).toBe('default');
    });
});
