import { AREA_PRESET_COLORS, DEFAULT_AREA_COLOR } from './color-constants';
import type { NativeHostResult } from './native-host-contract';
import { detach, exact, record } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';

export type NativeUnassignedAreaColorRequest = {
    requestId: string;
    color: string;
    expected: { color: string | null; updatedAt: string | null };
};
export type NativeUnassignedAreaColorResult = { color: string; changed: boolean };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const bounded = (value: unknown): value is string => typeof value === 'string' && value.length <= 500;
const readRequest = (input: unknown): NativeUnassignedAreaColorRequest | null => {
    if (!isNativeJsonWithinBytes(input, 4096)) return null;
    const request = detach<NativeUnassignedAreaColorRequest>(input);
    if (!request || !record(request) || !exact(request, ['requestId', 'color', 'expected'])
        || typeof request.requestId !== 'string' || !UUID.test(request.requestId)
        || !bounded(request.color) || !record(request.expected)
        || !exact(request.expected, ['color', 'updatedAt'])
        || (request.expected.color !== null && !bounded(request.expected.color))
        || (request.expected.updatedAt !== null && !bounded(request.expected.updatedAt))
        || (!(AREA_PRESET_COLORS as readonly string[]).includes(request.color)
            && !(request.color === DEFAULT_AREA_COLOR
                && (request.expected.color === null || request.expected.color === '' || request.expected.color === DEFAULT_AREA_COLOR))
            && request.color !== request.expected.color)) return null;
    return request;
};

export function validateUnassignedAreaColorWrite(input: unknown): NativeHostResult<NativeUnassignedAreaColorResult> {
    const request = readRequest(input);
    return request ? { ok: true, value: { color: request.color, changed: request.expected.color !== request.color } }
        : fail('INVALID_INPUT', 'A bounded checked unassigned Area color is required');
}

export function createUnassignedAreaColorMethods() {

    return {

    };
}
