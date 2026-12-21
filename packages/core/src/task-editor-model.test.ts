import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDateFormatter } from './date';
import { loadTranslations } from './i18n/i18n-loader';
import { createTaskDraft, setTaskDraftField, type TaskDraft, type TaskDraftField } from './task-draft';
import { DEFAULT_TASK_EDITOR_HIDDEN, DEFAULT_TASK_EDITOR_ORDER, TASK_EDITOR_SECTION_ORDER } from './task-editor-layout';
import {
    applyTaskDraftPatch,
    buildTaskEditorModel,
    buildTaskEditUpdatePatch,
    clearInvalidTaskDraftSection,
    countTaskEditorFilledFields,
    getTaskEditorFieldLayout,
    getTaskEditorMonthlyPattern,
    getTaskEditorSuggestions,
    getTaskEditorBackdatedCompletionStart,
    getTaskEditorDisplayValues,
    resolveTaskEditorBackdatedCompletion,
    toggleTaskEditorToken,
    TASK_EDITOR_DISPLAY_FIELDS,
    type TaskEditDraftOverrides,
    type TaskEditorFieldLayoutInput,
} from './task-editor-model';
import type { TaskTokenUsage } from './task-token-usage';
import type { Area, Attachment, Project, Section, Task, TaskEditorFieldId } from './types';

type Edit = {
    ops?: Array<[TaskDraftField, unknown]>;
    inputs?: { contextInputDraft?: string; tagInputDraft?: string; descriptionDraft?: string };
    overrides?: TaskEditDraftOverrides;
    checklist?: 'append' | 'clear';
    removeAttachments?: boolean;
};

const fixture = JSON.parse(
    readFileSync(new URL('./task-editor-model.seed.json', import.meta.url), 'utf8'),
) as {
    timeZone: string;
    now: string;
    tasks: Task[];
    edits: Record<string, Edit>;
    suggestions: { contexts: string[]; contextUsage: TaskTokenUsage[] };
    patches: Record<string, Array<[string, unknown]> | null>;
};

const CREATED = '2026-09-01T00:00:00.000Z';
const tasksById = new Map(fixture.tasks.map((task) => [task.id, task]));

describe('backdated completion picker policy', () => {
    const next: Task = { id: 'backdate', title: 'Task', status: 'next', tags: [], contexts: [],
        createdAt: CREATED, updatedAt: '2026-09-20T11:15:30.123Z' };

    it('starts from draft completion, saved Done update time, or a fresh clock at open', () => {
        const draft = createTaskDraft(next);
        expect(getTaskEditorBackdatedCompletionStart(next, draft)).toEqual({
            initialValue: null, initialTimeSpentMinutes: null,
        });
        const done = { ...next, status: 'done' as const };
        expect(getTaskEditorBackdatedCompletionStart(done, createTaskDraft(done)).initialValue).toBe(done.updatedAt);
        const imported = { ...done, updatedAt: '2026-09-20T07:15:30.123-04:00' };
        expect(getTaskEditorBackdatedCompletionStart(imported, createTaskDraft(imported)).initialValue)
            .toBe(done.updatedAt);
        expect(getTaskEditorBackdatedCompletionStart({ ...done, updatedAt: 'not-a-date' }, draft).initialValue)
            .toBeNull();
        const picked = applyTaskDraftPatch(draft, { status: 'done', completedAt: '2026-09-18T09:30:45.321Z',
            timeSpentMinutes: 100_001 });
        expect(getTaskEditorBackdatedCompletionStart(next, picked)).toEqual({
            initialValue: '2026-09-18T09:30:45.321Z', initialTimeSpentMinutes: 100_000,
        });
        const reverted = applyTaskDraftPatch(picked, { status: 'next' });
        expect(getTaskEditorBackdatedCompletionStart(done, reverted).initialValue).toBe(done.updatedAt);
    });

    it('resolves an instant and optional digits without changing an unoffered total', () => {
        const instant = '2026-09-18T09:30:45.321Z';
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant })).toEqual({
            status: 'done', completedAt: instant,
        });
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant, timeSpentText: '45 minutes' }))
            .toMatchObject({ timeSpentMinutes: 45 });
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant, timeSpentText: '' }))
            .toEqual({ status: 'done', completedAt: instant, timeSpentMinutes: undefined });
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant, timeSpentText: '0' })?.timeSpentMinutes)
            .toBeUndefined();
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant, timeSpentText: '100001' })?.timeSpentMinutes)
            .toBe(100_000);
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: '2026-09-18' })).toBeNull();
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: '2026-02-30T09:30:00.000Z' })).toBeNull();
        expect(resolveTaskEditorBackdatedCompletion({ completedAt: instant, timeSpentText: null as never })).toBeNull();
    });
});


