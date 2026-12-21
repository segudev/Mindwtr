import { endOfDay } from 'date-fns';
import { safeParseDate } from './date';
import { universalTagChoices } from './hierarchy-utils';
import { en } from './i18n/locales/en';
import { matchesProject, matchesTask, normalizeSearchText, parseSearchQuery } from './search';
import { tagResolver } from './tag-rules';
import { foldLatinDiacritics } from './task-similarity';
import { normalizeTaxonomyToken } from './taxonomy-catalog';
import type { AppSettings, Area, Project, Task } from './types';

export type ThingsFindEntry = {
    kind: 'list' | 'area' | 'project' | 'tag' | 'task' | 'search';
    id: string;
    title: string;
    subtitle: string;
};

export type ThingsFindInput = {
    query: string;
    tasks: readonly Task[];
    areas: readonly Area[];
    projects: readonly Project[];
    settings?: AppSettings;
    limit?: number;
};

const lists = {
    inbox: en['nav.inbox'], agenda: en['quickDate.today'], calendar: en['agenda.upcoming'],
    next: en['things.anytime'], someday: en['status.someday'], history: en['things.logbook'],
    trash: en['nav.trash'], projects: en['nav.projects'], waiting: en['status.waiting'],
    reference: en['nav.reference'], settings: en['nav.settings'],
};

const searchable = (text: string) => /[\u0080-\uffff]/.test(text) ? foldLatinDiacritics(text) : normalizeSearchText(text);

function taskSubtitle(task: Task, projects: Map<string, Project>, todayEnd: Date): string {
    const project = task.projectId && projects.get(task.projectId);
    if (project) return project.title;
    if (task.status === 'done' || task.status === 'archived') return lists.history;
    if (task.status === 'next' && task.startTime) {
        const start = safeParseDate(task.startTime);
        if (start && start > todayEnd) return lists.calendar;
    }
    return lists[task.status];
}

export function thingsQuickFind(input: ThingsFindInput, now: Date): ThingsFindEntry[] {
    const query = input.query.trim();
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 100))) || 100;
    const defaults = Object.entries(lists).map(([id, title]) =>
        ({ kind: 'list' as const, id, title, subtitle: en['taskEdit.tab.list'] }));
    if (!query) return defaults.slice(0, limit);

    const needle = searchable(query);
    const buckets: ThingsFindEntry[][] = [[], [], [], []];
    const add = (kind: ThingsFindEntry['kind'], id: string, title: string, subtitle: string) => {
        let name = searchable(title);
        if (kind === 'tag') name = needle.startsWith('@') ? '@' + name.slice(1) : needle.startsWith('#') ? name : name.slice(1);
        const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3;
        if (rank === 3 && kind !== 'project' && kind !== 'task') return;
        if (buckets[rank].length < limit - 1) buckets[rank].push({ kind, id, title, subtitle });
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

    const tasks = input.tasks.filter(task => !task.deletedAt && !task.purgedAt);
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
    const todayEnd = endOfDay(now);
    for (const task of tasks) {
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
        if (matched) add('task', task.id, task.title, taskSubtitle(task, byId, todayEnd));
    }
    const results = buckets.flat().slice(0, limit - 1);
    results.push({ kind: 'search', id: query, title: en['things.fullSearch'], subtitle: query });
    return results;
}
