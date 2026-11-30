import { getRecentTaskTokens, type Project, type Task } from '@mindwtr/core';

export type AutocompleteRecentKind = 'project' | 'context' | 'tag' | 'area' | 'person' | 'command';

const STORAGE_KEY = 'mindwtr:autocomplete-recents:v1';
const MAX_RECENTS = 20;

type RecentsStore = Partial<Record<AutocompleteRecentKind, string[]>>;

const normalizeKey = (value: string): string => value.trim().toLowerCase();

function readStore(): RecentsStore {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as RecentsStore : {};
    } catch {
        return {};
    }
}

export function readAutocompleteRecents(kind: AutocompleteRecentKind): string[] {
    const entries = readStore()[kind];
    return Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === 'string') : [];
}

export function recordAutocompleteUse(kind: AutocompleteRecentKind, value: string): void {
    const key = normalizeKey(value);
    if (!key) return;
    try {
        const store = readStore();
        const next = [key, ...readAutocompleteRecents(kind).filter((entry) => entry !== key)].slice(0, MAX_RECENTS);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...store, [kind]: next }));
    } catch {
        return;
    }
}

export function buildRecencyRank(kind: AutocompleteRecentKind, usageOrder: readonly string[] = []): (value: string) => number {
    const rank = new Map<string, number>();
    for (const key of [...readAutocompleteRecents(kind), ...usageOrder.map(normalizeKey)]) {
        if (key && !rank.has(key)) rank.set(key, rank.size);
    }
    return (value: string) => rank.get(normalizeKey(value)) ?? Number.POSITIVE_INFINITY;
}

export function getRecentTokenOrder(tasks: readonly Task[], kind: 'context' | 'tag'): string[] {
    return getRecentTaskTokens(
        tasks as Task[],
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
    for (const task of tasks) touch(task.projectId, task.updatedAt);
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
