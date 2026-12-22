import { changeTagRules } from '../tag-rules';
import { ensureDeviceId, getNextDataChangeAt, persist } from '../store-helpers';
import { planTaxonomyEffect, selectTaxonomyScope, taxonomyDestination,
    type TaxonomyAction, type TaxonomyKind } from '../taxonomy-policy';
import type { ProjectActionContext, TaxonomyActions } from './shared';
import { addSavedTaxonomyToken, normalizeTaxonomyToken } from '../taxonomy-catalog';
import { logInfo } from '../logger';

export const createTaxonomyActions = ({ set, get, debouncedSave, flushPendingSave }: ProjectActionContext): TaxonomyActions => {
    const run = async (kind: TaxonomyKind, action: TaxonomyAction, name: string, to: string | null) => {
        if (taxonomyDestination(kind, action, name, to) === undefined) {
            if (get().persistenceFailure) await get().persistSnapshot();
            await flushPendingSave();
            if (get().persistenceFailure) throw new Error(get().persistenceFailure!.message);
            return;
        }
        const changeAt = Date.now();
        const now = new Date().toISOString();
        set((state) => {
            const device = ensureDeviceId(state.settings);
            const scope = selectTaxonomyScope(kind, name, state._allTasks, state._allProjects, state.settings, action);
            const effect = planTaxonomyEffect(kind, action, name, to, scope, device.deviceId, now)!;
            const taskChanges = new Map(effect.tasks.map(({ before, after }) => [before, after]));
            const projectChanges = new Map(effect.projects.map(({ before, after }) => [before, after]));
            const tasks = state._allTasks.map((row) => taskChanges.get(row) ?? row);
            const projects = kind === 'tag'
                ? state._allProjects.map((row) => projectChanges.get(row) ?? row) : state._allProjects;
            const settings = { ...device.settings, ...(kind === 'tag' && action !== 'create' ? changeTagRules(device.settings, name, to) : {}), taxonomy: effect.catalogue!.after };
            persist(set, debouncedSave, state, { tasks,
                ...(kind === 'tag' ? { projects } : {}),
                settings });
            return { _allTasks: tasks, ...(kind === 'tag' ? { _allProjects: projects } : {}),
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings };
        });
        await flushPendingSave();
        if (get().persistenceFailure) throw new Error(get().persistenceFailure!.message);
        logInfo('Saved context or tag updated', { scope: 'store', category: 'storage', force: true,
            context: { releaseCheck: 'v1.3.7/saved-taxonomy', operation: action, taxonomyKind: kind, outcome: 'persisted' } });
    };
    const add = async (kind: TaxonomyKind, name: string) => {
        if (!get().settings.deviceId || get().isLoading) throw new Error('Load data before creating a saved value');
        const now = new Date().toISOString();
        set((state) => {
            const device = ensureDeviceId(state.settings);
            const settings = addSavedTaxonomyToken(device.settings, kind, name, device.deviceId, now);
            if (settings === state.settings && !state.persistenceFailure) return state;
            persist(set, debouncedSave, state, { settings });
            return { settings, lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
        });
        await flushPendingSave();
        if (get().persistenceFailure) throw new Error(get().persistenceFailure!.message);
        logInfo('Saved context or tag updated', { scope: 'store', category: 'storage', force: true,
            context: { releaseCheck: 'v1.3.7/saved-taxonomy', operation: 'create', taxonomyKind: kind, outcome: 'persisted' } });
    };
    return {
        // Contexts are tags in this fork: the context actions act on the tag of the same name.
        addContext: (name) => add('tag', name),
        addTag: (name) => add('tag', name),
        deleteTag: async (name) => run('tag', 'delete', name, null),
        renameTag: async (name, to) => run('tag', 'rename', name, to),
        deleteContext: async (name) => run('tag', 'delete', name, null),
        renameContext: async (name, to) => run('tag', 'rename', name, normalizeTaxonomyToken('tag', to) || to),
    };
};
