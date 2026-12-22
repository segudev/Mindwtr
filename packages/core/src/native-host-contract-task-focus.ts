import { exact, record } from './native-host-contract-project-shared';
import type { PreparedTaskFocus } from './store-types';
import { type FocusDateProjection } from './task-utils';
import { safeParseDate } from './date';
import type { Task } from './types';

export type NativeTaskFocusToken = { title: string; status: Task['status']; isFocusedToday: boolean;
    rev: number | null; revBy: string | null; updatedAt: string };
export type NativeTaskFocusRequest = { requestId: string; taskId: string; focused: boolean;
    expected: NativeTaskFocusToken };
export type NativeTaskFocusResult = { id: string; focused: boolean };
export type NativePreparedTaskFocus = PreparedTaskFocus & { version: 1; request: NativeTaskFocusRequest;
    result: NativeTaskFocusResult };
export type NativeTaskFocusPreparation = { kind: 'noop'; result: NativeTaskFocusResult }
    | { kind: 'blocked'; result: { blocked: string; blockedTitle: string } }
    | { kind: 'prepared'; prepared: NativePreparedTaskFocus };
const DATE_KEYS = ['value', 'parsedAt', 'parsedOffsetMinutes', 'sourceOffsetMinutes',
    'dueAt', 'dueOffsetMinutes'] as const;

export const validFrozenFocusDate = (value: unknown): value is FocusDateProjection => {
    if (!record(value) || !exact(value, DATE_KEYS) || typeof value.value !== 'string' || !value.value
        || value.value.length > 10_000) return false;
    const raw = value.value;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
    const floating = /^\d{4}-\d{2}-\d{2}[T ]\d{2}(?::\d{2}(?::\d{2}(?:\.\d{1,3})?)?)?$/.test(raw);
    const explicit = !dateOnly && !floating && /[T ]\d{2}/.test(raw)
        && /(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(raw);
    const absolute = explicit ? safeParseDate(raw) : null;
    const localParts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?)?$/.exec(raw);
    const baseWall = localParts ? Date.parse(`${localParts[1]}-${localParts[2]}-${localParts[3]}T00:00:00.000Z`) : Number.NaN;
    const rawValid = Number.isFinite(baseWall) && new Date(baseWall).toISOString().slice(0, 10) === raw.slice(0, 10);

    const rawWall = rawValid ? baseWall + Number(localParts?.[4] ?? 0) * 3_600_000
        + Number(localParts?.[5] ?? 0) * 60_000 + Number(localParts?.[6] ?? 0) * 1_000
        + Number((localParts?.[7] ?? '0').padEnd(3, '0')) : Number.NaN;
    if ((dateOnly || floating) && !rawValid) return value.parsedAt === null && value.dueAt === null
        && value.parsedOffsetMinutes === null && value.dueOffsetMinutes === null
        && value.sourceOffsetMinutes === null;
    if ((!dateOnly && !floating && !explicit) || explicit && !absolute)
        return value.parsedAt === null && value.dueAt === null
        && value.parsedOffsetMinutes === null && value.dueOffsetMinutes === null
        && value.sourceOffsetMinutes === null;
    if (typeof value.parsedAt !== 'number' || !Number.isFinite(value.parsedAt)
        || typeof value.dueAt !== 'number' || !Number.isFinite(value.dueAt)) return false;
    const validOffset = (offset: unknown) => typeof offset === 'number'
        && Number.isInteger(offset) && Math.abs(offset) <= 840;
    if (!validOffset(value.parsedOffsetMinutes) || !validOffset(value.dueOffsetMinutes)
        || !validOffset(value.sourceOffsetMinutes)) return false;
    if (explicit && absolute?.getTime() !== value.parsedAt) return false;
    const local = (epoch: number, offset: number) => new Date(epoch - offset * 60_000).toISOString();
    try {
        const first = local(value.parsedAt, value.parsedOffsetMinutes as number);
        const due = local(value.dueAt, value.dueOffsetMinutes as number);
        if (/[T\s]\d{2}:\d{2}/.test(raw)) {
            if (value.dueAt !== value.parsedAt) return false;
        } else if (due !== `${(explicit ? new Date(first) : new Date(rawWall)).toISOString().slice(0, 10)}T23:59:59.999Z`) return false;
        if (explicit) return true;
        const parsedWall = Date.parse(first);
        if (parsedWall === rawWall) return true;
        const gap = parsedWall - rawWall;
        return gap > 0 && gap <= 180 * 60_000 && gap % 60_000 === 0
            && (value.sourceOffsetMinutes as number) - (value.parsedOffsetMinutes as number) === gap / 60_000
            && value.parsedAt === rawWall + (value.sourceOffsetMinutes as number) * 60_000;
    } catch { return false; }
};