const applyEdit = (task: Task, edit: Edit) => {
    let draft = createTaskDraft(task);
    for (const [field, value] of edit.ops ?? []) draft = setTaskDraftField(draft, field, (value ?? undefined) as never);
    const checklist = edit.checklist === 'append'
        ? [...(task.checklist ?? []), { id: 'blank', title: '  ', isCompleted: false }, { id: 'new', title: 'New item', isCompleted: true }]
        : edit.checklist === 'clear' ? [] : task.checklist;
    const newAttachment: Attachment = {
        id: 'att-new', kind: 'link', title: 'att-new', uri: 'https://example.com/att-new', createdAt: CREATED, updatedAt: CREATED,
    };
    const attachments = edit.removeAttachments
        ? (task.attachments ?? [newAttachment]).map((entry) => ({ ...entry, deletedAt: '2026-09-23T14:00:00.000Z' }))
        : task.attachments;
    return {
        draft,
        checklist,
        attachments,
        contextInputDraft: edit.inputs?.contextInputDraft ?? draft.contexts,
        tagInputDraft: edit.inputs?.tagInputDraft ?? draft.tags,
        descriptionDraft: edit.inputs?.descriptionDraft ?? draft.description,
    };
};

const encodePatch = (patch: Partial<Task> | null) => patch === null
    ? null
    : Object.entries(patch).map(([key, value]) => [key, value === undefined ? '<undefined>' : value]);

describe('task editor save patch', () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = fixture.timeZone;
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(fixture.now));
    });
    afterAll(() => {
        vi.useRealTimers();
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });

    it('composes the save patch of every edit, with explicit legacy reminder intent', () => {
        const patches = Object.fromEntries(Object.keys(fixture.patches).map((key) => {
            const [taskId, editName] = key.split('|');
            const task = tasksById.get(taskId)!;
            const edit = fixture.edits[editName];
            const state = applyEdit(task, edit);
            return [key, encodePatch(buildTaskEditUpdatePatch(state, task, edit.overrides))];
        }));
        expect(JSON.stringify(patches)).toBe(JSON.stringify(fixture.patches));
    });
});

describe('task editor suggestions', () => {
    it('suggests matching tokens by usage, ignoring case, and edits the input', () => {
        const { suggestions } = fixture;
        const matches = (text: string) => getTaskEditorSuggestions({
            field: 'contexts', text, limit: 4, knownTokens: suggestions.contexts, usage: suggestions.contextUsage, people: [], tasks: [],
        }).matches.map(({ value }) => value);

        expect(matches('@o')).toEqual(['@office', '@office-2', '@outdoors', '@home']);
        expect(matches('')).toEqual([]);
        expect(matches('@O')).toEqual(matches('@o'));
        expect(toggleTaskEditorToken('@home, @o', '@home', '@')).toBe('@o');
    });

    it('matches RN creation eligibility, including exact names omitted from suggestions', () => {
        for (const [text, expected] of [
            ['', false], ['   ', false], ['Ada', true], [' ada ', true],
            ['İpek', true], ['i\u0307pek', true], ['New Person', true],
        ] as const) {
            const people = ['Ada', 'İpek'].map((name, index) => ({
                id: String(index), name, createdAt: CREATED, updatedAt: CREATED,
            }));
            const result = getTaskEditorSuggestions({
                field: 'assignedTo', text, limit: 4, knownTokens: [], usage: [], people, tasks: [],
            });
            expect(result.canCreatePerson).toBe(expected);
        }
    });
});

describe('task editor model rules', () => {
    it('selects Custom for the last weekday of a month', () => {
        expect(getTaskEditorMonthlyPattern(
            'monthly', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', new Date(2026, 0, 30),
        )).toBe('custom');
    });

    it.each(['1', '2', '3', '4', '-1'])(
        'selects Custom for positioned weekdays at position %s',
        (position) => {
            expect(getTaskEditorMonthlyPattern(
                'monthly', `FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=${position}`, new Date(2026, 0, 30),
            )).toBe('custom');
        },
    );

    it('selects Custom for a plain weekday, but Date for the anchor day', () => {
        const anchor = new Date(2026, 0, 30);
        expect(getTaskEditorMonthlyPattern('monthly', 'FREQ=MONTHLY;BYDAY=MO', anchor)).toBe('custom');
        expect(getTaskEditorMonthlyPattern('monthly', 'FREQ=MONTHLY', anchor)).toBe('date');
        expect(getTaskEditorMonthlyPattern('monthly', 'FREQ=MONTHLY;BYMONTHDAY=30', anchor)).toBe('date');
        expect(getTaskEditorMonthlyPattern('monthly', 'FREQ=MONTHLY;BYMONTHDAY=29', anchor)).toBe('custom');
        expect(getTaskEditorMonthlyPattern('weekly', 'FREQ=WEEKLY;BYDAY=MO', anchor)).toBe('date');
    });

    const task: Task = {
        id: 't', title: 'Task', status: 'next', tags: [], contexts: [], createdAt: CREATED, updatedAt: CREATED,
    };
    const layoutOf = (overrides: Partial<TaskEditorFieldLayoutInput> & { taskPatch?: Partial<Task> }) => {
        const { taskPatch, ...rest } = overrides;
        const current = { ...task, ...taskPatch };
        const draft = createTaskDraft(current);
        const layout = getTaskEditorFieldLayout({
            task: current, draft, checklist: current.checklist, taskEditor: undefined, hasProjectSections: false,
            prioritiesEnabled: true, timeEstimatesEnabled: true, contextInputDraft: draft.contexts,
            descriptionDraft: draft.description, tagInputDraft: draft.tags, visibleAttachmentsLength: 0, ...rest,
        });
        return { ...layout, all: TASK_EDITOR_SECTION_ORDER.flatMap((id) => layout.sections[id]) };
    };

    it('puts visible notes and dates first on Android and honors editor customization', () => {
        const defaults = layoutOf({ compactSchedule: true });
        expect(defaults.sections.basic.slice(0, 3)).toEqual(['description', 'startTime', 'dueDate']);
        expect(new Set(defaults.all).size).toBe(defaults.all.length);
        const custom = layoutOf({ compactSchedule: true, taskEditor: { hidden: ['startTime'], sections: { description: 'details' } } });
        expect(custom.all).not.toContain('startTime');
        expect(custom.sections.details).toContain('description');
        expect(custom.sections.basic[0]).toBe('dueDate');
        const taskEditor = { order: ['project', 'status'] as TaskEditorFieldId[] };
        expect(layoutOf({ compactSchedule: true, taskEditor }).sections).toEqual(layoutOf({ taskEditor }).sections);
        const reference = layoutOf({ compactSchedule: true, taskPatch: { status: 'reference' } });
        expect(reference.all).not.toContain('dueDate');
        expect(reference.all).not.toContain('startTime');
    });

    it('shows the section field only inside a project, when sections exist or one is chosen', () => {
        expect(layoutOf({ hasProjectSections: true }).all).not.toContain('section');
        expect(layoutOf({ taskPatch: { projectId: 'p' } }).all).not.toContain('section');
        expect(layoutOf({ taskPatch: { projectId: 'p' }, hasProjectSections: true }).all).toContain('section');
        const hidden = { hidden: ['section' as TaskEditorFieldId] };
        expect(layoutOf({ taskPatch: { projectId: 'p' }, hasProjectSections: true, taskEditor: hidden }).all).not.toContain('section');
        expect(layoutOf({ taskPatch: { projectId: 'p', sectionId: 's' }, taskEditor: hidden }).all).toContain('section');

        const migrated = { defaultsVersion: 5, hidden: [...DEFAULT_TASK_EDITOR_HIDDEN] };
        expect(layoutOf({ taskPatch: { projectId: 'p' }, hasProjectSections: true, taskEditor: migrated }).all).toContain('section');
    });

    it('keeps Reference status and an empty checklist editable while hiding action metadata', () => {
        const reference = { status: 'reference' as const, dueDate: '2026-10-01', priority: 'high' as const, contexts: ['@a'] };
        const plain = layoutOf({ taskPatch: reference });
        for (const field of ['dueDate', 'startTime', 'priority'] as const) {
            expect(plain.all).not.toContain(field);
        }
        expect(plain.showStatusField).toBe(true);
        expect(plain.all).toEqual(expect.arrayContaining(['status', 'contexts', 'checklist']));
        const hidden = layoutOf({ taskPatch: reference, taskEditor: { hidden: ['status', 'checklist'] } });
        expect(hidden.all).not.toContain('status');
        expect(hidden.all).not.toContain('checklist');
        const withItems = layoutOf({ taskPatch: { ...reference, checklist: [{ id: 'c', title: 'Item', isCompleted: false }] } });
        expect(withItems.all).toContain('checklist');
    });

    it('reveals the person field for Waiting unless the layout hides it explicitly', () => {
        expect(layoutOf({}).all).not.toContain('assignedTo');
        expect(layoutOf({ taskPatch: { status: 'waiting' } }).all).toContain('assignedTo');
        expect(layoutOf({ taskPatch: { status: 'waiting' }, taskEditor: { hidden: ['assignedTo'] } }).all).not.toContain('assignedTo');
    });

    it('reveals Waiting person with saved defaults but respects a customized hidden list', () => {
        const defaults = { defaultsVersion: 5, hidden: [...DEFAULT_TASK_EDITOR_HIDDEN].reverse() };
        const waiting = setTaskDraftField(createTaskDraft(task), 'status', 'waiting');
        expect(layoutOf({ draft: waiting, taskEditor: defaults }).all).toContain('assignedTo');
        expect(layoutOf({ taskPatch: { status: 'waiting' }, draft: null, taskEditor: defaults }).all).toContain('assignedTo');
        expect(layoutOf({ taskEditor: defaults }).all).not.toContain('assignedTo');
        for (const taskEditor of [
            { ...defaults, order: [...DEFAULT_TASK_EDITOR_ORDER] },
            { ...defaults, hidden: ['assignedTo' as const] },
            { hidden: [...DEFAULT_TASK_EDITOR_HIDDEN] },
        ]) {
            expect(layoutOf({ draft: waiting, taskEditor }).all).not.toContain('assignedTo');
        }
    });

    it('shows a hidden field that holds a value and drops a disabled feature even with one', () => {
        expect(layoutOf({ taskPatch: { location: 'Desk' } }).all).toContain('location');
        expect(layoutOf({ taskPatch: { location: '  ' } }).all).not.toContain('location');
        const valued = { priority: 'high' as const, timeEstimate: '30min' as const };
        expect(layoutOf({ taskPatch: valued }).all).toEqual(expect.arrayContaining(['priority', 'timeEstimate']));
        const off = layoutOf({ taskPatch: valued, prioritiesEnabled: false, timeEstimatesEnabled: false }).all;
        expect(off).not.toContain('priority');
        expect(off).not.toContain('timeEstimate');
    });

    it('reads typed text for contexts, tags and notes', () => {
        expect(layoutOf({ taskEditor: { hidden: ['contexts'] }, contextInputDraft: '@typing' }).all).toContain('contexts');
        expect(layoutOf({ taskEditor: { hidden: ['contexts'] }, contextInputDraft: ' ' }).all).not.toContain('contexts');
    });

    it('shows priority by default on fresh and v5 migrated defaults, and keeps cleared hidden fields visible mid-edit (#1630)', () => {
        expect(layoutOf({}).sections.organization).toContain('priority');
        const legacyV5 = { defaultsVersion: 5, hidden: ['section', 'priority', 'energyLevel', 'timeEstimate', 'assignedTo', 'location'] as TaskEditorFieldId[] };
        expect(layoutOf({ taskEditor: legacyV5 }).sections.organization).toContain('priority');

        const explicitHide = { order: [...DEFAULT_TASK_EDITOR_ORDER], hidden: [...DEFAULT_TASK_EDITOR_HIDDEN, 'priority'] as TaskEditorFieldId[] };
        expect(layoutOf({ taskEditor: explicitHide }).all).not.toContain('priority');

        const clearedDraft = setTaskDraftField(createTaskDraft({ ...task, priority: 'high' }), 'priority', '');
        expect(layoutOf({ taskPatch: { priority: 'high' }, draft: clearedDraft, taskEditor: explicitHide }).sections.organization).toContain('priority');
    });

    it('applies status first so an explicit completion time or star survives its cascade', () => {
        const draft = createTaskDraft(task);
        expect(applyTaskDraftPatch(draft, { completedAt: '2026-09-20T10:00:00.000Z', status: 'done' }))
            .toMatchObject({ status: 'done', completedAt: '2026-09-20T10:00:00.000Z' });

        expect(applyTaskDraftPatch(draft, { status: 'done', completedAt: '2026-09-20T10:00:00.000Z' }))
            .toMatchObject({ status: 'done', completedAt: '2026-09-20T10:00:00.000Z' });

        expect(applyTaskDraftPatch(draft, { focusedToday: true, status: 'inbox' }))
            .toMatchObject({ status: 'next', focusedToday: true });
        const done = createTaskDraft({ ...task, status: 'done', completedAt: '2026-09-20T10:00:00.000Z' });
        expect(applyTaskDraftPatch(done, { status: 'next' })).toMatchObject({ status: 'next', completedAt: '' });
    });

    it('drops a section that is not a live section of the chosen project', () => {
        const draft: TaskDraft = { ...createTaskDraft(task), projectId: 'p', sectionId: 's' };
        const sections = [{ id: 's', projectId: 'p' }, { id: 'gone', projectId: 'p', deletedAt: CREATED }];
        expect(clearInvalidTaskDraftSection(draft, sections)).toBe(draft);
        expect(clearInvalidTaskDraftSection({ ...draft, projectId: 'other' }, sections).sectionId).toBe('');
        expect(clearInvalidTaskDraftSection({ ...draft, sectionId: 'gone' }, sections).sectionId).toBe('');
    });
});


