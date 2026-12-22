import { Bell, File, Flag, ListChecks, Moon, Repeat, Sun } from 'lucide-react';
import {
    getThingsDay, hasTimeComponent, isTaskCancelled, isThingsEveningPlaceholder, type RangeSelectionOptions, type Task,
} from '@mindwtr/core';
import { ThingsCheckbox } from '../Task/ThingsCheckbox';

type Props = {
    task: Task;
    projectName?: string;
    completeLabel: string;
    finished: boolean;
    pending: boolean;
    due?: string;
    today?: boolean;
    onComplete: (cancel: boolean) => void;
    onToggleSelect?: (options?: RangeSelectionOptions) => void;
    onEdit: () => void;
};
export function ThingsRow({
    task,
    projectName,
    completeLabel,
    finished,
    pending,
    due,
    today,
    onComplete,
    onEdit,
    onToggleSelect,
}: Props) {
    const evening = isThingsEveningPlaceholder(task);
    const marks = [
        today && !finished && (evening ? Moon : Sun),
        !finished && !evening && hasTimeComponent(task.startTime) && Bell,
        task.description && File,
        Boolean(task.checklist?.length) && ListChecks,
        task.recurrence && Repeat,
    ];
    const urgent = !finished && task.dueDate && getThingsDay(task.dueDate) <= getThingsDay(new Date());
    return (
        <div className="things-row" data-finished={finished || pending || undefined}>
            <button
                className="things-tick"
                data-task-complete
                aria-label={completeLabel}
                aria-pressed={finished || pending}
                onClick={(e) => {
                    e.stopPropagation();
                    onComplete(e.altKey);
                }}
            >
                <ThingsCheckbox checked={finished || pending} cancelled={isTaskCancelled(task)} />
            </button>
            <button
                className="things-row-text"
                data-task-view-toggle
                data-task-edit-trigger
                onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) {
                        e.stopPropagation();
                        onToggleSelect?.({ range: e.shiftKey });
                    } else if (e.detail === 0) onEdit();
                }}
                onDoubleClick={(e) => {
                    e.stopPropagation();
                    onEdit();
                }}
            >
                <span>
                    {task.title}
                    {marks.map((Mark, index) => Mark && (
                        <Mark key={index} size={12} strokeWidth={1.75} aria-hidden="true"
                            className={index === 0 ? 'things-row-mark things-today-mark' : 'things-row-mark'} />
                    ))}
                    {task.tags.slice(0, 2).map((tag) => (
                        <span className="things-row-tag" key={tag}>
                            {tag.replace(/^#/, '')}
                        </span>
                    ))}
                </span>
                {projectName && <small>{projectName}</small>}
            </button>
            {due && (
                <small className="things-row-due" data-urgent={urgent || undefined}>
                    <Flag size={12} strokeWidth={1.75} aria-hidden="true" />
                    {due}
                </small>
            )}
        </div>
    );
}
