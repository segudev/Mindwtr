import type { AppSettings, Area, FilterCriteria, Project, Task } from './types';
import { normalizeTaxonomyToken } from './taxonomy-catalog';

// Keep links separate from the strict legacy catalog. Empty values are tombstones.
export type TagRule = { kind: 'area' | 'parent'; key: string; tags: string[]; rev: number };
const tag = (s: string) => normalizeTaxonomyToken('tag', s);
const key = (s: string) => tag(s).toLowerCase();
const identity = (r: TagRule) => r.kind + ':' + r.key;

export function mergeTagRules(...sources: (TagRule[] | undefined)[]): TagRule[] {
    const rows = new Map<string, TagRule>();
    for (const source of sources) {
        if (!Array.isArray(source)) continue;
        for (const row of source) {
            if (!row || !['area', 'parent'].includes(row.kind) || typeof row.key !== 'string' || !row.key
                || !Number.isSafeInteger(row.rev) || row.rev < 1 || !Array.isArray(row.tags)
                || row.tags.some(t => typeof t !== 'string' || !tag(t) || tag(t) !== t)
                || (row.kind === 'parent' && (row.tags.length > 1 || key(row.key) !== row.key))) continue;
            const prev = rows.get(identity(row));
            if (!prev || row.rev > prev.rev || (row.rev === prev.rev && JSON.stringify(row.tags) > JSON.stringify(prev.tags)))
                rows.set(identity(row), row);
        }
    }
    return [...rows.keys()].sort().map(id => rows.get(id)!);
}

export function setTagRule(settings: AppSettings, kind: TagRule['kind'], source: string, values: string[]) {
    const rows = mergeTagRules(settings.tagRules);
    const id = kind === 'area' ? source : key(source);
    const before = rows.find(r => r.kind === kind && r.key === id);
    const tags = [...new Map(values.map(t => [key(t), tag(t)])).values()].filter(Boolean);
    if (!id || (kind === 'parent' && (tags.length > 1 || (tags.length && tagParents(rows, tags[0]).some(t => key(t) === id)))))
        throw new Error('Invalid tag parent');
    return { tagRules: mergeTagRules(rows, [{ kind, key: id, tags, rev: (before?.rev ?? 0) + 1 }]) };
}

export function changeTagRules(settings: AppSettings, from: string, to: string | null): Partial<AppSettings> {
    if (!settings.tagRules) return {};
    let rows = mergeTagRules(settings.tagRules);
    for (const row of [...rows]) {
        const moved = row.kind === 'parent' && row.key === key(from) && (!to || key(to) !== row.key);
        const tags = row.tags.flatMap(t => key(t) !== key(from) ? [t] : to ? [tag(to)] : []);
        if (moved && to && !rows.some(r => r.kind === 'parent' && r.key === key(to) && r.tags.length))
            rows = setTagRule({ tagRules: rows }, 'parent', to, tags).tagRules;
        if (moved || row.tags.some(t => key(t) === key(from)))
            rows = mergeTagRules(rows, [{ ...row, tags: moved ? [] : tags, rev: row.rev + 1 }]);
    }
    return { tagRules: rows };
}

// Include slash ancestors and explicit parents. A visited set bounds concurrent cycles.
function expand(parents: Map<string, string>, token: string) {
    const result = new Map<string, string>();
    const pending = [token];
    while (pending.length) {
        const current = pending.pop()!;
        // Keep a token the normalizer rejects (too long) rather than dropping a direct tag.
        const id = key(current) || current;
        if (!id || result.has(id)) continue;
        result.set(id, current);
        const parent = parents.get(id);
        if (parent) pending.push(parent);
        const slash = current.lastIndexOf('/');
        if (slash > 1) pending.push(current.slice(0, slash));
    }
    return [...result.values()];
}

const parentMap = (rows: TagRule[]) => new Map(rows.filter(r => r.kind === 'parent' && r.tags.length).map(r => [r.key, r.tags[0]]));
export const tagParents = (rows: TagRule[], token: string) => expand(parentMap(mergeTagRules(rows)), token);

export function tagResolver(projects: readonly Project[], areas: readonly Pick<Area, 'id' | 'deletedAt'>[], settings: AppSettings) {
    const projectMap = new Map(projects.filter(p => !p.deletedAt).map(p => [p.id, p]));
    const live = new Set(areas.filter(a => !a.deletedAt).map(a => a.id));
    const rows = mergeTagRules(settings.tagRules);
    const byArea = new Map(rows.filter(r => r.kind === 'area').map(r => [r.key, r.tags]));
    const parents = parentMap(rows);
    const cache = new Map<string, string[]>();
    return (task: Pick<Task, 'projectId' | 'areaId' | 'tags'>) => {
        const project = task.projectId ? projectMap.get(task.projectId) : undefined;
        const area = project?.areaId || task.areaId;
        const areaTags = area && live.has(area) ? byArea.get(area) ?? [] : [];
        const projectTags = project?.tagIds ?? [];
        const own = new Map<string, string>();
        const effective = new Map<string, string>();
        for (const token of [...task.tags ?? [], ...projectTags, ...areaTags]) {
            if (!own.has(key(token) || token)) own.set(key(token) || token, token);
            if (!cache.has(token)) cache.set(token, expand(parents, token));
            for (const value of cache.get(token)!) if (!effective.has(key(value) || value)) effective.set(key(value) || value, value);
        }
        // tags: for matching (with ancestors). groupTags: direct and inherited only, so grouping lists a task once per label.
        return { areaTags, projectTags, groupTags: [...own.values()], tags: [...effective.values()] };
    };
}

/** Contexts are plain tags now: fold @home into #home, keeping the spelling of a tag already there. */
export function foldContextsIntoTags(tags: readonly string[] | undefined, contexts: readonly string[] | undefined): string[] {
    const out = [...(tags ?? [])];
    const seen = new Set(out.map((tag) => key(tag) || tag.toLowerCase()));
    for (const context of contexts ?? []) {
        const tag = normalizeTaxonomyToken('tag', context);
        if (!tag || seen.has(tag.toLowerCase())) continue;
        seen.add(tag.toLowerCase());
        out.push(tag);
    }
    return out;
}

/** Contexts are tags in this fork: folds context criteria into tag criteria, or null when there is nothing to fold. */
export const foldContextCriteria = (criteria: FilterCriteria): FilterCriteria | null => {
    if (!criteria.contexts?.length && !criteria.excludedContexts?.length && !criteria.contextMatchMode) return null;
    const { contexts, contextMatchMode, excludedContexts, ...rest } = criteria;
    const tags = foldContextsIntoTags(rest.tags, contexts);
    const excludedTags = foldContextsIntoTags(rest.excludedTags, excludedContexts);
    return {
        ...rest,
        ...(tags.length ? { tags } : {}),
        ...(excludedTags.length ? { excludedTags } : {}),
        ...(!rest.tagMatchMode && contextMatchMode ? { tagMatchMode: contextMatchMode } : {}),
    };
};
