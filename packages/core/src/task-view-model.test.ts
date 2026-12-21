import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTranslations } from './i18n/i18n-loader';
import { parseMarkdownBlocks } from './markdown-blocks';
import {
    applyTaskChecklistEdit,
    buildTaskChecklistFieldModel,
    getChecklistEditStatus,
    reorderChecklistItems,
} from './task-checklist-model';
import { buildTaskViewModel, type TaskViewModelInput } from './task-view-model';
import type { Attachment, ChecklistItem, Project, Section, Task } from './types';
import { clearAttachmentUploadGiveUps, recordNeverUploadedAttachmentRefusal } from './attachment-upload-refusal';


let t: (key: string) => string = (key) => key;
const originalTimezone = process.env.TZ;
beforeAll(async () => {

    process.env.TZ = 'UTC';
    const english = await loadTranslations('en');
    t = (key) => english[key] || key;
});
afterAll(() => {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
});


const ids = () => {
    let next = 0;
    return () => `uuid-${++next}`;
};


describe('Markdown blocks', () => {
    it('keeps each block\'s first line and the line after it', () => {
        expect(parseMarkdownBlocks('a\nb\n\n- x\n- y\n```\ncode').map(({ type, start, end }) => [type, start, end])).toEqual([
            ['paragraph', 0, 2], ['blank', 2, 3], ['bulletList', 3, 5], ['code', 5, 7],
        ]);
    });
});

describe('checklist edits', () => {
    const list: ChecklistItem[] = [{ id: 'a', title: 'A', isCompleted: false }, { id: 'b', title: 'B', isCompleted: true }];
    it('reorders within range only', () => {
        expect(reorderChecklistItems(list, 0, 1).map((item) => item.id)).toEqual(['b', 'a']);
        expect(reorderChecklistItems(list, 0, 2)).toBe(list);
        expect(reorderChecklistItems(undefined, 0, 1)).toEqual([]);
    });
    it('makes no change where React Native makes none', () => {
        const newId = ids();
        expect(applyTaskChecklistEdit(list, { kind: 'move', from: 0, to: -1 }, { newId })).toBeNull();
        expect(applyTaskChecklistEdit(list, { kind: 'move', from: 1, to: 1 }, { newId })).toBeNull();
        expect(applyTaskChecklistEdit(list, { kind: 'append', title: '  ' }, { newId })).toBeNull();
        expect(applyTaskChecklistEdit(list, { kind: 'rename', index: 5, text: 'a\nb' }, { newId })).toBeNull();
    });
    it('focuses the new empty item', () => {
        expect(applyTaskChecklistEdit(list, { kind: 'add' }, { newId: () => 'new' })).toEqual({
            checklist: [...list, { id: 'new', title: '', isCompleted: false }],
            focusId: 'new',
        });
    });
    it('lets every item finish a list task, except a Reference list, which keeps its status', () => {
        const allDone = list.map((item) => ({ ...item, isCompleted: true }));
        expect(getChecklistEditStatus({ taskMode: 'list', status: 'reference', checklist: allDone })).toBe('reference');
        expect(getChecklistEditStatus({ taskMode: 'list', status: 'someday', checklist: allDone })).toBe('done');
        expect(getChecklistEditStatus({ taskMode: 'list', status: 'waiting', checklist: allDone })).toBe('done');
    });
});


describe('a Reference list ticks like a checklist (#1416)', () => {
    const list: ChecklistItem[] = [{ id: 'a', title: 'Alien', isCompleted: true }, { id: 'b', title: 'Brazil', isCompleted: false }];
    const viewRow = (readOnly: boolean) => buildTaskViewModel({
        task: { status: 'reference', checklist: list }, projects: [], sections: [], areas: [], attachments: [],
        prioritiesEnabled: false, timeEstimatesEnabled: false, showStatusField: false, readOnly,
        t: (key) => key, formatDate: (value) => value, formatDueDate: (value) => value, formatTimeEstimateLabel: (value) => value,
    }).find((row) => row.type === 'checklist');

    it('gives the Form tab field checkboxes, strikes a checked entry and offers Reset', () => {
        const field = buildTaskChecklistFieldModel({ checklist: list, isReference: true, t: (key) => key });
        expect(field).not.toHaveProperty('bullets');
        expect(field.label).toBe('taskEdit.tab.list');
        expect(field.canReset).toBe(true);
        expect(field.items.map((item) => [item.completed, item.struck])).toEqual([[true, true], [false, false]]);
        expect(buildTaskChecklistFieldModel({ checklist: [], isReference: true, t: (key) => key }).canReset).toBe(false);
    });

    it('makes the View tab entries tappable, and a read-only list still names each state', () => {
        const editable = viewRow(false);
        expect(editable).not.toHaveProperty('bullets');
        expect(editable).toMatchObject({ type: 'checklist', tappable: true, add: { label: 'taskEdit.addItem' } });
        const readOnly = viewRow(true);
        expect(readOnly).toMatchObject({ tappable: false, add: null });
        expect(readOnly?.type === 'checklist' && readOnly.items.map((item) => item.accessibilityLabel))
            .toEqual(['Alien. common.done', 'Brazil. status.active']);
    });

    it('keeps pasted - [x] entries checked', () => {
        const result = applyTaskChecklistEdit([{ id: 'a', title: '', isCompleted: false }], { kind: 'rename', index: 0, text: '- [x] Alien\n- [ ] Brazil\n- [x] Casablanca' }, { newId: ids() });
        expect(result?.checklist.map((item) => [item.title, item.isCompleted])).toEqual([['Alien', true], ['Brazil', false], ['Casablanca', true]]);
    });
});