describe('task editor model calendar preview hint', () => {
    it('adds the original RN daily hint and clears it with the draft recurrence', () => {
        const task: Task = { id: 'preview', title: 'Preview', status: 'next', tags: [], contexts: [],
            dueDate: '2026-10-01', recurrence: { rule: 'daily', strategy: 'strict' },
            createdAt: CREATED, updatedAt: CREATED };
        const input = { task, draft: createTaskDraft(task), settings: {}, projects: [], sections: [], areas: [], tasks: [task],
            people: [], contexts: [], tags: [], t: (key: string) => key, now: new Date('2026-09-27T12:00:00.000Z'),
            formatDate: createDateFormatter({ language: 'en', dateFormat: 'system', timeFormat: 'system', systemLocale: 'en-US' }) };
        expect(buildTaskEditorModel(input).fields.recurrence.calendarPreviewHint).toBe('Next calendar preview: Oct 2, 2026.');
        expect(buildTaskEditorModel({ ...input, draft: { ...input.draft, recurrence: '', recurrenceRRule: '' } })
            .fields.recurrence.calendarPreviewHint).toBe('');
    });
});

describe('task editor filled-field count', () => {
    it('counts a due date moved into Scheduling and opens the section', () => {
        const task: Task = { id: 'due-only', title: 'Due only', status: 'next', tags: [], contexts: [],
            dueDate: '2026-10-01', createdAt: CREATED, updatedAt: CREATED };
        const draft = createTaskDraft(task);
        expect(countTaskEditorFilledFields(['dueDate'], { draft, checklist: undefined, attachments: undefined })).toBe(1);
        expect(countTaskEditorFilledFields(['dueDate'], { draft: { ...draft, dueDate: '' }, checklist: undefined, attachments: undefined })).toBe(0);
        const model = buildTaskEditorModel({ task, draft, settings: { gtd: { taskEditor: { sections: { dueDate: 'scheduling' } } } },
            projects: [], sections: [], areas: [], tasks: [task], people: [], contexts: [], tags: [], t: (key: string) => key,
            now: new Date('2026-09-27T12:00:00.000Z'),
            formatDate: createDateFormatter({ language: 'en', dateFormat: 'system', timeFormat: 'system', systemLocale: 'en-US' }) });
        const scheduling = model.layout.sections.find((section) => section.id === 'scheduling');
        expect(scheduling?.fields).toContain('dueDate');
        expect(scheduling).toMatchObject({ filledCount: 1, open: true });
    });
});

describe('task editor display values (#1302)', () => {
    const formatDate = createDateFormatter({ language: 'en', dateFormat: 'system', timeFormat: 'system', systemLocale: 'en-US' });
    const now = new Date('2026-09-27T12:00:00.000Z');
    const project: Project = { id: 'p1', title: 'Launch', status: 'active', color: '#123456', order: 0, tagIds: [], createdAt: CREATED, updatedAt: CREATED };
    const area: Area = { id: 'a1', name: 'Work', order: 0, createdAt: CREATED, updatedAt: CREATED };
    const section: Section = { id: 's1', projectId: 'p1', title: 'Week 1', order: 0, createdAt: CREATED, updatedAt: CREATED };
    let t: (key: string) => string = (key) => key;
    beforeAll(async () => {
        const english = await loadTranslations('en');
        t = (key) => english[key] || key;
    });
    const display = (extra: Partial<Task>) => {
        const task: Task = { id: 'd', title: 'Display', status: 'next', tags: [], contexts: [], createdAt: CREATED, updatedAt: CREATED, ...extra };
        return getTaskEditorDisplayValues({ draft: createTaskDraft(task), projects: [project], sections: [section], areas: [area], t, formatDate, now });
    };

    it('gives every single-value field one fixed-shape value', () => {
        const values = display({});
        expect(Object.keys(values)).toEqual([...TASK_EDITOR_DISPLAY_FIELDS]);
        for (const field of TASK_EDITOR_DISPLAY_FIELDS) expect(Object.keys(values[field]).sort(), field).toEqual(['text', 'tone']);
        expect(values).toEqual({
            status: { text: 'Next', tone: 'value' },
            destination: { text: 'None', tone: 'placeholder' },
            section: { text: 'No Section', tone: 'placeholder' },
            startTime: { text: 'Not set', tone: 'placeholder' },
            dueDate: { text: 'Not set', tone: 'placeholder' },
            reviewAt: { text: 'Not set', tone: 'placeholder' },
            recurrence: { text: 'None', tone: 'placeholder' },
            priority: { text: 'None', tone: 'placeholder' },
            energyLevel: { text: 'None', tone: 'placeholder' },
            timeEstimate: { text: 'None', tone: 'placeholder' },
            assignedTo: { text: 'None', tone: 'placeholder' },
        });
    });

    it('prints filled values the way the destination picker and editor dates already do', () => {
        expect(display({ status: 'waiting', projectId: 'p1', sectionId: 's1', startTime: '2026-10-01T09:30:00',
            dueDate: '2026-10-02', reviewAt: '2026-10-03', recurrence: { rule: 'weekly', strategy: 'fluid' },
            priority: 'urgent', energyLevel: 'high', timeEstimate: '30min', assignedTo: '  Sam  ' })).toEqual({
            status: { text: 'Waiting', tone: 'value' },
            destination: { text: 'Launch', tone: 'value' },
            section: { text: 'Week 1', tone: 'value' },
            startTime: { text: '10/01/2026 9:30 AM', tone: 'value' },
            dueDate: { text: '10/02/2026', tone: 'value' },
            reviewAt: { text: '10/03/2026', tone: 'value' },
            recurrence: { text: 'Weekly · after completion', tone: 'value' },
            priority: { text: 'Urgent', tone: 'value' },
            energyLevel: { text: 'High energy', tone: 'value' },
            timeEstimate: { text: '30m', tone: 'value' },
            assignedTo: { text: 'Sam', tone: 'value' },
        });
        expect(display({ areaId: 'a1' }).destination).toEqual({ text: 'Work', tone: 'value' });
        expect(display({ status: 'archived' }).status).toEqual({ text: 'Archived', tone: 'value' });
    });

    it('marks only an overdue due date on an open task as danger', () => {
        expect(display({ dueDate: '2026-09-20' }).dueDate.tone).toBe('danger');
        expect(display({ dueDate: '2026-09-20', status: 'done' }).dueDate.tone).toBe('value');
        expect(display({ dueDate: '2026-10-20' }).dueDate.tone).toBe('value');
        expect(display({ startTime: '2026-09-20' }).startTime.tone).toBe('value');
    });
});
