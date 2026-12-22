import type { DragEvent } from 'react';
import { isProjectedRecurringTask, type ThingsGroup } from '@mindwtr/core';

export const plusDragType = 'application/x-mindwtr-new-task';

export function plusTarget(event: DragEvent<HTMLElement>, groups: ThingsGroup[], project: boolean) {
    const sheet = event.currentTarget;
    const rect = sheet.getBoundingClientRect();
    const header = sheet.querySelector('header')!.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (y < header.bottom || x > header.right + 12 || (!project && x < header.left - 12)) return;
    const heading = project && x < header.left - 6;
    const sections = [...sheet.querySelectorAll<HTMLElement>('.things-group:not(.things-ghost)')];
    if (!sections.length) return { heading, top: header.bottom - rect.top + 22 };
    let index = sections.findIndex(section => section.getBoundingClientRect().bottom + 10 >= y);
    if (index < 0) index = sections.length - 1;
    const section = sections[index];
    const group = groups[index];
    if (!group || !section) return;
    const rows = [...section.querySelectorAll<HTMLElement>(':scope > [data-task-id], :scope > .things-projection')];
    const bounds = section.getBoundingClientRect();
    if (heading && index > 0 && y < bounds.top + 10) {
        const previous = groups[index - 1];
        return { heading, group: previous, at: previous.tasks.length, top: bounds.top - rect.top - 10 };
    }
    const at = rows.findIndex(row => {
        const box = row.getBoundingClientRect();
        return y < box.top + box.height / 2;
    });
    const row = rows[at];
    const line = row?.getBoundingClientRect().top ?? rows[rows.length - 1]?.getBoundingClientRect().bottom ?? bounds.bottom;
    const offset = at < 0 ? rows.length : at;
    const before = !offset || Boolean(row && y >= line);
    if (isProjectedRecurringTask(group.tasks[offset - 1])) return;
    return { heading, group, at: offset, before, top: line - rect.top };
}
