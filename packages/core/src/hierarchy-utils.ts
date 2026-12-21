import type { AppSettings, Project, Task } from './types';
import { getSavedTaxonomyTokens, normalizeTaxonomyToken } from './taxonomy-catalog';

export function matchesHierarchicalToken(filter: string, token: string): boolean {
    const normalizedFilter = filter.replace(/\/+$/, '');
    if (token === normalizedFilter) return true;
    return token.startsWith(`${normalizedFilter}/`);
}

export function normalizePrefixedToken(value: string, prefix: '@' | '#'): string {
    if (value.startsWith(prefix)) return value;
    return `${prefix}${value}`;
}

export type ContextOrTagMatchMode = 'all' | 'any';


export function taskMatchesContextOrTagSelection(
    task: Task,
    selectedTokens: readonly string[],
    mode: ContextOrTagMatchMode = 'all',
): boolean {
    const taskTokens = [...(task.contexts ?? []), ...(task.tags ?? [])];
    const matches = (selected: string) => taskTokens.some((token) => matchesHierarchicalToken(selected, token));
    return mode === 'any' ? selectedTokens.some(matches) : selectedTokens.every(matches);
}

export function universalTagChoices(tasks: readonly Task[], projects: readonly Project[], settings: AppSettings): string[] {
    const seen = new Map<string, string>();
    const add = (value: string, context = false) => {
        const token = normalizeTaxonomyToken(context ? 'context' : 'tag', value);
        if (token && !seen.has(token.toLowerCase())) seen.set(token.toLowerCase(), token);
    };
    for (const task of tasks) {
        if (task.deletedAt) continue;
        for (const token of task.contexts ?? []) add(token, true);
        for (const token of task.tags ?? []) add(token);
    }
    for (const project of projects) if (!project.deletedAt) for (const tag of project.tagIds ?? []) add(tag);
    for (const token of getSavedTaxonomyTokens(settings, 'context')) add(token, true);
    for (const token of getSavedTaxonomyTokens(settings, 'tag')) add(token);
    return [...seen.values()];
}
