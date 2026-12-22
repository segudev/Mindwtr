
import {
    planCaptureTask,
    prepareCaptureTask,
    type CaptureAssemblyInput,
    type CaptureTransactionActions,
    type CaptureTransactionOptions,
} from './capture';
import type { DateFormatter } from './date';
import { tFallback, type TranslateFn } from './i18n';
import { isSelectableProjectForTaskAssignment } from './project-utils';
import { buildQuickAddPreviewEntries, formatQuickAddHelp, type QuickAddPreviewEntry, type QuickAddResult } from './quick-add';
import { resolveFeatureFlags } from './resolve-feature-flags';
import type { StoreActionResult } from './store-types';
import { sanitizeAttachmentUriForSyncMerge } from './sync-normalization';
import type { AppSettings, Area, Attachment, Project, Task } from './types';
import { readCaptureDestination, type CaptureDestination } from './capture-destination';
import { getBareHttpUrl } from './attachment-link-utils';

export type CaptureModalParam = string | string[] | undefined;

export type CaptureModalParams = {

    initialProps?: CaptureModalParam;
    initialValue?: CaptureModalParam;

    origin?: CaptureModalParam;

    project?: CaptureModalParam;

    returnTo?: CaptureModalParam;
    text?: CaptureModalParam;
    title?: CaptureModalParam;
};

const URL_INITIAL_TASK_STATUSES = new Set<Task['status']>(['inbox', 'next', 'waiting', 'someday', 'reference']);
const MAX_INITIAL_ATTACHMENTS = 6;

const firstSearchParam = (value: CaptureModalParam): string => {
    if (Array.isArray(value)) return value[0] ?? '';
    return typeof value === 'string' ? value : '';
};

const decodeSearchParam = (value: CaptureModalParam): string => {
    const raw = firstSearchParam(value);
    if (!raw) return '';
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
};

export const sanitizeCaptureReturnToParam = (value: CaptureModalParam): string | null => {
    const decoded = decodeSearchParam(value).trim();
    if (!decoded || !decoded.startsWith('/') || decoded.startsWith('//')) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) return null;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001F\u007F]/.test(decoded)) return null;
    return decoded;
};

const parseInitialPropsJson = (value: CaptureModalParam): Record<string, unknown> => {
    const decoded = decodeSearchParam(value);
    if (!decoded) return {};
    try {
        const parsed = JSON.parse(decoded);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed as Record<string, unknown>;
    } catch {
        return {};
    }
};

export function readCaptureModalInitialDestination(value: CaptureModalParam): CaptureDestination | null | undefined {
    const props = parseInitialPropsJson(value);
    if (props.projectId !== undefined) return readCaptureDestination({ kind: 'project', id: props.projectId,
        ...(props.sectionId !== undefined ? { sectionId: props.sectionId } : {}) });
    if (props.areaId !== undefined) return readCaptureDestination({ kind: 'area', id: props.areaId });
    return undefined;
}

const normalizeInitialTokenList = (value: unknown, prefix?: '@' | '#'): string[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    const seen = new Set<string>();
    const next: string[] = [];
    value.forEach((item) => {
        if (typeof item !== 'string') return;
        const trimmed = item.trim();
        if (!trimmed) return;
        const normalized = prefix && !trimmed.startsWith(prefix) ? `${prefix}${trimmed}` : trimmed;
        const key = normalized.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        next.push(normalized);
    });
    return next.length > 0 ? next : undefined;
};

