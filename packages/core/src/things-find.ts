import { universalTagChoices } from './hierarchy-utils';
import { en } from './i18n/locales/en';
import { matchesProject, matchesTask, normalizeSearchText, parseSearchQuery } from './search';
import { tagResolver } from './tag-rules';
import { foldLatinDiacritics } from './task-similarity';
import { normalizeTaxonomyToken } from './taxonomy-catalog';
import { createThingsListContext, isTaskInThingsList, type ThingsList, type ThingsListContext } from './things-lists';
import { isTaskFinished } from './task-status';
import type { AppSettings, Area, Project, Section, Task } from './types';

export type ThingsFindEntry = {
    kind: 'list' | 'saved' | 'area' | 'project' | 'heading' | 'tag' | 'task' | 'search';
    id: string;
    title: string;
    subtitle: string;
};

export type ThingsFindInput = {
    query: string;
    tasks: readonly Task[];
    areas: readonly Area[];
    projects: readonly Project[];
    sections?: readonly Section[];
    settings?: AppSettings;
    limit?: number;
};

const lists = {
    inbox: en['nav.inbox'], today: en['quickDate.today'], upcoming: en['agenda.upcoming'],
    anytime: en['things.anytime'], someday: en['status.someday'], logbook: en['things.logbook'],
    waiting: en['nav.waiting'], reference: en['nav.reference'],
    trash: en['nav.trash'], projects: en['nav.projects'], settings: en['nav.settings'],
};

const TASK_LISTS = ['logbook', 'today', 'inbox', 'someday', 'waiting', 'upcoming', 'anytime', 'reference'] as const satisfies ThingsList[];

const searchable = (text: string) => /[\u0080-\uffff]/.test(text) ? foldLatinDiacritics(text) : normalizeSearchText(text);

function taskSubtitle(task: Task, context: ThingsListContext): string {
    const project = task.projectId && context.projectById.get(task.projectId);
    if (project && !project.deletedAt) return project.title;
    const list = TASK_LISTS.find((candidate) => isTaskInThingsList(task, candidate, context));
    return list ? lists[list] : '';
}

export function thingsQuickFind(input: ThingsFindInput, now: Date): ThingsFindEntry[] {
    const query = input.query.trim();
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 100))) || 100;
    const defaults: ThingsFindEntry[] = [
        ...Object.entries(lists).filter(([id]) => id !== 'reference').map(([id, title]) => ({ kind: 'list' as const, id, title, subtitle: en['taskEdit.tab.list'] })),
        ...(input.settings?.savedSearches ?? []).map((search) =>
            ({ kind: 'saved' as const, id: search.id, title: search.name, subtitle: en['search.savedSearches'] })),
    ];
    if (!query) return defaults.slice(0, limit);

    const needle = searchable(query);
    const buckets: ThingsFindEntry[][] = [[], [], [], []];
    const add = (kind: ThingsFindEntry['kind'], id: string, title: string, subtitle: string | (() => string)) => {
        let name = searchable(title);
        if (kind === 'tag') name = needle.startsWith('@') ? '@' + name.slice(1) : needle.startsWith('#') ? name : name.slice(1);
        const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3;
        if (rank === 3 && kind !== 'project' && kind !== 'task') return;
        if (buckets[rank].length >= limit - 1) return;
        buckets[rank].push({ kind, id, title, subtitle: typeof subtitle === 'string' ? subtitle : subtitle() });
    };
    for (const list of defaults) add(list.kind, list.id, list.title, list.subtitle);
    const areas = input.areas.filter(area => !area.deletedAt);
    const areaNames = new Map(areas.map(area => [area.id, area.name]));
    for (const area of areas) add('area', area.id, area.name, en['taskEdit.areaLabel']);

    const projects = input.projects.filter(project => !project.deletedAt && !project.purgedAt);
    const byId = new Map(projects.map(project => [project.id, project]));
    const clauses = parseSearchQuery(query).clauses.map(({ terms }) =>
        terms.map(term => ({ ...term, folded: searchable(term.value) })));
    for (const project of projects) {
        const matched = clauses.some(terms => terms.every(term => {
            const match = matchesProject(term, project, now);
            if (term.field || match !== term.negated) return match;
            return searchable(project.title).includes(term.folded) !== term.negated;
        }));
        if (!matched) continue;
        const area = project.areaId && areaNames.get(project.areaId);
        add('project', project.id, project.title, area || en['taskEdit.projectLabel']);
    }

    for (const section of input.sections ?? []) {
        const project = byId.get(section.projectId);
        if (project && !section.deletedAt) add('heading', section.id, section.title, project.title);
    }

    const deletedProjectIds = new Set(input.projects.filter(project => project.deletedAt || project.purgedAt).map(project => project.id));
    const tasks = input.tasks.filter(task => !task.deletedAt && !task.purgedAt
        && (isTaskFinished(task) || !task.projectId || !deletedProjectIds.has(task.projectId)));
    const settings = input.settings ?? {};
    const tags = new Set<string>();
    for (const token of universalTagChoices(tasks, projects, settings)) {
        const tag = normalizeTaxonomyToken('tag', token);
        const key = normalizeSearchText(tag);
        if (tags.has(key)) continue;
        tags.add(key);
        add('tag', tag, tag, en['things.tag']);
    }
    const tokenQuery = clauses.some(terms => terms.some(({ field }) =>
        field === 'tag' || field === 'tags' || field === 'context' || field === 'contexts'));
    const inherited = settings.tagRules?.length || projects.some(project => project.tagIds?.length);
    const resolve = tokenQuery && inherited ? tagResolver(projects, areas, settings) : null;
    const context = createThingsListContext(input.projects, now);
    const openFirst = [...tasks.filter(task => !isTaskFinished(task)), ...tasks.filter(task => isTaskFinished(task))];
    for (const task of openFirst) {
        if (buckets[3].length === limit - 1 && !searchable(task.title).includes(needle)) continue;
        const candidate = resolve ? { ...task, tags: resolve(task).tags } : task;
        const matched = clauses.some(terms => terms.every(term => {
            const match = matchesTask(term, candidate, byId, now);
            if (term.field || match !== term.negated) return match;
            const extra = searchable(task.title).includes(term.folded)
                || task.tags?.some(tag => searchable(tag).includes(term.folded))
                || task.contexts?.some(tag => searchable(tag).includes(term.folded));
            return Boolean(extra) !== term.negated;
        }));
        if (matched) add('task', task.id, task.title, () => taskSubtitle(task, context));
    }
    const results = buckets.flat().slice(0, limit - 1);
    results.push({ kind: 'search', id: query, title: en['things.fullSearch'], subtitle: query });
    return results;
}