describe('effective reminders in the task View tab', () => {
    it.each([['inherit', 'skip', true], ['inherit', 'send', false], ['send', 'skip', false], ['skip', 'send', true]] as const)(
        'shows suppression for policy %s and default %s: %s', (reminderPolicy, taskReminderDefault, skipped) => {
            const rows = buildTaskViewModel({
                task: { status: 'next', dueDate: '2026-10-15T10:00', reminderPolicy, suppressMindwtrReminders: true },
                settings: { taskReminderDefault }, projects: [], sections: [], areas: [], attachments: [],
                prioritiesEnabled: false, timeEstimatesEnabled: false, showStatusField: false, readOnly: true,
                t: (key) => key, formatDate: (value) => value, formatDueDate: (value) => value, formatTimeEstimateLabel: (value) => value,
            });
            expect(rows.some((row) => row.type === 'field' && row.field === 'reminders')).toBe(skipped);
        },
    );
});


describe('Preview completion presentation', () => {
    const rows = (task: Partial<Task>, options: Partial<TaskViewModelInput> = {}) => buildTaskViewModel({
        task, projects: [], sections: [], areas: [], attachments: [], prioritiesEnabled: false,
        timeEstimatesEnabled: false, showStatusField: true, readOnly: false, t,
        formatDate: (value) => value, formatDueDate: (value) => value, formatTimeEstimateLabel: String, ...options,
    });
    it('uses the translated label only for actionable editable tasks with a visible status', () => {
        for (const status of ['inbox', 'next', 'waiting', 'someday'] satisfies Task['status'][]) {
            const statusRow = rows({ id: 'task', status }).find((row) => row.type === 'status');
            expect(statusRow?.type === 'status' && statusRow.completeLabel).toBe(t('review.markDone'));
        }
        for (const status of ['reference', 'done', 'archived'] satisfies Task['status'][]) {
            expect(rows({ id: 'task', status }).some((row) => row.type === 'status' && row.completeLabel)).toBe(false);
        }
        for (const task of [{ id: 'task', status: 'next', deletedAt: 'deleted' }, { id: 'task', status: 'next', purgedAt: 'purged' },
            { id: 'task', status: 'next', isProjectedRecurringTask: true, sourceTaskId: 'source' }] satisfies Array<Partial<Task> & { isProjectedRecurringTask?: boolean; sourceTaskId?: string }>) {
            expect(rows(task).some((row) => row.type === 'status' && row.completeLabel)).toBe(false);
        }
        expect(rows({ status: 'next' }, { readOnly: true }).some((row) => row.type === 'status' && row.completeLabel)).toBe(false);
        expect(rows({ status: 'next' }, { showStatusField: false }).some((row) => row.type === 'status')).toBe(false);
    });
    it('excludes archived parent projects including section-only ownership', () => {
        const project: Project = { id: 'parent', title: 'Parent', status: 'archived', color: '#111111', order: 0, tagIds: [], isSequential: false, createdAt: 'now', updatedAt: 'now' };
        const section: Section = { id: 'section', projectId: 'parent', title: 'Section', order: 0, createdAt: 'now', updatedAt: 'now' };
        for (const task of [{ status: 'next', projectId: 'parent' }, { status: 'next', sectionId: 'section' }] satisfies Partial<Task>[]) {
            expect(rows(task, { projects: [project], sections: [section] }).some((row) => row.type === 'status' && row.completeLabel)).toBe(false);
        }
    });
});


describe('a file the sync server refused', () => {
    it('notes "Not synced" on its View row until the give-ups clear', () => {
        const refused: Attachment = { id: 'big', kind: 'file', title: 'big.pdf', uri: 'file:///a/big.pdf', createdAt: 'now', updatedAt: 'now' };
        const notes = () => buildTaskViewModel({
            task: { id: 'task', status: 'next' }, projects: [], sections: [], areas: [], attachments: [refused], prioritiesEnabled: false,
            timeEstimatesEnabled: false, showStatusField: true, readOnly: false, t,
            formatDate: (value) => value, formatDueDate: (value) => value, formatTimeEstimateLabel: String,
        }).flatMap((row) => row.type === 'attachments' ? row.items.map((item) => item.note) : []);
        try {
            expect(notes()).toEqual([null]);
            for (let attempt = 0; attempt < 3; attempt += 1) recordNeverUploadedAttachmentRefusal(refused);
            expect(notes()).toEqual(['Not synced: the server refused this file']);
            clearAttachmentUploadGiveUps();
            expect(notes()).toEqual([null]);
        } finally {
            clearAttachmentUploadGiveUps();
        }
    });
});
