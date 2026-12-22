import {
    type NativeReferenceTasksRemoveTagPrepared, type NativeReferenceTasksRemoveTagResult } from './native-host-contract-reference-bulk-remove-tag';
import type { NativeInboxTasksMoveParams } from './native-host-contract-inbox-bulk-status';

export type NativeInboxTasksRemoveTagRequest = { requestId: string; source: 'inbox'; taskIds: string[];
    taskRevisions: Record<string, string>; tags: string[]; params: NativeInboxTasksMoveParams };
export type NativeInboxTasksRemoveTagResult = NativeReferenceTasksRemoveTagResult;
export type NativeInboxTasksRemoveTagPrepared = Omit<NativeReferenceTasksRemoveTagPrepared, 'request'> & { request: NativeInboxTasksRemoveTagRequest };
export type NativeInboxTasksRemoveTagEnvelope = { request: NativeInboxTasksRemoveTagRequest; prepared: NativeInboxTasksRemoveTagPrepared };
export type NativeInboxTasksRemoveTagPreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeInboxTasksRemoveTagPrepared };

