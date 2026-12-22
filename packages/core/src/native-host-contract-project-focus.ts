import type { PreparedProjectFocus } from './store-types';
import type { Project } from './types';

export type NativeProjectFocusToken = { title: string; status: Project['status']; isFocused: boolean;
    rev: number | null; revBy: string | null; updatedAt: string };
export type NativeProjectFocusRequest = { requestId: string; projectId: string; focused: boolean;
    expected: NativeProjectFocusToken };
export type NativeProjectFocusResult = { id: string; focused: boolean };
export type NativePreparedProjectFocus = PreparedProjectFocus & { version: 1; request: NativeProjectFocusRequest;
    result: NativeProjectFocusResult };
export type NativeProjectFocusPreparation = { kind: 'noop'; result: NativeProjectFocusResult }
    | { kind: 'blocked'; result: { blocked: '' } }
    | { kind: 'prepared'; prepared: NativePreparedProjectFocus };

