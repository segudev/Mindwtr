import { RecurrenceField } from '../Task/fields/RecurrenceField';
import { TaskRecurrenceOverlay } from '../Task/TaskRecurrenceOverlay';
import { useTaskItemRecurrence } from '../Task/useTaskItemRecurrence';
import { ChecklistField } from '../Task/TaskForm/ChecklistField';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createTaskDraft, setTaskDraftField, taskDraftToChangedUpdatePatch } from '@mindwtr/core/task-draft';
import { DEFAULT_PROJECT_COLOR, editRRuleString, getLocalizedWeekdayLabels, getThingsDay, parseRRuleString, useTaskStore, type Task, type TaskDraftSetter, type ThingsInsertion } from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { TaskThingsCard } from '../Task/TaskThingsCard';
import { registerTaskEditExitRequest } from '../Task/task-edit-session';
import { registerUndoableAction } from '../../lib/undo-registry';
import { saveListChange } from './things-lists';

export function ThingsComposer({
    initial,
    insertion,
    onClose,
}: {
    initial: Partial<Task>;
    insertion?: ThingsInsertion;
    onClose: (id?: string) => void;
}) {
    const { t, language } = useLanguage();
    const projects = useTaskStore((s) => s.projects);
    const areas = useTaskStore((s) => s.areas);
    const [base] = useState<Task>(() => ({
        id: crypto.randomUUID(),
        title: '',
        status: 'next',
        reminderPolicy: 'inherit',
        contexts: [],
        tags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...initial,
    }));
    const [draft, setDraft] = useState(() => createTaskDraft(base));
    const setField: TaskDraftSetter = (key, value) => setDraft(prev => setTaskDraftField(prev, key, value));
    const recurrence = useTaskItemRecurrence({ task: base, draft, setField });
    const parsed = parseRRuleString(draft.recurrenceRRule);
    const [checklist, setChecklist] = useState<NonNullable<Task['checklist']>>([]);
    const checklistRef = useRef(checklist);
    const updateChecklist = useCallback((items: NonNullable<Task['checklist']>) => {
        checklistRef.current = items;
        setChecklist(items);
    }, []);
    const root = useRef<HTMLDivElement>(null);
    const pending = useRef<Promise<boolean> | null>(null);
    const latest = useRef({ draft, onClose });
    latest.current = { draft, onClose };
    const save = useCallback(
        (edit = false, done = false) => {
            if (pending.current) return pending.current;
            const { draft, onClose } = latest.current;
            if (!draft.title.trim()) {
                onClose();
                return Promise.resolve(true);
            }
            const patch = taskDraftToChangedUpdatePatch(draft, base);
            const items = checklistRef.current
                .filter((item) => item.title.trim())
                .map((item) => ({ ...item, title: item.title.trim() }));
            pending.current = useTaskStore
                .getState()
                .addTask(
                    draft.title.trim(),
                    {
                        ...initial,
                        ...patch,
                        ...(done ? { status: 'done' as const } : {}),
                        checklist: items,
                    },
                    { captureId: base.id, insertion },
                )
                .then((result) => {
                    if (!result.success) {
                        useUiStore.getState().showToast(result.error || t('common.error'), 'error');
                        return false;
                    }
                    const created = result.id && useTaskStore.getState()._tasksById.get(result.id);
                    if (created) registerUndoableAction(() => {
                        const store = useTaskStore.getState();
                        if (store._tasksById.get(created.id)?.updatedAt === created.updatedAt) {
                            void saveListChange(() => store.deleteTask(created.id), t('common.error'));
                        }
                    });
                    onClose(result.id);
                    if (edit && result.id) useUiStore.getState().setEditingTaskId(result.id);
                    return true;
                })
                .catch((error) => {
                    useUiStore.getState().showToast(String(error), 'error');
                    return false;
                })
                .finally(() => {
                    pending.current = null;
                });
            return pending.current;
        },
        [base, initial, insertion, t],
    );
    useEffect(
        () =>
            registerTaskEditExitRequest((action) => {
                void save().then((ok) => {
                    if (ok) action();
                });
            }),
        [save],
    );
    useEffect(() => {
        const outside = (e: PointerEvent) => {
            if (
                !(e.target instanceof Element) ||
                root.current?.contains(e.target) ||
                e.target.closest('[role="dialog"],[role="menu"],[role="listbox"]')
            )
                return;
            void save();
        };
        document.addEventListener('pointerdown', outside, true);
        return () => document.removeEventListener('pointerdown', outside, true);
    }, [save]);
    return (
        <div ref={root} className="things-composer">
            <TaskThingsCard
                t={t}
                draft={draft}
                setField={setField}
                language={language}
                isCompleted={false}
                onToggleDone={() => void save(false, true)}
                hasChecklist={checklist.some((item) => item.title.trim())}
                creating
                onClose={() => void save()}
                onOpenFullEditor={() => void save(true)}
                projects={projects}
                areas={areas}
                tokenOptions={[]}
                people={[]}
                onCreateProject={async (title) =>
                    (await useTaskStore.getState().addProject(title, DEFAULT_PROJECT_COLOR))?.id ?? null
                }
                renderField={field => field === 'recurrence' ? (
                    <RecurrenceField t={t} language={language} nativeDateInputLocale={language}
                        editRecurrence={draft.recurrence} editRecurrenceStrategy={draft.recurrenceStrategy}
                        editRecurrenceRRule={draft.recurrenceRRule} editShowFutureRecurrence={draft.showFutureRecurrence}
                        monthlyRecurrence={recurrence.monthlyRecurrence} parsedRecurrenceRRule={parsed}
                        recurrenceEndMode={parsed.count ? 'count' : parsed.until ? 'until' : 'never'}
                        recurrenceDefaultEndDate={parsed.until || getThingsDay(draft.dueDate || draft.startTime || new Date())}
                        onRecurrenceChange={value => setField('recurrence', value)}
                        onRecurrenceStrategyChange={value => setField('recurrenceStrategy', value)}
                        onRecurrenceRRuleChange={value => setField('recurrenceRRule', value)}
                        onShowFutureRecurrenceChange={value => setField('showFutureRecurrence', value)}
                        openCustomRecurrence={recurrence.openCustomRecurrence}
                        buildRecurrenceRRule={(rule, overrides) => editRRuleString(draft.recurrenceRRule, rule, overrides)} />
                ) : (
                    <ChecklistField
                        t={t}
                        taskId={base.id}
                        checklist={checklist}
                        compact
                        onDraftChange={updateChecklist}
                        resetTaskChecklist={() => undefined}
                    />
                )}
            />
            <TaskRecurrenceOverlay recurrence={recurrence} t={t} weekdayLabels={getLocalizedWeekdayLabels(language, 'long')} />
        </div>
    );
}
