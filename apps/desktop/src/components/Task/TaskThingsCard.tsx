import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CalendarDays, Flag, ListChecks, Maximize2, Tag } from 'lucide-react';
import { tFallback, type TaskDraft, type TaskDraftSetter, type TaskEditorFieldId } from '@mindwtr/core';
import { cn } from '../../lib/utils';
import { isImeComposing } from '../../lib/ime';
import { ThingsCheckbox } from './ThingsCheckbox';

type CardFieldId = Extract<TaskEditorFieldId, 'startTime' | 'tags' | 'checklist' | 'dueDate'>;

const CARD_FIELDS: Array<{ id: CardFieldId; icon: typeof Tag; labelKey: string; fallback: string }> = [
    { id: 'startTime', icon: CalendarDays, labelKey: 'taskEdit.startDateLabel', fallback: 'When' },
    { id: 'tags', icon: Tag, labelKey: 'taskEdit.tagsLabel', fallback: 'Tags' },
    { id: 'checklist', icon: ListChecks, labelKey: 'taskEdit.checklist', fallback: 'Checklist' },
    { id: 'dueDate', icon: Flag, labelKey: 'taskEdit.dueDateLabel', fallback: 'Deadline' },
];

type TaskThingsCardProps = {
    t: (key: string) => string;
    draft: TaskDraft;
    setField: TaskDraftSetter;
    hasChecklist: boolean;
    renderField: (fieldId: TaskEditorFieldId) => ReactNode;
    isCompleted: boolean;
    onToggleDone?: () => void;
    onClose: () => void;
    onOpenFullEditor: () => void;
};

function resizeToContent(element: HTMLTextAreaElement | null) {
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
}

export function TaskThingsCard({
    t,
    draft,
    setField,
    hasChecklist,
    renderField,
    isCompleted,
    onToggleDone,
    onClose,
    onOpenFullEditor,
}: TaskThingsCardProps) {
    const titleRef = useRef<HTMLInputElement | null>(null);
    const notesRef = useRef<HTMLTextAreaElement | null>(null);
    const [opening, setOpening] = useState(true);
    const [openedFields, setOpenedFields] = useState<Set<CardFieldId>>(() => {
        const initial = new Set<CardFieldId>();
        if (draft.startTime) initial.add('startTime');
        if (draft.tags.trim()) initial.add('tags');
        if (hasChecklist) initial.add('checklist');
        if (draft.dueDate) initial.add('dueDate');
        return initial;
    });

    useEffect(() => {
        const input = titleRef.current;
        if (!input) return;
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
    }, []);

    useLayoutEffect(() => {
        resizeToContent(notesRef.current);
    }, [draft.description]);

    const openField = (fieldId: CardFieldId) => {
        setOpenedFields((current) => {
            if (current.has(fieldId)) return current;
            const next = new Set(current);
            next.add(fieldId);
            return next;
        });
    };

    const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (isImeComposing(event) || event.defaultPrevented) return;
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
        }
    };

    const handleTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (isImeComposing(event)) return;
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            const notes = notesRef.current;
            if (!notes) return;
            notes.focus();
            notes.setSelectionRange(0, 0);
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            notesRef.current?.focus();
        }
    };

    const handleNotesKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (isImeComposing(event)) return;
        const notes = event.currentTarget;
        const atStart = notes.selectionStart === 0 && notes.selectionEnd === 0;
        if ((event.key === 'Backspace' && atStart && notes.value.length === 0) || (event.key === 'ArrowUp' && atStart)) {
            event.preventDefault();
            const title = titleRef.current;
            if (!title) return;
            title.focus();
            const end = title.value.length;
            title.setSelectionRange(end, end);
        }
    };

    const visibleFields = CARD_FIELDS.filter((field) => openedFields.has(field.id));
    const hiddenFields = CARD_FIELDS.filter((field) => !openedFields.has(field.id));
    const notesLabel = tFallback(t, 'taskEdit.descriptionPlaceholder', 'Notes');

    return (
        <div
            data-task-things-card
            onKeyDown={handleCardKeyDown}
            className="things-task-card flex-1 min-w-0 rounded-xl border border-border/70 bg-card px-3 pb-2 pt-2 shadow-[0_6px_24px_-6px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.06)] dark:border-white/10 dark:shadow-[0_8px_28px_-6px_rgb(0_0_0/0.6)]"
        >
            <div className="flex items-start gap-2">
                <button
                    type="button"
                    data-task-complete
                    onClick={onToggleDone}
                    disabled={!onToggleDone}
                    aria-pressed={isCompleted}
                    aria-label={tFallback(t, 'review.markDone', 'Mark Done')}
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
                >
                    <ThingsCheckbox checked={isCompleted} />
                </button>
                <input
                    ref={titleRef}
                    type="text"
                    data-task-card-title
                    value={draft.title}
                    onChange={(event) => setField('title', event.target.value)}
                    onKeyDown={handleTitleKeyDown}
                    aria-label={tFallback(t, 'taskEdit.titleLabel', 'Title')}
                    placeholder={tFallback(t, 'taskEdit.titleLabel', 'Title')}
                    className="min-w-0 flex-1 bg-transparent py-0.5 text-base text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                />
            </div>
            <div
                className={cn('things-task-card__reveal', opening && 'things-task-card__reveal--opening')}
                onAnimationEnd={() => setOpening(false)}
            >
                <div className="min-h-0">
                    <textarea
                        ref={notesRef}
                        data-task-card-notes
                        rows={1}
                        value={draft.description}
                        onChange={(event) => setField('description', event.target.value)}
                        onKeyDown={handleNotesKeyDown}
                        aria-label={notesLabel}
                        placeholder={notesLabel}
                        className="mt-1 block min-h-[3.25rem] w-full resize-none overflow-hidden bg-transparent pl-8 text-sm leading-6 text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                    />
                    {visibleFields.length > 0 && (
                        <div className="mt-2 flex flex-col gap-3 pl-8 pr-1">
                            {visibleFields.map((field) => (
                                <div key={field.id} data-task-card-field={field.id} className="animate-in fade-in slide-in-from-top-1 duration-200">
                                    {renderField(field.id)}
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="mt-2 flex items-center justify-end gap-0.5">
                        {hiddenFields.map(({ id, icon: Icon, labelKey, fallback }) => {
                            const label = tFallback(t, labelKey, fallback);
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    data-task-card-add={id}
                                    onClick={() => openField(id)}
                                    title={label}
                                    aria-label={label}
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                                >
                                    <Icon className="h-[17px] w-[17px]" strokeWidth={1.6} />
                                </button>
                            );
                        })}
                        <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
                        <button
                            type="button"
                            data-task-card-full-editor
                            onClick={onOpenFullEditor}
                            title={tFallback(t, 'taskEdit.moreOptions', 'More options')}
                            aria-label={tFallback(t, 'taskEdit.moreOptions', 'More options')}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        >
                            <Maximize2 className="h-[15px] w-[15px]" strokeWidth={1.6} />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
