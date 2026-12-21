import { isSelectableProjectForTaskAssignment } from './project-utils';
import { getRecentTaskTokens } from './task-token-usage';
import type { Project, Task } from './types';

export type CaptureSuggestion = { kind: 'project'; label: string; id: string } | { kind: 'token'; label: string };
export type CaptureTrigger = { start: number; end: number; marker: '@' | '#' | '+'; query: string };

export function captureAutocompleteTrigger(text: string, caret: number): CaptureTrigger | null {
    const before = text.slice(0, caret);
    const match = /(?:^|\s)([@+#])(?:"((?:\\.|[^"\\])*)|([^\s"@+#]*))$/u.exec(before);
    if (!match) return null;
    const marker = match[1];
    if (marker !== '@' && marker !== '#' && marker !== '+') return null;
    const start = before.length - match[0].trimStart().length;
    let end = caret;
    if (match[2] !== undefined) {
        while (end < text.length) {
            if (text[end] === '\\') { end += 2; continue; }
            if (text[end++] === '"') break;
        }
    } else {
        while (end < text.length && !/\s/u.test(text[end])) end += 1;
    }
    return { start, end: Math.min(end, text.length), marker,
        query: (match[2] ?? match[3]).replace(/\\(["\\])/g, '$1') };
}

export function getRecentTokenOrder(tasks: readonly Task[], kind: 'context' | 'tag'): string[] {
    return getRecentTaskTokens(
        tasks,
        (task) => (kind === 'tag' ? task.tags : task.contexts),
        500,
    );
}

export function getRecentProjectOrder(tasks: readonly Task[], projects: readonly Project[]): string[] {
    const lastUsed = new Map<string, number>();
    const touch = (id: string | undefined, stamp: string | undefined) => {
        if (!id) return;
        const time = stamp ? Date.parse(stamp) : Number.NaN;
        if (!Number.isFinite(time)) return;
        if (time > (lastUsed.get(id) ?? Number.NEGATIVE_INFINITY)) lastUsed.set(id, time);
    };
    for (const project of projects) touch(project.id, project.updatedAt);
    for (const task of tasks) if (!task.deletedAt) touch(task.projectId, task.updatedAt);
    return [...lastUsed.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export function compareByRecency(
    leftLabel: string,
    rightLabel: string,
    leftRank: number,
    rightRank: number,
    query: string,
): number {
    const needle = query.trim().toLowerCase();
    const tier = (label: string) => {
        if (!needle) return 0;
        const lower = label.toLowerCase();
        return lower === needle ? 0 : lower.startsWith(needle) ? 1 : 2;
    };
    const tierDelta = tier(leftLabel) - tier(rightLabel);
    if (tierDelta !== 0) return tierDelta;
    if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1;
    return 0;
}

export type CaptureHistory = { tasks?: readonly Task[]; recent?: readonly string[] };

export function captureAutocompleteSuggestions(
    trigger: CaptureTrigger | null,
    projects: readonly Project[],
    contexts: readonly string[],
    tags: readonly string[],
    { tasks = [], recent = [] }: CaptureHistory = {},
): CaptureSuggestion[] {
    if (!trigger) return [];
    const { marker } = trigger;
    const query = trigger.query.toLowerCase();
    const ranks = new Map<string, number>();
    // Contexts are tags in this fork: an @ trigger suggests tags (and any legacy context) and inserts #tag.
    const usage = marker === '+' ? getRecentProjectOrder(tasks, projects) : getRecentTokenOrder(tasks, 'tag');
    for (const value of [...recent, ...usage]) {
        const key = (marker === '+' ? value.trim() : value.trim().replace(/^@/u, '#')).toLowerCase();
        if (!ranks.has(key)) ranks.set(key, ranks.size);
    }
    const rank = (key: string) => ranks.get(key.toLowerCase()) ?? Infinity;
    const matches = (label: string) => label.toLowerCase().includes(query);
    if (marker === '+') return projects.filter(isSelectableProjectForTaskAssignment)
        .filter(project => matches(project.title))
        .sort((a, b) => compareByRecency(a.title, b.title, rank(a.id), rank(b.id), query) || a.title.localeCompare(b.title))
        .slice(0, 6).map(project => ({ kind: 'project', label: project.title, id: project.id }));
    const labels = new Map<string, string>();
    for (const token of marker === '@' ? [...tags, ...contexts] : tags) {
        const label = token.startsWith('#') || token.startsWith('@') ? token.slice(1) : token;
        const key = label.toLowerCase();
        if (label && matches(label) && !labels.has(key)) labels.set(key, label);
    }
    return [...labels.values()]
        .sort((a, b) => compareByRecency(a, b, rank('#' + a), rank('#' + b), query) || a.localeCompare(b))
        .slice(0, 6).map(label => ({ kind: 'token', label: '#' + label }));
}

export function acceptCaptureSuggestion(text: string, trigger: CaptureTrigger, suggestion: CaptureSuggestion, structured = false) {
    const before = text.slice(0, trigger.start);
    const after = text.slice(trigger.end);
    const name = suggestion.label.slice(1);
    const token = structured || suggestion.kind === 'project' ? '' : suggestion.label[0] + (/\s|["\\]/u.test(name) ? JSON.stringify(name) : name);
    const separator = token && (!after || !/^\s/u.test(after)) ? ' ' : '';
    const suffix = !token && /\s$/u.test(before) ? after.replace(/^\s+/u, '') : after;
    return { text: before + token + separator + suffix, caret: before.length + token.length + separator.length };
}
