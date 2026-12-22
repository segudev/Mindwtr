import {
    type NativeReferenceTasksAddTagPrepared, type NativeReferenceTasksAddTagResult } from './native-host-contract-reference-bulk-tag';
import type { NativeProjectTasksMoveParams } from './native-host-contract-project-bulk-status';

export type NativeProjectTasksAddTagRequest = { requestId: string; source: 'project'; taskIds: string[];
    taskRevisions: Record<string, string>; tag: string; params: NativeProjectTasksMoveParams };
export type NativeProjectTasksAddTagResult = NativeReferenceTasksAddTagResult;
export type NativeProjectTasksAddTagPrepared = Omit<NativeReferenceTasksAddTagPrepared, 'request'> & { request: NativeProjectTasksAddTagRequest };
export type NativeProjectTasksAddTagEnvelope = { request: NativeProjectTasksAddTagRequest; prepared: NativeProjectTasksAddTagPrepared };
export type NativeProjectTasksAddTagPreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeProjectTasksAddTagPrepared };

