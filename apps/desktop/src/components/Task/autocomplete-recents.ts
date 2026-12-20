export { compareByRecency, getRecentProjectOrder, getRecentTokenOrder } from '@mindwtr/core';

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
