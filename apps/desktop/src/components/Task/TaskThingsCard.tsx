import { toTaskDraftDateTimeLocalValue } from '@mindwtr/core/task-draft';
import { ThingsTags } from '../things/ThingsTags';
import { listenThingsCommands, thingsDesktop } from '../../lib/things-desktop';
import { thingsLabel } from '../things/ThingsGlyph';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Archive, CalendarDays, Flag, ListChecks, Maximize2, Moon, Sun, Tag, X } from 'lucide-react';
import {
    formatTaskRelativeDate,
    getDateFormattingConfig,
    safeParseDate,
    tFallback,
    type TaskDraft,
    type TaskDraftSetter,
    type TaskEditorFieldId,
    type Area,
    type Project,
    getThingsDay, getThingsWhenPatch, hasTimeComponent, isThingsEveningPlaceholder, useTaskStore, type ThingsWhen,
} from '@mindwtr/core';
import { TaskInput, type TaskInputAcceptedSuggestion } from './TaskInput';
import { applyTitleSuggestionToDraft } from './task-title-suggestion';
import { cn } from '../../lib/utils';
import { isImeComposing } from '../../lib/ime';
import { ThingsCheckbox } from './ThingsCheckbox';
import { ThingsDatePopover, type ThingsDatePopoverMode } from './ThingsDatePopover';

type CardFieldId = Extract<TaskEditorFieldId, 'tags' | 'checklist'>;

const CARD_FIELDS: Array<{ id: CardFieldId; icon: typeof Tag; labelKey: string; fallback: string }> = [
    { id: 'tags', icon: Tag, labelKey: 'taskEdit.tagsLabel', fallback: 'Tags' },
    { id: 'checklist', icon: ListChecks, labelKey: 'taskEdit.checklist', fallback: 'Checklist' },
];

const FOOTER_ICON_CLASS = 'flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

function withDate(previous: string, dateKey: string): string {
    const timePart = previous.length > 10 ? previous.slice(10) : '';
    return `${dateKey}${timePart}`;
}

type TaskThingsCardProps = {
    t: (key: string) => string;
    draft: TaskDraft;
    setField: TaskDraftSetter;
    hasChecklist: boolean;
    creating?: boolean;
    renderField: (fieldId: TaskEditorFieldId) => ReactNode;
    isCompleted: boolean;
    language: string;
    onToggleDone?: () => void;
    onClose: () => void;
    onOpenFullEditor: () => void;
    projects: Project[];
    areas: Area[];
    tokenOptions: readonly string[];
    people: readonly string[];
    onCreateProject: (title: string) => Promise<string | null>;
    onAcceptTitleSuggestion?: (suggestion: TaskInputAcceptedSuggestion) => boolean | Promise<boolean>;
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
    creating = false,
    renderField,
    isCompleted,
    language,
    onToggleDone,
    onClose,
    onOpenFullEditor,
    projects,
    areas,
    tokenOptions,
    people,
    onCreateProject,
    onAcceptTitleSuggestion,
}: TaskThingsCardProps) {
    const whenButtonRef = useRef<HTMLButtonElement | null>(null);
    const deadlineButtonRef = useRef<HTMLButtonElement | null>(null);
    const [datePopover, setDatePopover] = useState<ThingsDatePopoverMode | null>(null);
    const previousPopover = useRef(datePopover);
    useLayoutEffect(() => {
        if (previousPopover.current && !datePopover) {
            const anchor = previousPopover.current === 'when' ? whenButtonRef : deadlineButtonRef;
            anchor.current?.focus({ preventScroll: true });
        }
        previousPopover.current = datePopover;
    }, [datePopover]);
    const taskReminderDefault = useTaskStore(s => s.settings.taskReminderDefault);
    const titleRef = useRef<HTMLInputElement | null>(null);
    const notesRef = useRef<HTMLTextAreaElement | null>(null);
    const [showRepeat, setShowRepeat] = useState(creating && !!draft.recurrence);
    const [opening, setOpening] = useState(true);
    const [requestedField, setRequestedField] = useState<CardFieldId>();
    const [openedFields, setOpenedFields] = useState<Set<CardFieldId>>(() => {
        const initial = new Set<CardFieldId>();
        if (draft.tags.trim() || draft.contexts.trim()) initial.add('tags');
        if (hasChecklist) initial.add('checklist');
        return initial;
    });

    useEffect(() => {
        const input = titleRef.current;
        if (!input) return;
        input.focus({preventScroll: thingsDesktop});
        const end = input.value.length;
        input.setSelectionRange(end, end);
    }, []);

    useLayoutEffect(() => {
        resizeToContent(notesRef.current);
    }, [draft.description]);

    const hasTags = Boolean(draft.tags.trim() || draft.contexts.trim());
    useEffect(() => {
        if (!hasTags) return;
        setOpenedFields((current) => {
            if (current.has('tags')) return current;
            const next = new Set(current);
            next.add('tags');
            return next;
        });
    }, [hasTags]);

    const handleTitleSuggestion = async (suggestion: TaskInputAcceptedSuggestion) => {
        if (await onAcceptTitleSuggestion?.(suggestion)) return true;
        return applyTitleSuggestionToDraft(suggestion, draft, setField, areas);
    };

    const openField = (fieldId: CardFieldId) => {
        setRequestedField(fieldId);
        setOpenedFields((current) => {
            if (current.has(fieldId)) return current;
            const next = new Set(current);
            next.add(fieldId);
            return next;
        });
    };

    useEffect(() => {
        if (!thingsDesktop) return;
        return listenThingsCommands(command => {
            if (document.querySelector('[aria-modal="true"],.things-find,[role="menu"]')) return;
            if (command === 'when' || command === 'deadline') setDatePopover(command);
            if (command === 'repeat') setShowRepeat(true);
            if (command === 'checklist') openField('checklist');
            if (command === 'tags') {
                openField('tags');
                titleRef.current?.closest('[data-task-things-card]')?.querySelector<HTMLInputElement>('[data-task-card-field="tags"] input')?.focus();
            }
        });
    }, []);

    const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (isImeComposing(event) || event.defaultPrevented) return;
        if (thingsDesktop && event.metaKey && !event.altKey && !event.ctrlKey) {
            const key = event.code;
            if (event.shiftKey && key === 'KeyR') {
                event.preventDefault();
                setShowRepeat(true);
                return;
            }
            const field = event.shiftKey && key === 'KeyC' ? 'checklist' : event.shiftKey && key === 'KeyT' ? 'tags' : null;
            if (field) {
                event.preventDefault();
                openField(field);
                const card = event.currentTarget;
                requestAnimationFrame(() => card.querySelector<HTMLElement>('[data-task-card-field="' + field + '"] input')?.focus({preventScroll:true}));
                return;
            }
            if ((!event.shiftKey && key === 'KeyS') || (event.shiftKey && key === 'KeyD')) {
                event.preventDefault();
                setDatePopover(event.shiftKey ? 'deadline' : 'when');
                return;
            }
        }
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
            notes.focus({preventScroll:thingsDesktop});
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

    const locale = 'en-US';
    const todayKey = getThingsDay(new Date());
    const formatShortDate = (value: string) => {
        const date = safeParseDate(value.slice(0, 10));
        return date ? new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(date) : value;
    };
    const isSomeday = draft.status === 'someday';
    const whenDay = isSomeday
        ? tFallback(t, 'status.someday', 'Someday')
        : draft.startTime
            ? (draft.startTime.slice(0, 10) === todayKey ? tFallback(t, 'quickDate.today', 'Today') : formatShortDate(draft.startTime))
            : null;
    const isEvening = isThingsEveningPlaceholder(draft) && draft.startTime.slice(0, 10) === todayKey;
    const WhenIcon = isEvening ? Moon : Sun;
    const whenLabel = isEvening
        ? thingsLabel('evening')
        : whenDay && !isSomeday && hasTimeComponent(draft.startTime) ? whenDay + ' · ' + draft.startTime.slice(11, 16) : whenDay;
    const dueRelative = draft.dueDate
        ? formatTaskRelativeDate({ value: draft.dueDate, kind: 'due', now: new Date(), dateFormatting: { ...getDateFormattingConfig(), language } })
        : null;
    const dueIsPressing = Boolean(draft.dueDate) && draft.dueDate.slice(0, 10) <= todayKey;
    const selectWhen = (value: ThingsWhen) => {
        const patch = getThingsWhenPatch(value, { ...draft, isFocusedToday: draft.focusedToday }, new Date(), { taskReminderDefault });
        if (!patch) return;
        if (patch.status) setField('status', patch.status);
        if (patch.isFocusedToday !== undefined) setField('focusedToday', patch.isFocusedToday);
        if (patch.reminderPolicy) setField('reminderPolicy', patch.reminderPolicy);
        if (patch.startReminderLeadMinutes !== undefined) setField('startReminderLeadMinutes', patch.startReminderLeadMinutes);
        setField('startTime', toTaskDraftDateTimeLocalValue(patch.startTime));
        setDatePopover(null);
    };
    const selectDeadline = (dateKey: string) => {
        setField('dueDate', withDate(draft.dueDate, dateKey));
        setDatePopover(null);
    };
    const clearDeadline = () => {
        setField('dueDate', '');
        setDatePopover(null);
    };
    const whenTitle = thingsDesktop ? thingsLabel('when') : tFallback(t, 'taskEdit.startDateLabel', 'When');
    const deadlineTitle = thingsDesktop ? thingsLabel('deadline') : tFallback(t, 'taskEdit.dueDateLabel', 'Deadline');

    const visibleFields = CARD_FIELDS.filter((field) => openedFields.has(field.id) && (!thingsDesktop || field.id !== 'tags'));
    const hiddenFields = CARD_FIELDS.filter((field) => !openedFields.has(field.id));
    const notesLabel = thingsDesktop ? thingsLabel('notes') : tFallback(t, 'taskEdit.descriptionPlaceholder', 'Notes');

    const deadlineDetails = draft.dueDate && (
            <div data-task-card-deadline className="group/deadline mt-1 flex items-center gap-2 pl-8 text-[13px]">
                <button
                    ref={deadlineButtonRef}
                    type="button"
                    onClick={() => setDatePopover('deadline')}
                    className="flex items-center gap-1.5 rounded-md py-0.5 text-foreground hover:text-foreground/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                    <Flag className={cn('h-3.5 w-3.5', dueIsPressing ? 'text-destructive' : 'text-muted-foreground')} strokeWidth={1.75} />
                    <span>{deadlineTitle}: {formatShortDate(draft.dueDate)}</span>
                    {dueRelative && (
                        <span className={dueIsPressing ? 'text-destructive' : 'text-muted-foreground'}>
                            {dueRelative.label.toLocaleLowerCase(locale)}
                        </span>
                    )}
                </button>
                <button
                    type="button"
                    data-task-card-clear-deadline
                    onClick={clearDeadline}
                    aria-label={tFallback(t, 'quickDate.noDate', 'No date')}
                    className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover/deadline:opacity-100"
                >
                    <X className="h-3.5 w-3.5" />
                </button>
            </div>
        );

    return (
        <div
            data-task-things-card
            data-creating={creating || undefined}
            onKeyDown={handleCardKeyDown}
            className="things-task-card flex-1 min-w-0 rounded-xl border border-border/70 bg-card px-3 pb-2 pt-2 shadow-[0_6px_24px_-6px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.06)] dark:border-white/10 dark:shadow-[0_8px_28px_-6px_rgb(0_0_0/0.6)]"
        >
            <div className="things-card-header flex items-start gap-2">
                <button
                    type="button"
                    data-task-complete
                    onClick={onToggleDone}
                    disabled={!onToggleDone}
                    aria-pressed={isCompleted}
                    aria-label={tFallback(t, 'review.markDone', 'Mark Done')}
                    className="things-tick mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
                >
                    <ThingsCheckbox checked={isCompleted} />
                </button>
                <TaskInput
                    inputRef={titleRef}
                    dataAttributes={{ 'data-task-card-title': true }}
                    value={draft.title}
                    onChange={(value) => setField('title', value)}
                    onKeyDown={handleTitleKeyDown}
                    projects={projects}
                    areas={areas}
                    contexts={tokenOptions}
                    people={people}
                    onCreateProject={onCreateProject}
                    onAcceptSuggestion={handleTitleSuggestion}
                    ariaLabel={tFallback(t, 'taskEdit.titleLabel', 'Title')}
                    placeholder={thingsDesktop ? thingsLabel('newTask') : tFallback(t, 'taskEdit.titleLabel', 'Title')}
                    containerClassName="min-w-0 flex-1"
                    className="w-full bg-transparent py-0.5 text-base text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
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
                    {!thingsDesktop && deadlineDetails}
                    {showRepeat && <div data-task-card-field="recurrence">{renderField('recurrence')}</div>}
                    {visibleFields.length > 0 && (
                        <div className="mt-2 flex flex-col gap-3 pl-8 pr-1">
                            {visibleFields.map((field) => (
                                <div key={field.id} data-task-card-field={field.id} className="animate-in fade-in slide-in-from-top-1 duration-200">
                                    {renderField(field.id)}
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="things-card-actions mt-2 flex items-center justify-end gap-0.5">
                        {thingsDesktop && openedFields.has('tags') && <div data-task-card-field="tags" className="things-tag-footer">
                            <ThingsTags contexts={draft.contexts} projectId={draft.projectId} areaId={draft.areaId}
                                onContexts={value => setField('contexts', value)} value={draft.tags} onChange={value => setField('tags', value)}
                                label={t('taskEdit.tagsLabel')} removeLabel={tFallback(t, 'common.remove', 'Remove')}
                                newTagLabel={thingsLabel('newTag')} autoFocus={requestedField === 'tags'}/>
                        </div>}
                        {whenLabel ? (
                            <span data-task-card-when className="group/when mr-auto inline-flex items-center rounded-md bg-muted/70 text-[13px] text-foreground">
                                <button
                                    ref={whenButtonRef}
                                    type="button"
                                    onClick={() => setDatePopover('when')}
                                    className="flex items-center gap-1.5 rounded-md py-1 pl-2 pr-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                                >
                                    {isSomeday
                                        ? <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                                        : draft.startTime.slice(0, 10) === todayKey
                                            ? <WhenIcon className="things-today-mark h-3.5 w-3.5" />
                                            : <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />}
                                    {whenLabel}
                                </button>
                                <button
                                    type="button"
                                    data-task-card-clear-when
                                    onClick={() => selectWhen({ kind: 'anytime' })}
                                    aria-label={tFallback(t, 'quickDate.noDate', 'No date')}
                                    className="mr-1 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover/when:opacity-100"
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </span>
                        ) : (
                            <button
                                ref={whenButtonRef}
                                type="button"
                                data-task-card-add="startTime"
                                onClick={() => setDatePopover('when')}
                                title={whenTitle}
                                aria-label={whenTitle}
                                className={FOOTER_ICON_CLASS}
                            >
                                <CalendarDays className="h-[17px] w-[17px]" strokeWidth={1.75} />
                            </button>
                        )}
                        {thingsDesktop && deadlineDetails}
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
                                    className={FOOTER_ICON_CLASS}
                                >
                                    <Icon className="h-[17px] w-[17px]" strokeWidth={1.75} />
                                </button>
                            );
                        })}
                        {!draft.dueDate && (
                            <button
                                ref={deadlineButtonRef}
                                type="button"
                                data-task-card-add="dueDate"
                                onClick={() => setDatePopover('deadline')}
                                title={deadlineTitle}
                                aria-label={deadlineTitle}
                                className={FOOTER_ICON_CLASS}
                            >
                                <Flag className="h-[17px] w-[17px]" strokeWidth={1.75} />
                            </button>
                        )}
                        {thingsDesktop ? <>
                            {creating && <button type="button" className="things-card-save" onClick={onClose} disabled={!draft.title.trim()}>
                                {t('common.add')}
                            </button>}
                        </> : <>
                        <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
                        <button
                            type="button"
                            data-task-card-full-editor
                            onClick={onOpenFullEditor}
                            title={tFallback(t, 'taskEdit.moreOptions', 'More options')}
                            aria-label={tFallback(t, 'taskEdit.moreOptions', 'More options')}
                            className={FOOTER_ICON_CLASS}
                        >
                            <Maximize2 className="h-[15px] w-[15px]" strokeWidth={1.75} />
                        </button>
                        </>}

                    </div>
                </div>
            </div>
            {datePopover === 'when' && (
                <ThingsDatePopover
                    mode="when"
                    anchorRef={whenButtonRef}
                    value={isSomeday ? '' : draft.startTime}
                    t={t}
                    onWhen={selectWhen}
                    onClose={() => setDatePopover(null)}
                />
            )}
            {datePopover === 'deadline' && (
                <ThingsDatePopover
                    mode="deadline"
                    anchorRef={deadlineButtonRef}
                    value={draft.dueDate}
                    t={t}
                    onSelectDate={selectDeadline}
                    onClear={clearDeadline}
                    onClose={() => setDatePopover(null)}
                />
            )}
        </div>
    );
}
