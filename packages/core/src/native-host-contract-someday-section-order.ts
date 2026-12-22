import type { NativeHostResult } from './native-host-contract';
import { exact, record, detach } from './native-host-contract-project-shared';
import { SOMEDAY_SECTION_REQUEST_BYTES, SOMEDAY_SECTION_UUID, hasUnpairedSurrogate } from './native-host-contract-someday-section-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import type { ViewSectionDefinition } from './types';
import { sortViewSectionDefinitions } from './view-sections';

export type NativeSomedaySectionOrderRequest = {
    requestId: string;
    id: string;
    offset: -1 | 1;
    expected: { sections: unknown[]; updatedAt: string | null };
};
export type NativeSomedaySectionOrderResult = { id: string; changed: true };

const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const validId = (value: unknown): value is string =>
    typeof value === 'string' && Boolean(value.trim()) && value.length <= 500
    && !value.includes('\0') && !hasUnpairedSurrogate(value);

const visibleIds = (sections: readonly unknown[]): string[] | null => {
    const ids = sortViewSectionDefinitions(sections as ViewSectionDefinition[]).map((row) => row.id);
    const counts = new Map<string, number>();
    for (const row of sections) {
        if (record(row) && typeof row.id === 'string') counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
    }
    return ids.every((id) => validId(id) && counts.get(id) === 1) ? ids : null;
};
const moveAllowed = (sections: readonly unknown[], id: string, offset: -1 | 1): boolean => {
    const ids = visibleIds(sections);
    const index = ids?.indexOf(id) ?? -1;
    return index >= 0 && index + offset >= 0 && index + offset < ids!.length;
};
const answer = (request: NativeSomedaySectionOrderRequest): NativeSomedaySectionOrderResult =>
    ({ id: request.id, changed: true });

const readRequest = (input: unknown): NativeSomedaySectionOrderRequest | null => {
    if (!record(input) || !exact(input, ['requestId', 'id', 'offset', 'expected'])
        || !record(input.expected) || !exact(input.expected, ['sections', 'updatedAt'])
        || !isNativeJsonWithinBytes(input, SOMEDAY_SECTION_REQUEST_BYTES)) return null;
    const request = detach<NativeSomedaySectionOrderRequest>(input);
    if (!request || !record(request) || !exact(request, ['requestId', 'id', 'offset', 'expected'])
        || typeof request.requestId !== 'string' || !SOMEDAY_SECTION_UUID.test(request.requestId)
        || !validId(request.id) || (request.offset !== -1 && request.offset !== 1)
        || !record(request.expected) || !exact(request.expected, ['sections', 'updatedAt'])
        || !Array.isArray(request.expected.sections)
        || (request.expected.updatedAt !== null && typeof request.expected.updatedAt !== 'string')
        || !moveAllowed(request.expected.sections, request.id, request.offset)) return null;
    return request;
};

export function validateSomedaySectionOrderWrite(input: unknown): NativeHostResult<NativeSomedaySectionOrderResult> {
    const request = readRequest(input);
    return request ? { ok: true, value: answer(request) }
        : fail('INVALID_INPUT', 'A bounded checked Someday section order is required');
}

export function createSomedaySectionOrderMethods() {

    return {

    };
}