const sanitizeInitialAttachments = (value: unknown): Attachment[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    const next: Attachment[] = [];
    for (const item of value) {
        if (next.length >= MAX_INITIAL_ATTACHMENTS) break;
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const record = item as Record<string, unknown>;
        if (record.kind !== 'file') continue;
        const id = typeof record.id === 'string' ? record.id.trim() : '';
        const uri = sanitizeAttachmentUriForSyncMerge(record.uri) ?? '';
        if (!id || !uri) continue;
        const now = new Date().toISOString();
        const createdAt = typeof record.createdAt === 'string' && record.createdAt ? record.createdAt : now;
        const attachment: Attachment = {
            id,
            kind: 'file',
            title: typeof record.title === 'string' && record.title.trim() ? record.title.trim() : 'Attachment',
            uri,
            createdAt,
            updatedAt: typeof record.updatedAt === 'string' && record.updatedAt ? record.updatedAt : createdAt,
            localStatus: 'available',
        };
        if (typeof record.mimeType === 'string' && record.mimeType.trim()) {
            attachment.mimeType = record.mimeType.trim();
        }
        if (typeof record.size === 'number' && Number.isFinite(record.size)) {
            attachment.size = record.size;
        }
        next.push(attachment);
    }
    return next.length > 0 ? next : undefined;
};

export function readCaptureModalInitialProps(
    value: CaptureModalParam,
    projects: readonly Project[],
    areas: ReadonlyArray<{ id: string; deletedAt?: string | null }>,
): Partial<Task> {
    const parsed = parseInitialPropsJson(value);
    const next: Partial<Task> = {};

    const attachments = sanitizeInitialAttachments(parsed.attachments);
    if (attachments) next.attachments = attachments;

    if (typeof parsed.description === 'string' && parsed.description.trim()) {
        next.description = parsed.description;
    }

    const tags = normalizeInitialTokenList(parsed.tags, '#');
    if (tags) next.tags = tags;

    const contexts = normalizeInitialTokenList(parsed.contexts, '@');
    if (contexts) next.contexts = contexts;

    const status = typeof parsed.status === 'string' ? parsed.status.trim().toLowerCase() : '';
    if (URL_INITIAL_TASK_STATUSES.has(status as Task['status'])) {
        next.status = status as Task['status'];
    }

    const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    if (projectId && projects.some((project) => project.id === projectId && isSelectableProjectForTaskAssignment(project))) {
        next.projectId = projectId;
    }

    const areaId = typeof parsed.areaId === 'string' ? parsed.areaId.trim() : '';
    if (!next.projectId && areaId && areas.some((area) => area.id === areaId && !area.deletedAt)) {
        next.areaId = areaId;
    }

    return next;
}

export const readCaptureModalInitialText = (params: CaptureModalParams): string => (
    decodeSearchParam(params.initialValue)
    || decodeSearchParam(params.text)
    || decodeSearchParam(params.title)
);

export const readCaptureModalProjectParam = (params: CaptureModalParams): string => decodeSearchParam(params.project).trim();

export const readCaptureModalOrigin = (params: CaptureModalParams): 'system' | 'share' | null => {
    const origin = firstSearchParam(params.origin);
    return origin === 'system' || origin === 'share' ? origin : null;
};

export function buildCaptureModalRequest(input: {

    parsed: QuickAddResult;
    text: string;
    projects: readonly Project[];

    initialProps: Partial<Task>;

    projectParam: string;

    defaultAreaId: string | undefined;
    description: string;
}): { input: CaptureAssemblyInput; options: CaptureTransactionOptions } {
    const { parsed } = input;

    const { description: _shown, ...surfaceProps } = input.initialProps;
    let fallbackProjectTitleToCreate: string | undefined;
    if (!parsed.props.projectId && !parsed.projectTitle && input.projectParam) {
        const ref = input.projectParam.toLowerCase();
        const match = input.projects.find((project) => (
            project.id === input.projectParam || project.title.toLowerCase() === ref
        ));
        if (!match) {
            fallbackProjectTitleToCreate = input.projectParam;
        } else if (isSelectableProjectForTaskAssignment(match)) {
            surfaceProps.projectId = match.id;
        }
    }
    return {
        input: {
            parsed: fallbackProjectTitleToCreate ? { ...parsed, projectTitle: fallbackProjectTitleToCreate } : parsed,
            rawInput: input.text,
            projects: input.projects,
            initialProps: surfaceProps,
            selectedAreaId: input.defaultAreaId,
            starNewTask: false,
        },
        options: {
            transformProps: (props) => {
                const taskProps = { ...props };
                const description = input.description.trim();
                const parsedDescription = typeof taskProps.description === 'string' ? taskProps.description.trim() : '';
                if (description) {
                    taskProps.description = parsedDescription && parsedDescription !== description
                        ? `${description}\n${parsedDescription}`
                        : description;
                }
                return taskProps;
            },
        },
    };
}

type CaptureModalRequest = ReturnType<typeof buildCaptureModalRequest>;

export type CaptureModalLinesOutcome =
    | { kind: 'saved'; count: number }

    | { kind: 'refused'; invalidDateCommands: string[] }

    | { kind: 'failed'; stage: 'validation-rejected' | 'prepare-failed' | 'transaction-rejected' };

type BuildLineRequest = (line: string, projects: readonly Project[]) => Promise<CaptureModalRequest | null>;

export async function checkCaptureModalLines(input: {
    lines: readonly string[];
    projects: readonly Project[];
    buildRequest: BuildLineRequest;
}): Promise<Exclude<CaptureModalLinesOutcome, { kind: 'saved' }> | null> {
    for (const line of input.lines) {
        const request = await input.buildRequest(line, input.projects);
        if (!request) return { kind: 'failed', stage: 'validation-rejected' };
        const plan = planCaptureTask(request.input, request.options);
        if (!plan.success && plan.reason === 'invalid-date-command') {
            return { kind: 'refused', invalidDateCommands: plan.invalidDateCommands };
        }
    }
    return null;
}

export async function saveCaptureModalLines(input: {
    lines: readonly string[];
    projects: readonly Project[];
    buildRequest: BuildLineRequest;
    actions: Pick<CaptureTransactionActions, 'addProject'> & {
        addTasks: (items: { title: string; initialProps: Partial<Task>; captureId?: string }[]) => Promise<StoreActionResult>;
    };

    captureIds?: readonly string[];
    onWrite?: () => void;
}): Promise<CaptureModalLinesOutcome> {
    const refusal = await checkCaptureModalLines(input);
    if (refusal) return refusal;
    const items: { title: string; initialProps: Partial<Task>; captureId?: string }[] = [];
    let projects = input.projects;
    for (const line of input.lines) {
        const request = await input.buildRequest(line, projects);
        if (!request) return { kind: 'failed', stage: 'validation-rejected' };
        const laterLine = items.length > 0;
        const bareUrl = getBareHttpUrl(line);
        const captureInput = laterLine && bareUrl && request.input.initialProps?.attachments
            ? { ...request.input, initialProps: { ...request.input.initialProps, attachments: undefined } }
            : request.input;
        const prepared = await prepareCaptureTask(captureInput, input.actions, request.options);
        if (!prepared.success && prepared.reason === 'invalid-date-command') {
            return { kind: 'refused', invalidDateCommands: prepared.invalidDateCommands };
        }
        if (!prepared.success) return { kind: 'failed', stage: 'prepare-failed' };
        if (laterLine && bareUrl !== prepared.title) delete prepared.props.attachments;
        const captureId = input.captureIds?.[items.length];
        items.push({ title: prepared.title, initialProps: prepared.props, ...(captureId ? { captureId } : {}) });
        if (prepared.createdProject) projects = [...projects, prepared.createdProject];
    }
    input.onWrite?.();
    const result = await input.actions.addTasks(items);
    if (result && typeof result === 'object' && result.success === false) return { kind: 'failed', stage: 'transaction-rejected' };
    return { kind: 'saved', count: items.length };
}

export const planCaptureModalRequest = (request: CaptureModalRequest) => planCaptureTask(request.input, request.options);

export const getCaptureModalCloseTarget = (canGoBack: boolean, returnTo: string | null): 'back' | string => (
    canGoBack ? 'back' : returnTo ?? '/inbox'
);

export const getProjectQuickCaptureReturnToProjectId = (returnTo: string | null | undefined): string | null => {
    if (!returnTo) return null;
    const match = returnTo.match(/^\/projects-screen\?projectId=([^&]+)$/);
    return match ? decodeSearchParam(match[1]) : null;
};

export type CaptureModalAfterSave =

    | { kind: 'close'; returnToPreviousApp: boolean }

    | { kind: 'openInProject'; taskId: string; projectId: string }

    | { kind: 'open'; taskId: string; projectId: string | undefined };

export function resolveCaptureModalAfterSave(input: {
    openAfterSave: boolean;
    taskId: string | undefined;
    projectId: string | undefined;
    returnTo: string | null;
    origin: 'system' | 'share' | null;
}): CaptureModalAfterSave {
    if (input.openAfterSave && input.taskId) {
        const projectId = getProjectQuickCaptureReturnToProjectId(input.returnTo);
        return projectId && input.projectId === projectId
            ? { kind: 'openInProject', taskId: input.taskId, projectId }
            : { kind: 'open', taskId: input.taskId, projectId: input.projectId };
    }
    return { kind: 'close', returnToPreviousApp: input.origin === 'system' };
}

export { getQuickCaptureBulkConfirm as getCaptureModalBulkConfirm } from './quick-capture-model';

export type CaptureModalDraft = {

    text: string;

    description: string;

    showHelp: boolean;

    failed: boolean;
};

export type CaptureModalEdit =

    | { type: 'setText'; value: string }
    | { type: 'setDescription'; value: string }

    | { type: 'toggleHelp' };

export function createCaptureModalDraft(params: CaptureModalParams, initialProps: Partial<Task>): CaptureModalDraft {
    return {
        text: readCaptureModalInitialText(params),
        description: String(initialProps.description ?? ''),
        showHelp: false,
        failed: false,
    };
}

export function applyCaptureModalEdit(draft: CaptureModalDraft, edit: CaptureModalEdit): CaptureModalDraft | null {
    switch (edit.type) {
        case 'setText':
            return { ...draft, text: edit.value };
        case 'setDescription':
            return { ...draft, description: edit.value };
        case 'toggleHelp':
            return { ...draft, showHelp: !draft.showHelp };
        default:
            return null;
    }
}

export type CaptureModalView = {
    title: string;

    hideKeyboard: string;
    help: { toggle: string; text: string | null; edit: CaptureModalEdit };
    input: { value: string; placeholder: string };

    preview: QuickAddPreviewEntry[];

    attachments: { label: string; titles: string[] } | null;

    description: { label: string; placeholder: string; value: string } | null;
    error: string | null;
    actions: { cancel: string; saveAndEdit: string; save: string };
};

export function buildCaptureModalView(draft: CaptureModalDraft, context: {
    t: TranslateFn;
    settings: AppSettings;
    projects: readonly Project[];
    areas: readonly Area[];

    initialProps: Partial<Task>;

    parsed: QuickAddResult;
    formatDate: DateFormatter;
}): CaptureModalView {
    const { t, settings } = context;
    const flags = resolveFeatureFlags(settings);
    const title = draft.text.trim();
    const attachments = context.initialProps.attachments ?? [];
    const initialDescription = String(context.initialProps.description ?? '');
    return {
        title: t('nav.addTask'),
        hideKeyboard: tFallback(t, 'common.hideKeyboard', 'Hide keyboard'),
        help: {
            toggle: '?',
            text: draft.showHelp ? formatQuickAddHelp(t('quickAdd.help'), flags) : null,
            edit: { type: 'toggleHelp' },
        },
        input: { value: draft.text, placeholder: t('quickAdd.example') },
        preview: title
            ? buildQuickAddPreviewEntries(context.parsed, {
                t, projects: context.projects, areas: context.areas, rawInput: draft.text, formatDate: context.formatDate,
            })
            : [],
        attachments: attachments.length > 0
            ? { label: tFallback(t, 'attachments.title', 'Attachments'), titles: attachments.map((attachment) => attachment.title) }
            : null,
        description: initialDescription.trim() || draft.description.trim()
            ? { label: t('taskEdit.descriptionLabel'), placeholder: t('taskEdit.descriptionPlaceholder'), value: draft.description }
            : null,
        error: draft.failed ? tFallback(t, 'task.addFailed', 'Failed to add task') : null,
        actions: { cancel: t('common.cancel'), saveAndEdit: t('quickAdd.saveAndEdit'), save: t('common.save') },
    };
}
