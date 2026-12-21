import { describe, expect, it } from 'vitest';
import { changeTagRules, mergeTagRules, setTagRule, tagResolver } from './tag-rules';
import { buildContextsTokenIndex, buildContextsViewModel } from './contexts-view-model';
import { universalTagChoices } from './hierarchy-utils';
import type { Area, Project, Task } from './types';

const areas = [{ id: 'a' }, { id: 'b' }] as Area[];
const projects = [{ id: 'p', areaId: 'a', tagIds: ['#Client'] }] as Project[];
const task = { id: 't', status: 'next', projectId: 'p', contexts: ['@home'], tags: ['#home', '#Editing', '#Client'] } as Task;
const work = setTagRule({}, 'area', 'a', ['Work']);
const settings = setTagRule(work, 'parent', 'Editing', ['Writing']);

describe('universal tags', () => {
    it('keeps context collisions and excludes deleted sources', () => {
        expect(universalTagChoices([task, { ...task, deletedAt: 'x', tags: ['#old'] }], projects, {}))
            .toEqual(['@home', '#home', '#Editing', '#Client']);
    });
    it('matches ancestors and inherited values once, returning editable originals', () => {
        const index = buildContextsTokenIndex([task], { projects, areas, settings });
        const model = buildContextsViewModel({ index, settings, selectedTokens: ['#Work', '#Writing'], matchMode: 'all', searchQuery: '' });
        expect(index.tokenCounts.get('#Client')).toBe(1);
        expect(model.tasks[0]).toBe(task);
        expect(task.tags).not.toContain('#Work');
    });
    it('recomputes membership on move, including standalone tasks', () => {
        const resolve = tagResolver(projects, areas, settings);
        expect(resolve({ areaId: 'a', tags: [] }).tags).toEqual(['#Work']);
        expect(resolve({ areaId: 'b', tags: [] }).tags).toEqual([]);
        expect(resolve({ projectId: 'p', areaId: 'b', tags: [] }).tags).toEqual(['#Client', '#Work']);
    });
    it('repairs references on rename, deletion and reparenting', () => {
        const renamed = changeTagRules(settings, '#Writing', '#Content');
        expect(tagResolver(projects, areas, renamed)(task).tags).toContain('#Content');
        const deleted = changeTagRules(renamed, '#Content', null);
        expect(tagResolver(projects, areas, deleted)(task).tags).not.toContain('#Content');
        expect(mergeTagRules(deleted.tagRules, renamed.tagRules)).toEqual(deleted.tagRules);
        expect(tagResolver(projects, areas, setTagRule(settings, 'parent', 'Editing', []))(task).tags).not.toContain('#Writing');
    });
    it('rejects cycles including slash ancestors and bounds concurrent cycles', () => {
        expect(() => setTagRule(settings, 'parent', 'Writing', ['Editing'])).toThrow();
        expect(() => setTagRule(settings, 'parent', 'Writing', ['Writing/Drafting'])).toThrow();
        const other = setTagRule({}, 'parent', 'Writing', ['Editing']);
        const tagRules = mergeTagRules(settings.tagRules, other.tagRules);
        expect(tagRules).toEqual(mergeTagRules(other.tagRules, settings.tagRules));
        expect(tagResolver([], [], { tagRules })({ tags: ['#Writing'] }).tags).toEqual(['#Writing', '#Editing']);
    });
});

it('preserves links through remote serialization and independent device edits', async () => {
    const { sanitizeAppDataForRemote } = await import('./sync-helpers');
    const { mergeSettingsForSync } = await import('./sync-merge-settings');
    const remote = sanitizeAppDataForRemote({ settings, tasks: [], projects: [], areas: [], sections: [] });
    const other = setTagRule({}, 'area', 'b', ['Personal']);
    const merged = mergeSettingsForSync(other, JSON.parse(JSON.stringify(remote.settings)));
    expect(merged.tagRules).toEqual(mergeTagRules(settings.tagRules, other.tagRules));
    expect(mergeSettingsForSync(merged, {}).tagRules).toEqual(merged.tagRules);
});
