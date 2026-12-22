import type { NativeHostResult } from './native-host-contract';
import { exact, record, detach } from './native-host-contract-project-shared';
import { SOMEDAY_SECTION_REQUEST_BYTES, SOMEDAY_SECTION_UUID, hasUnpairedSurrogate, validSomedaySectionTitle } from './native-host-contract-someday-section-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import type { ViewSectionDefinition } from './types';
import { sortViewSectionDefinitions } from './view-sections';

export type NativeSomedaySectionRenameRequest = {
    requestId: string;
    id: string;
    title: string;
    expected: { sections: unknown[]; updatedAt: string | null };
};
export type NativeSomedaySectionRenameResult = { id: string; changed: boolean };

const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const validId = (value: unknown): value is string =>
    typeof value === 'string' && Boolean(value.trim()) && value.length <= 500
    && !value.includes('\0') && !hasUnpairedSurrogate(value);
const rawMatches = (sections: readonly unknown[], id: string): Record<string, unknown>[] =>
    sections.filter((row): row is Record<string, unknown> => record(row) && row.id === id);
const visibleTarget = (sections: readonly unknown[], id: string): ViewSectionDefinition | null => {
    if (rawMatches(sections, id).length !== 1) return null;
    return sortViewSectionDefinitions(sections as ViewSectionDefinition[]).find((row) => row.id === id) ?? null;
};
const changed = (request: NativeSomedaySectionRenameRequest): boolean =>
    visibleTarget(request.expected.sections, request.id)!.title !== request.title.trim();

const readRequest = (input: unknown): NativeSomedaySectionRenameRequest | null => {
    if (!record(input) || !exact(input, ['requestId', 'id', 'title', 'expected'])
        || !record(input.expected) || !exact(input.expected, ['sections', 'updatedAt'])
        || !isNativeJsonWithinBytes(input, SOMEDAY_SECTION_REQUEST_BYTES)) return null;
    const request = detach<NativeSomedaySectionRenameRequest>(input);
    if (!request || !record(request) || !exact(request, ['requestId', 'id', 'title', 'expected'])
        || typeof request.requestId !== 'string' || !SOMEDAY_SECTION_UUID.test(request.requestId)
        || !validId(request.id) || !validSomedaySectionTitle(request.title)
        || !record(request.expected) || !exact(request.expected, ['sections', 'updatedAt'])
        || !Array.isArray(request.expected.sections)
        || (request.expected.updatedAt !== null && typeof request.expected.updatedAt !== 'string')
        || !visibleTarget(request.expected.sections, request.id)) return null;
    return request;
};

export function validateSomedaySectionRenameWrite(input: unknown): NativeHostResult<NativeSomedaySectionRenameResult> {
    const request = readRequest(input);
    return request ? { ok: true, value: { id: request.id, changed: changed(request) } }
        : fail('INVALID_INPUT', 'A bounded checked Someday section rename is required');
}

export function createSomedaySectionRenameMethods() {

    return {

    };
}
