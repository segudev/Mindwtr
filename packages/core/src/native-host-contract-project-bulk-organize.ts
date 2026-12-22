import {
    type NativeInboxTasksOrganizePrepared, type NativeInboxTasksOrganizeResult } from './native-host-contract-inbox-bulk-organize';
import type { NativeProjectTasksMoveParams } from './native-host-contract-project-bulk-status';
import type { BulkOrganizeDraft } from './task-list-bulk-actions';

export type NativeProjectTasksOrganizeRequest = { requestId: string; source: 'project'; taskIds: string[];
    taskRevisions: Record<string, string>; draft: BulkOrganizeDraft; params: NativeProjectTasksMoveParams };
export type NativeProjectTasksOrganizeResult = NativeInboxTasksOrganizeResult;
export type NativeProjectTasksOrganizePrepared = Omit<NativeInboxTasksOrganizePrepared, 'request'> & { request: NativeProjectTasksOrganizeRequest };
export type NativeProjectTasksOrganizeEnvelope = { request: NativeProjectTasksOrganizeRequest; prepared: NativeProjectTasksOrganizePrepared };
export type NativeProjectTasksOrganizePreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeProjectTasksOrganizePrepared };

