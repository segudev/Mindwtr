import type { NativeHostResult } from './native-host-contract';
import { exact, record, detach } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import { SOMEDAY_SECTION_REQUEST_BYTES as REQUEST_BYTES, SOMEDAY_SECTION_UUID as UUID, validSomedaySectionTitle } from './native-host-contract-someday-section-shared';
import { planSomedaySectionCreate } from './someday-sections-model';
import type { ViewSectionDefinition } from './types';

export type NativeSomedaySectionCreateRequest = {
    requestId: string;
    title: string;
    expected: { sections: unknown[] | null; updatedAt: string | null };
};
export type NativeSomedaySectionCreateResult = { id: string; existing: boolean };

const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const readRequest = (input: unknown): NativeSomedaySectionCreateRequest | null => {
    if (!record(input) || !exact(input, ['requestId', 'title', 'expected'])
        || !record(input.expected) || !exact(input.expected, ['sections', 'updatedAt'])
        || !isNativeJsonWithinBytes(input, REQUEST_BYTES)) return null;
    const request = detach<NativeSomedaySectionCreateRequest>(input);
    if (!request || !record(request) || !exact(request, ['requestId', 'title', 'expected'])
        || typeof request.requestId !== 'string' || !UUID.test(request.requestId)
        || !validSomedaySectionTitle(request.title) || !record(request.expected)
        || !exact(request.expected, ['sections', 'updatedAt'])
        || (request.expected.sections !== null && !Array.isArray(request.expected.sections))
        || (request.expected.updatedAt !== null && typeof request.expected.updatedAt !== 'string')) return null;
    const sections = request.expected.sections;
    if (sections?.some((row) => record(row) && row.id === request.requestId)) return null;
    const planned = planSomedaySectionCreate(sections as ViewSectionDefinition[] | undefined,
        request.title, () => request.requestId);
    if (planned.kind === 'existing' && sections?.filter((row) => record(row) && row.id === planned.id).length !== 1) return null;
    return request;
};

const planFor = (request: NativeSomedaySectionCreateRequest) =>
    planSomedaySectionCreate(request.expected.sections as ViewSectionDefinition[] | undefined,
        request.title, () => request.requestId);

export function validateSomedaySectionCreateWrite(input: unknown): NativeHostResult<NativeSomedaySectionCreateResult> {
    const request = readRequest(input);
    if (!request) return fail('INVALID_INPUT', 'A bounded checked Someday section request is required');
    const plan = planFor(request);
    if (plan.kind === 'blank') return fail('INVALID_INPUT', 'A section title is required');
    return { ok: true, value: { id: plan.id, existing: plan.kind === 'existing' } };
}

export function createSomedaySectionCreateMethods() {

    return {

    };
}
