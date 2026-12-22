import { isNativeJsonWithinBytes } from './native-json';
import { checklistProjectBlockReason } from './checklist-project-conversion';
export { isNativeJsonWithinBytes } from './native-json';
import { formatTimeEstimateLabel } from './calendar-scheduling';
import { createDateFormatter, type DateFormatter, type DateFormattingConfig } from './date';
import { tFallback } from './i18n';
import { createMarkdownLinkLookup, resolveMarkdownBlocks, resolveMarkdownInline, type MarkdownInline, type ResolvedMarkdownBlock } from './markdown-blocks';
import { NATIVE_HOST_CONTRACT_VERSION, NATIVE_HOST_MAX_WINDOW, type NativeHostResult } from './native-host-contract';
import { isPaging, page, paramsKey } from './native-host-contract-menu-views';
import { createNativeRequestReceipts, isRevision, refuseStaleTasks, runStoreWrite, settleWrite, taskRevisionOf } from './native-request-receipts';
import { getProjectSectionsForView } from './project-utils';
import { resolveFeatureFlags } from './resolve-feature-flags';
import { isProjectedRecurringTaskId } from './recurrence';
import { useTaskStore } from './store';
import { buildTaskShare } from './task-share';
import { createTaskDraft, setTaskDraftField, taskDraftToUpdatePatch, type TaskDraft } from './task-draft';
import {
    applyTaskChecklistEdit,
    buildTaskChecklistFieldModel,
    getChecklistEditStatus,
    type TaskChecklistEdit,
    type TaskChecklistFieldModel,
} from './task-checklist-model';
import { getTaskEditorFieldLayout, getTaskEditorProjectSections } from './task-editor-model';
import { formatTaskEditorDate } from './task-editor-schedule';
import { isThingsEveningPlaceholder } from './things-evening';
import { buildTaskViewModel, type TaskViewRow } from './task-view-model';
import type { Attachment, ChecklistItem, Task } from './types';
import { readNativeAttachments, readNativeSavedAttachmentsForView } from './native-host-contract-attachments';
import { generateUUID } from './uuid';

export type NativeTaskViewRow =
    | Extract<TaskViewRow, { type: 'title' | 'status' | 'field' | 'tokens' }>
    | { type: 'description'; label: string; blocks: ResolvedMarkdownBlock[] }
    | (Omit<Extract<TaskViewRow, { type: 'checklist' }>, 'items'> & {

        total: number;
        items: Array<Extract<TaskViewRow, { type: 'checklist' }>['items'][number] & { inline: MarkdownInline[] }>;
    })
    | {
        type: 'attachments';
        label: string;
        items: Array<{ id: string; kind: 'file' | 'link'; title: string; uri: string; mimeType: string | null; image: boolean; note: string | null; disabled: boolean }>;
    };

export type NativeTaskView = {
    version: typeof NATIVE_HOST_CONTRACT_VERSION;

    revision: string;
    id: string;

    readOnly: boolean;
    readOnlyHint: string | null;
    rows: NativeTaskViewRow[];

    markdownLabels: { deletedTask: string; deletedProject: string; copyCode: string };

    checklistBase: ChecklistItem[];

    attachmentsBase: Attachment[];

    taskRevision: string;
};

export type NativeTaskChecklistEdit = TaskChecklistEdit;

export type NativeTaskChecklistEditResult = {

    draft: TaskDraft;
    checklist: ChecklistItem[];

    changed: boolean;

    focusId: string | null;

    field: TaskChecklistFieldModel;
};

type TaskViewDeps = {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    t: () => (key: string) => string;
    dateFormatting: () => DateFormattingConfig;
    revision: () => string;

    isReadOnly: (task: Task) => boolean;

    readDraft: (value: unknown) => TaskDraft | null;
};

const CHECKLIST_LIMIT = 1_000;
const TEXT_LIMIT = 10_000;
const NATIVE_JSON_LIMIT_BYTES = 2_000_000;

const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'TASK_NOT_FOUND' | 'SAVE_FAILED' | 'NOT_READY', message: string): NativeHostResult<never> => ({
    ok: false,
    error: { code, message },
});
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isIndex = (value: unknown, length: number) => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < length;
const isText = (value: unknown, native = false): value is string => typeof value === 'string'
    && value.length <= (native ? NATIVE_JSON_LIMIT_BYTES : TEXT_LIMIT);


export const readChecklist = (value: unknown, native = false): ChecklistItem[] | null => {
    if (!Array.isArray(value) || value.length > (native ? NATIVE_JSON_LIMIT_BYTES : CHECKLIST_LIMIT)) return null;
    const valid = value.every((item) => isRecord(item)
        && Object.keys(item).every((key) => key === 'id' || key === 'title' || key === 'isCompleted')
        && typeof item.id === 'string' && item.id.length <= 200 && isText(item.title, native) && typeof item.isCompleted === 'boolean');
    if (valid && native && !isNativeJsonWithinBytes(value)) return null;
    return valid ? value.map((item) => ({ id: item.id, title: item.title, isCompleted: item.isCompleted })) : null;
};
export const toChecklist = (items: Task['checklist']): ChecklistItem[] => (items ?? []).map(({ id, title, isCompleted }) => ({ id, title, isCompleted }));
export const sameChecklist = (left: readonly ChecklistItem[], right: readonly ChecklistItem[]) => JSON.stringify(left) === JSON.stringify(right);

const readEdit = (value: unknown, length: number): TaskChecklistEdit | null => {
    if (!isRecord(value)) return null;
    switch (value.kind) {
        case 'toggle':
        case 'insertAfter':
        case 'remove':
            return isIndex(value.index, length) ? { kind: value.kind, index: value.index as number } : null;
        case 'paste': {
            const { index, title, start, end, text } = value;
            if (Object.keys(value).length !== 6 || (index !== null && !isIndex(index, length))
                || !isText(title) || !isText(text, true) || !/[\r\n]/.test(text)
                || text.trim().split(/[\r\n]+/, CHECKLIST_LIMIT + 1).length > CHECKLIST_LIMIT
                || !isIndex(start, title.length + 1) || !isIndex(end, title.length + 1) || Number(start) > Number(end)) return null;
            return { kind: 'paste', index: index as number | null, title, start: Number(start), end: Number(end), text };
        }
        case 'rename':
            return isIndex(value.index, length) && isText(value.text, true) ? { kind: 'rename', index: value.index as number, text: value.text } : null;
        case 'move':
            return isIndex(value.from, length) && isIndex(value.to, length) ? { kind: 'move', from: value.from as number, to: value.to as number } : null;
        case 'append':
            return isText(value.title, true) ? { kind: 'append', title: value.title } : null;
        case 'add':
        case 'uncheckAll':
            return { kind: value.kind };
        default:
            return null;
    }
};

export function createTaskViewMethods(deps: TaskViewDeps) {

    const receipts = createNativeRequestReceipts({
        save: async () => {
            if (useTaskStore.getState().persistenceFailure) {
                try {
                    await useTaskStore.getState().retryPersistence();
                } catch (error) {
                    return fail('SAVE_FAILED', error instanceof Error ? error.message : String(error));
                }
            }
            return deps.save();
        },
    });

    const findTask = (id: unknown): Task | NativeHostResult<never> => {
        if (typeof id !== 'string' || !id.trim()) return fail('INVALID_INPUT', 'Task ID is required');
        const task = useTaskStore.getState()._tasksById.get(id);
        return task && !task.deletedAt ? task : fail('TASK_NOT_FOUND', 'Task not found');
    };
    const isTask = (value: Task | NativeHostResult<never>): value is Task => !('ok' in value);


    type EditorForm = { id: string; taskRevision: string; draft: TaskDraft; checklist: ChecklistItem[] };
    const readEditorForm = (input: EditorForm, notFound: string): { task: Task; shown: Task; draft: TaskDraft } | NativeHostResult<never> => {
        const ready = deps.readiness();
        if (!ready.ok) return ready;
        if (!isRecord(input) || Object.keys(input).length !== 4
                || !['id', 'taskRevision', 'draft', 'checklist'].every((key) => Object.prototype.hasOwnProperty.call(input, key))
            || !isNativeJsonWithinBytes(input)
            || typeof input.id !== 'string' || !input.id || input.id.length > 200
            || typeof input.taskRevision !== 'string' || !input.taskRevision || input.taskRevision.length > 200) {
            return fail('INVALID_INPUT', 'A bounded task, revision, draft, and checklist are required');
        }
        const draft = deps.readDraft(input.draft);
        const checklist = readChecklist(input.checklist, true);
        if (!draft || !checklist) return fail('INVALID_INPUT', 'A whole draft and checklist are required');
        const task = useTaskStore.getState()._tasksById.get(input.id);
        if (!task || task.deletedAt || task.purgedAt || isProjectedRecurringTaskId(input.id)
            || deps.isReadOnly(task)) return fail('TASK_NOT_FOUND', notFound);
        if (taskRevisionOf(task) !== input.taskRevision) return fail('STALE_REVISION', 'Task changed since the editor opened');
        return { task, draft, shown: { ...task, ...(taskDraftToUpdatePatch(draft, task, { attachments: task.attachments }) ?? {}), checklist } };
    };

    return {

        getTaskShare(input: EditorForm): NativeHostResult<{ title: string | null; message: string }> {
            const form = readEditorForm(input, 'Task is not shareable');
            if ('ok' in form) return form;
            const { task, shown, draft } = form;
            const state = useTaskStore.getState();
            const t = deps.t();
            const format = createDateFormatter(deps.dateFormatting());
            const notSet = t('common.notSet');
            const flags = resolveFeatureFlags(state.settings);
            const content = buildTaskShare({ task, mergedTask: shown, rawTitle: draft.title,
                prioritiesEnabled: flags.priorities, timeEstimatesEnabled: flags.timeEstimates, t,
                formatDate: (value) => formatTaskEditorDate(value, format, notSet),
                formatDueDate: (value) => formatTaskEditorDate(value, format, notSet, { due: true }),
                formatTimeEstimateLabel: (value) => formatTimeEstimateLabel(value, { t }),
            });
            if (!content) return fail('INVALID_INPUT', 'Task Share has no message');
            const result = { title: content.title ?? null, message: content.message };
            return isNativeJsonWithinBytes(result) ? { ok: true, value: result }
                : fail('INVALID_INPUT', 'Task Share exceeds the native response bound');
        },

        getTaskChecklistProjectBlock(input: EditorForm): NativeHostResult<{ blocked: string | null }> {
            const form = readEditorForm(input, 'Task not found');
            if ('ok' in form) return form;
            const reason = checklistProjectBlockReason(form.shown, useTaskStore.getState().settings);
            return { ok: true, value: { blocked: reason ? deps.t()(reason) : null } };
        },


        getTaskView(input: {
            id: string;
            draft?: TaskDraft;
            checklist?: ChecklistItem[];
            attachments?: Attachment[];
            offset?: number;
            limit?: number;
            revision?: string;
        }): NativeHostResult<NativeTaskView> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isRecord(input) || !isNativeJsonWithinBytes(input)) return fail('INVALID_INPUT', 'A bounded task view request is required');
            const window = { offset: input.offset ?? 0, limit: input.limit ?? NATIVE_HOST_MAX_WINDOW, revision: input.revision };
            const draftInput = input.draft === undefined ? undefined : deps.readDraft(input.draft);
            const checklistInput = input.checklist === undefined ? undefined : readChecklist(input.checklist, true);
            const attachmentsInput = input.attachments === undefined ? undefined : readNativeAttachments(input.attachments);
            if (!isPaging(window) || draftInput === null || checklistInput === null || attachmentsInput === null) {
                return fail('INVALID_INPUT', 'A valid draft and checklist when sent, a window of at most 100 items, and the revision for a later window are required');
            }
            const task = findTask(input.id);
            if (!isTask(task)) return task;
            const state = useTaskStore.getState();
            const t = deps.t();
            const now = new Date();
            const readOnly = deps.isReadOnly(task);
            const draft = draftInput ?? createTaskDraft(task);
            const checklist = checklistInput ?? task.checklist;
            const attachmentsBase = readNativeSavedAttachmentsForView(task.attachments ?? []);
            if (!attachmentsBase) return fail('INVALID_INPUT', 'Saved attachments exceed the native response bound or repeat an ID');
            const shown: Task = readOnly ? task : {
                ...task,
                ...(taskDraftToUpdatePatch(draft, task, { attachments: task.attachments }) ?? {}),
                checklist,
                attachments: readOnly ? task.attachments : attachmentsInput ?? task.attachments,
            };
            const attachments = (readOnly ? attachmentsBase : attachmentsInput ?? attachmentsBase)
                .filter((attachment) => !attachment.deletedAt);
            const flags = resolveFeatureFlags(state.settings);
            const { showStatusField } = getTaskEditorFieldLayout({
                task,
                draft,
                checklist,
                taskEditor: state.settings.gtd?.taskEditor,
                hasProjectSections: getTaskEditorProjectSections(state.sections, draft.projectId).length > 0,
                prioritiesEnabled: flags.priorities,
                timeEstimatesEnabled: flags.timeEstimates,
                contextInputDraft: draft.contexts,
                descriptionDraft: draft.description,
                tagInputDraft: draft.tags,
                visibleAttachmentsLength: attachments.length,
            });
            const format: DateFormatter = createDateFormatter(deps.dateFormatting());
            const notSet = t('common.notSet');
            const rows = buildTaskViewModel({
                task: shown,
                settings: state.settings,
                projects: state.projects,
                sections: readOnly
                    ? getProjectSectionsForView(state._allProjects.find((project) => project.id === task.projectId), state.sections, state._allSections)
                    : getTaskEditorProjectSections(state.sections, draft.projectId),
                areas: state.areas,
                attachments,
                prioritiesEnabled: flags.priorities,
                timeEstimatesEnabled: flags.timeEstimates,
                showStatusField,
                readOnly,
                t,
                formatDate: (value) => formatTaskEditorDate(value, format, notSet),
                formatDueDate: (value) => formatTaskEditorDate(value, format, notSet, { due: true }),
                formatTimeEstimateLabel: (value) => formatTimeEstimateLabel(value, { t }),
                now,
            });
            const revision = `${deps.revision()}:${paramsKey(readOnly ? null : [draft, checklist ?? null, attachmentsInput ?? null])}`;
            if (window.revision !== undefined && window.revision !== revision) {
                return fail('STALE_REVISION', 'The task or the draft changed; read the view again from offset zero');
            }
            const lookup = createMarkdownLinkLookup(state._allTasks, state._allProjects);
            return {
                ok: true,
                value: {
                    version: NATIVE_HOST_CONTRACT_VERSION,
                    revision,
                    id: task.id,
                    readOnly,
                    readOnlyHint: readOnly ? tFallback(t, 'projects.archivedReadOnlyHint', 'Archived project. Reactivate it to edit this task.') : null,
                    rows: rows.map((row): NativeTaskViewRow => {
                        switch (row.type) {
                            case 'field':
                                return row.field === 'startTime' && isThingsEveningPlaceholder(shown)
                                    ? { ...row, value: t('things.evening') } : row;
                            case 'description':
                                return { type: 'description', label: row.label, blocks: resolveMarkdownBlocks(row.markdown, lookup) };
                            case 'checklist':
                                return {
                                    ...row,
                                    total: row.items.length,
                                    items: page(row.items, window).map((item) => ({ ...item, inline: resolveMarkdownInline(item.title, lookup) })),
                                };
                            case 'attachments':
                                return {
                                    type: 'attachments',
                                    label: row.label,
                                    items: row.items.map(({ attachment, title, image, note, disabled }) => ({
                                        id: attachment.id,
                                        kind: attachment.kind,
                                        title,
                                        uri: attachment.uri,
                                        mimeType: attachment.mimeType ?? null,
                                        image,
                                        note,
                                        disabled,
                                    })),
                                };
                            default:
                                return row;
                        }
                    }),
                    markdownLabels: {
                        deletedTask: tFallback(t, 'markdown.referenceDeletedTask', 'deleted task'),
                        deletedProject: tFallback(t, 'markdown.referenceDeletedProject', 'deleted project'),
                        copyCode: tFallback(t, 'markdown.copyCode', 'Copy code'),
                    },
                    checklistBase: toChecklist(task.checklist),
                    attachmentsBase,
                    taskRevision: taskRevisionOf(task),
                },
            };
        },




        editTaskChecklist(input: {
            id: string;
            draft: TaskDraft;
            checklist: ChecklistItem[];
            edit?: NativeTaskChecklistEdit;
        }): NativeHostResult<NativeTaskChecklistEditResult> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isRecord(input) || !isNativeJsonWithinBytes(input)) return fail('INVALID_INPUT', 'A bounded checklist edit is required');
            const draft = deps.readDraft(input.draft);
            const checklist = readChecklist(input.checklist, true);
            const edit = checklist && input.edit !== undefined ? readEdit(input.edit, checklist.length) : undefined;
            if (!draft || !checklist || edit === null) {
                return fail('INVALID_INPUT', 'A whole draft, a bounded checklist, and a valid edit are required');
            }
            const task = findTask(input.id);
            if (!isTask(task)) return task;
            if (deps.isReadOnly(task)) return fail('INVALID_INPUT', 'Task is read-only while its project is archived');
            const result = edit ? applyTaskChecklistEdit(checklist, edit, { newId: generateUUID }) : null;
            if (edit?.kind === 'paste' && (!result || !readChecklist(result.checklist) || !isNativeJsonWithinBytes(result.checklist))) {
                return fail('INVALID_INPUT', 'The paste must fit the current checklist and item limits');
            }
            let nextDraft = draft;
            if (result) {
                const status = getChecklistEditStatus({ taskMode: task.taskMode, status: draft.status, checklist: result.checklist });
                if (status !== draft.status) nextDraft = setTaskDraftField(draft, 'status', status);
            }
            const nextChecklist = result?.checklist ?? checklist;
            return {
                ok: true,
                value: {
                    draft: nextDraft,
                    checklist: nextChecklist,
                    changed: result !== null,
                    focusId: result?.focusId ?? null,
                    field: buildTaskChecklistFieldModel({ checklist: nextChecklist, isReference: nextDraft.status === 'reference', t: deps.t() }),
                },
            };
        },


        async resetTaskChecklist(input: { id: string; requestId: string; taskRevision: string }): Promise<NativeHostResult<{ id: string; checklist: ChecklistItem[] }>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isRecord(input) || !isRevision(input.taskRevision)) return fail('INVALID_INPUT', 'Task ID and the revision the view showed are required');
            const found = findTask(input.id);
            if (!isTask(found)) return found;
            const { taskRevision } = input;
            return receipts.run(input.requestId, JSON.stringify(['resetTaskChecklist', input.id, taskRevision]), async () => {
                const task = useTaskStore.getState()._tasksById.get(input.id);
                if (!task || task.deletedAt) return fail('TASK_NOT_FOUND', 'Task not found');
                if (deps.isReadOnly(task)) return fail('INVALID_INPUT', 'Task is read-only while its project is archived');
                const items = task.checklist ?? [];
                if (items.length === 0 || (task.status !== 'done' && items.every((item) => !item.isCompleted))) {
                    return { ok: true, value: { id: task.id, checklist: toChecklist(items) } };
                }
                const stale = refuseStaleTasks([task.id], { [task.id]: taskRevision });
                if (stale) return stale;
                const written = await runStoreWrite(() => useTaskStore.getState().resetTaskChecklist(task.id));
                return settleWrite(written, { id: task.id, checklist: toChecklist(useTaskStore.getState()._tasksById.get(task.id)?.checklist) });
            });
        },
    };
}
