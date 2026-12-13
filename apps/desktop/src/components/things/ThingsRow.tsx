import { File, Flag, Repeat, Sun } from 'lucide-react';
import type { RangeSelectionOptions, Task } from '@mindwtr/core';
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
                <ThingsCheckbox checked={finished || pending} />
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
                    {today && !finished && <Sun size={13} className="things-today-mark" aria-hidden="true" />}
                    {task.title} {task.description && <File size={11} />}{' '}
                    {task.recurrence && <Repeat size={11} />}
                    {task.tags.slice(0, 2).map((tag) => (
                        <span className="things-row-tag" key={tag}>
                            {tag.replace(/^#/, '')}
                        </span>
                    ))}
                </span>
                {projectName && <small>{projectName}</small>}
            </button>
            {due && (
                <small className="things-row-due">
                    <Flag size={12} className="things-deadline-mark" aria-hidden="true" />
                    {due}
                </small>
            )}
        </div>
    );
}
