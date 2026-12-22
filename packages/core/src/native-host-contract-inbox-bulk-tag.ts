import {
    type NativeReferenceTasksAddTagPrepared, type NativeReferenceTasksAddTagResult } from './native-host-contract-reference-bulk-tag';
import type { NativeInboxTasksMoveParams } from './native-host-contract-inbox-bulk-status';

export type NativeInboxTasksAddTagRequest = { requestId: string; source: 'inbox'; taskIds: string[];
    taskRevisions: Record<string, string>; tag: string; params: NativeInboxTasksMoveParams };
export type NativeInboxTasksAddTagResult = NativeReferenceTasksAddTagResult;
export type NativeInboxTasksAddTagPrepared = Omit<NativeReferenceTasksAddTagPrepared, 'request'> & { request: NativeInboxTasksAddTagRequest };
export type NativeInboxTasksAddTagEnvelope = { request: NativeInboxTasksAddTagRequest; prepared: NativeInboxTasksAddTagPrepared };
export type NativeInboxTasksAddTagPreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeInboxTasksAddTagPrepared };

