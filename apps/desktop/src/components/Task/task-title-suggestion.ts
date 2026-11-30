import { formatTaskTokenInput, splitTaskTokenInput, type Area, type TaskDraft, type TaskDraftSetter } from '@mindwtr/core';
import type { TaskInputAcceptedSuggestion } from './TaskInput';

export function appendCommaToken(value: string, token: string): string {
    const normalizedToken = token.trim();
    if (!normalizedToken) return value;
    const tokens = splitTaskTokenInput(value);
    if (tokens.some((item) => item.toLowerCase() === normalizedToken.toLowerCase())) {
        return formatTaskTokenInput(tokens);
    }
    return formatTaskTokenInput([...tokens, normalizedToken]);
}

export function ensureTokenPrefix(value: string, prefix: '@' | '#'): string {
    const trimmed = value.trim();
    if (!trimmed) return trimmed;
    return trimmed.startsWith(prefix) ? trimmed : `${prefix}${trimmed.replace(/^[@#]+/, '')}`;
}

export function applyTitleSuggestionToDraft(
    suggestion: TaskInputAcceptedSuggestion,
    draft: Pick<TaskDraft, 'contexts' | 'tags'>,
    setField: TaskDraftSetter,
    areas: readonly Area[],
): boolean {
    if (suggestion.kind === 'context') {
        setField('contexts', appendCommaToken(draft.contexts, ensureTokenPrefix(suggestion.value, '@')));
        return true;
    }
    if (suggestion.kind === 'tag') {
        setField('tags', appendCommaToken(draft.tags, ensureTokenPrefix(suggestion.value, '#')));
        return true;
    }
    if (suggestion.kind === 'project' || suggestion.kind === 'createProject') {
        if (!suggestion.projectId) return false;
        setField('projectId', suggestion.projectId);
        setField('sectionId', '');
        setField('areaId', '');
        return true;
    }
    const areaId = suggestion.kind === 'area'
        ? suggestion.areaId
        : suggestion.kind === 'command' && suggestion.command === 'area'
            ? (suggestion.value.trim()
                ? areas.find((area) => area.name.toLowerCase() === suggestion.value.trim().toLowerCase())?.id
                : undefined)
            : undefined;
    if (!areaId) return false;
    setField('areaId', areaId);
    setField('projectId', '');
    setField('sectionId', '');
    return true;
}
