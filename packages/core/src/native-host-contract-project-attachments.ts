import type { NativeHostResult } from './native-host-contract';
import { readNativeAttachments } from './native-host-contract-attachments';

import { exact, iso, record, validProject } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';

import { useTaskStore } from './store';

import type { PreparedProjectAttachmentWrite, ProjectAttachmentIntent, ProjectFileRemoveIntent } from './store-types';
import type { Attachment, Project } from './types';

export type NativeProjectAttachmentWriteToken = { title: string; status: Project['status']; attachments: Attachment[] | null;
    rev: number | null; revBy: string | null; updatedAt: string };
export type NativeProjectAttachmentWriteRequest = { requestId: string; projectId: string;
    intent: ProjectAttachmentIntent; expected: NativeProjectAttachmentWriteToken };
export type NativeProjectAttachmentWriteResult = { id: string; attachmentIds: string[] };
export type NativeProjectFileRemoveWriteRequest = Omit<NativeProjectAttachmentWriteRequest, 'intent'> & {
    intent: ProjectFileRemoveIntent };
export type NativeProjectFileRemoveWriteResult = NativeProjectAttachmentWriteResult;
type AttachmentWriteVersion = 1 | 2;
type AttachmentWriteRequest<V extends AttachmentWriteVersion> = V extends 1
    ? NativeProjectAttachmentWriteRequest : NativeProjectFileRemoveWriteRequest;
type PreparedAttachmentWrite<V extends AttachmentWriteVersion> = PreparedProjectAttachmentWrite & { version: V;
    request: AttachmentWriteRequest<V>; result: NativeProjectAttachmentWriteResult };
type AttachmentWritePreparation<V extends AttachmentWriteVersion> = { kind: 'noop'; result: NativeProjectAttachmentWriteResult }
    | { kind: 'blocked'; result: { blocked: '' } }
    | { kind: 'refused'; result: { message: string } }
    | { kind: 'prepared'; prepared: PreparedAttachmentWrite<V> };
export type NativePreparedProjectAttachmentWrite = PreparedAttachmentWrite<1>;
export type NativeProjectAttachmentWritePreparation = AttachmentWritePreparation<1>;
export type NativePreparedProjectFileRemoveWrite = PreparedAttachmentWrite<2>;
export type NativeProjectFileRemoveWritePreparation = AttachmentWritePreparation<2>;

const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const id = (value: unknown): value is string => typeof value === 'string' && !!value && value.length <= 500;
const token = (project: Project): NativeProjectAttachmentWriteToken => ({
    title: project.title, status: project.status, attachments: project.attachments ?? null,
    rev: project.rev ?? null, revBy: project.revBy ?? null, updatedAt: project.updatedAt,
});
const validToken = (value: unknown): value is NativeProjectAttachmentWriteToken => record(value)
    && exact(value, ['title', 'status', 'attachments', 'rev', 'revBy', 'updatedAt'])
    && typeof value.title === 'string' && value.title.length <= 100_000
    && ['active', 'someday', 'waiting', 'archived'].includes(String(value.status))
    && (value.attachments === null || readNativeAttachments(value.attachments) !== null)
    && (value.rev === null || typeof value.rev === 'number' && Number.isSafeInteger(value.rev) && value.rev >= 0)
    && (value.revBy === null || typeof value.revBy === 'string' && value.revBy.length <= 500)
    && iso(value.updatedAt);

const validAttachmentProject = (value: unknown, projectId: string): value is Project => {
    if (!record(value)) return false;

    const normalized = { ...value, areaId: value.areaId ?? undefined, areaTitle: value.areaTitle ?? undefined,
        startDate: value.startDate ?? undefined, dueDate: value.dueDate ?? undefined,
        reviewAt: value.reviewAt ?? undefined, supportNotes: value.supportNotes ?? undefined,
        cancelledAt: value.cancelledAt ?? undefined, rev: value.rev ?? undefined,
        revBy: value.revBy ?? undefined, attachments: value.attachments ?? undefined,
        deletedAt: value.deletedAt ?? undefined, purgedAt: value.purgedAt ?? undefined };
    return validProject(normalized, projectId)
        && (value.attachments === undefined || value.attachments === null
            || readNativeAttachments(value.attachments) !== null);
};

type AttachmentWriteDependencies = {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    revision: () => string;
    t: () => (key: string) => string;
};
export function readProjectAttachmentEditOptions(deps: Pick<AttachmentWriteDependencies, 'readiness' | 'revision'>,
    input: { projectId: string }): NativeHostResult<{ revision: string;
    project: { id: string } & NativeProjectAttachmentWriteToken; canEdit: boolean }> {
    const ready = deps.readiness();
    if (!ready.ok) return ready;
    if (!input || !id(input.projectId)) return fail('INVALID_INPUT', 'A Project ID is required');
    const project = useTaskStore.getState()._projectsById.get(input.projectId);
    if (!project || project.deletedAt || project.purgedAt)
        return fail('STALE_REVISION', 'Project is unavailable; refresh before editing links');
    const expected = token(project);
    const value = { revision: deps.revision(), project: { id: project.id, ...expected },
        canEdit: project.status !== 'archived' };
    return validToken(expected) && isNativeJsonWithinBytes(value) ? { ok: true, value }
        : fail('INVALID_INPUT', 'Project links exceed the bounded native response');
}


export { token as projectAttachmentWriteToken, validToken as isProjectAttachmentWriteToken,
    validAttachmentProject as isProjectAttachmentWriteProject };
