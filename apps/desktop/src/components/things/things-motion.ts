import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createTaskCancellationUndo, taskRevisionOf, undoTaskCompletion, type Task } from '@mindwtr/core';
import { reportError } from '../../lib/report-error';
import { getTaskCompletionLingerMs } from '../../lib/task-completion-linger';

function timing(speed: 'fast' | 'medium' | 'slow'): KeyframeAnimationOptions | undefined {
    const style = getComputedStyle(document.documentElement);
    const value = style.getPropertyValue('--things-' + speed).trim();
    const duration = parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
    return duration > 0 ? { duration, easing: style.getPropertyValue('--things-ease').trim() } : undefined;
}

function leave(element: HTMLElement) {
    element.classList.add('things-ghost');
    element.setAttribute('inert', '');
    element.setAttribute('aria-hidden', 'true');
}

export function fadeOnRemove(element: HTMLElement | null) {
    const parent = element?.parentElement;
    if (!element || !parent) return;
    return () => {
        const options = timing('fast');
        if (!options) return;
        const ghost = element.cloneNode(true) as HTMLElement;
        leave(ghost);
        ghost.removeAttribute('role');
        delete ghost.dataset.thingsDatePopover;
        parent.append(ghost);
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], options).onfinish = () => ghost.remove();
    };
}

const CARD_OVERLAP = 4;

export function useCardMotion(rootRef: RefObject<HTMLElement | null>, enabled: boolean, open: boolean) {
    const shown = useRef<HTMLElement | null>(null);
    const wasOpen = useRef(open);
    const stop = useRef<() => number | undefined>(() => undefined);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!enabled || !root) return;
        const start = stop.current() ?? (open ? 0 : 1);
        const leaving = shown.current;
        const entering = root.querySelector<HTMLElement>('.things-row, .things-task-card');
        shown.current = entering;
        if (wasOpen.current === open) return;
        wasOpen.current = open;
        if (!open && document.activeElement === document.body) root.focus({ preventScroll: true });
        const options = timing('slow');
        const card = open ? entering : leaving;
        const row = open ? leaving : entering;
        const details = card?.querySelector<HTMLElement>('.things-task-card__reveal');
        if (!options || !card || !row || !leaving || !details) return;

        leave(leaving);
        root.append(leaving);
        root.dataset.thingsMotion = open ? 'opening' : 'closing';
        const rowPadding = 2 * CARD_OVERLAP;
        const rowHeight = open ? row.offsetHeight + rowPadding : root.offsetHeight;
        const cardHeight = card.offsetHeight;
        const detailsHeight = details.offsetHeight;
        const closedDetails = Math.max(0, rowHeight + CARD_OVERLAP - (cardHeight - detailsHeight));
        const end = open ? 1 : 0;
        const between = (closed: number, opened: number, at: number) => closed + (opened - closed) * at + 'px';
        const fade = [{ opacity: start }, { opacity: end }];

        const main = details.animate([
            { height: between(closedDetails, detailsHeight, start), opacity: start },
            { height: between(closedDetails, detailsHeight, end), opacity: end },
        ], options);
        const animations = [
            main,
            card.animate(fade, { ...options, pseudoElement: '::before' }),
            row.animate([{ opacity: 1 - start }, { opacity: 1 - end }], options),
        ];
        if (!open) animations.push(root.animate([
            { height: between(rowHeight, cardHeight - CARD_OVERLAP, start) },
            { height: rowHeight + 'px' },
        ], options));

        stop.current = () => {
            stop.current = () => undefined;
            const progress = main.effect?.getComputedTiming().progress ?? 1;
            animations.forEach(animation => animation.cancel());
            leaving.remove();
            delete root.dataset.thingsMotion;
            return start + (end - start) * progress;
        };
        main.onfinish = () => stop.current();
    }, [rootRef, enabled, open]);
}

const isFinished = (task: Task) => task.status === 'done' || task.status === 'archived';

export function useLingeringTasks(tasks: Task[], listKey: string) {
    const [state, setState] = useState({ tasks, listKey, pending: new Map<string, { before: Task; expected: Task }>() });
    let current = state;
    if (state.tasks !== tasks || state.listKey !== listKey) {
        const pending = new Map<string, { before: Task; expected: Task }>();
        if (state.listKey === listKey && getTaskCompletionLingerMs() > 0) {
            const previous = new Map(state.tasks.map(task => [task.id, task]));
            for (const task of tasks) {
                if (!isFinished(task) || task.deletedAt || task.purgedAt) continue;
                const old = previous.get(task.id);
                const entry = state.pending.get(task.id);
                if (old && !isFinished(old)) pending.set(task.id, { before: old, expected: task });
                else if (entry && entry.expected.status === task.status && taskRevisionOf(entry.expected) === taskRevisionOf(task)) {
                    pending.set(task.id, entry);
                }
            }
        }
        current = { tasks, listKey, pending };
        setState(current);
    }
    const { pending } = current;
    const finished = [...pending.keys()].join();
    useEffect(() => {
        if (!finished) return;
        const timer = window.setTimeout(
            () => setState(value => ({ ...value, pending: new Map() })), getTaskCompletionLingerMs(),
        );
        return () => window.clearTimeout(timer);
    }, [finished]);
    const shown = useMemo(() => pending.size ? tasks.map(task => pending.get(task.id)?.before ?? task) : tasks, [pending, tasks]);
    return {
        shown,
        live: (task: Task) => {
            const entry = pending.get(task.id);
            return entry?.before === task ? entry.expected : task;
        },
        undo: (id: string) => {
            const entry = pending.get(id);
            if (!entry) return undefined;
            const { before: task, expected } = entry;
            if (expected.cancelledAt) {
                const restore = createTaskCancellationUndo(task, expected.cancelledAt);
                return () => void restore().catch(error => reportError('Failed to undo cancellation', error));
            }
            return () => void undoTaskCompletion(id, task.status, task.isFocusedToday === true, { expected })
                .catch(error => reportError('Failed to undo task completion', error));
        },
    };
}

const MAX_LIST_CHANGES = 12;
const LIST_ITEMS = ['.things-group', '.things-group > [data-task-id]', '.things-composer']
    .map(selector => selector + ':not(.things-ghost)').join();
const FOLDED = { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };

function currentBox(element: HTMLElement): Keyframe {
    const { height, marginTop, marginBottom, paddingTop, paddingBottom, opacity } = getComputedStyle(element);
    return { height, marginTop, marginBottom, paddingTop, paddingBottom, opacity };
}

const itemId = (element: HTMLElement) =>
    element.dataset.taskId ?? element.querySelector('h2')?.textContent ?? element.className;

function resize(element: HTMLElement, from: Keyframe, to: Keyframe, options: KeyframeAnimationOptions, onDone: () => void) {
    element.dataset.thingsFolding = '';
    element.animate([from, to], options).onfinish = onDone;
}

export function useListMotion(rootRef: RefObject<HTMLElement | null>, listKey: string) {
    const seen = useRef<{ listKey: string; items: { element: HTMLElement; parent: HTMLElement; id: string; top: number }[] }>(undefined);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const before = seen.current;
        const items = [...root.querySelectorAll<HTMLElement>(LIST_ITEMS)]
            .map(element => ({ element, parent: element.parentElement!, id: itemId(element), top: element.offsetTop }));
        seen.current = { listKey, items };
        const sameList = before?.listKey === listKey;
        if (!sameList) root.querySelectorAll('[data-things-ghost-id]').forEach(ghost => ghost.remove());
        const options = timing('slow');
        if (!sameList || !options) return;

        const known = new Set(before.items.map(item => item.element));
        const removed = before.items.filter(({ element, parent }) => !element.isConnected && parent.isConnected);
        const added = items.filter(({ element, parent }) =>
            !known.has(element) && (known.has(parent) || !parent.matches('.things-group')));
        if (removed.length + added.length > MAX_LIST_CHANGES) return;

        if (!removed.length && !added.length) {
            if (items.every(({ element }, index) => element === before.items[index]?.element)) return;
            const positions = new Map(before.items.map(item => [item.element, item]));
            for (const { element, parent, top } of items) {
                const previous = positions.get(element);
                if (previous?.parent !== parent || !element.dataset.taskId || previous.top === top) continue;
                element.animate([{ transform: 'translateY(' + (previous.top - top) + 'px)' }, { transform: 'none' }], options);
            }
            return;
        }
        for (const { element, parent, id } of removed) {
            const siblings = before.items.filter(item => item.parent === parent).map(item => item.element);
            const at = siblings.indexOf(element);
            const stays = (item: HTMLElement) => item.parentElement === parent;
            const previous = siblings.slice(0, at).reverse().find(stays);
            const next = siblings.slice(at + 1).find(stays);
            if (previous) previous.after(element);
            else if (next) next.before(element);
            else parent.append(element);
            const box = currentBox(element);
            element.getAnimations().forEach(animation => animation.cancel());
            leave(element);
            delete element.dataset.taskId;
            element.dataset.thingsGhostId = id;
            resize(element, box, FOLDED, options, () => element.remove());
        }
        for (const { element, parent, id } of added) {
            const box = currentBox(element);
            const ghost = [...parent.children].find(child =>
                child instanceof HTMLElement && child.dataset.thingsGhostId === id) as HTMLElement | undefined;
            const from = ghost ? currentBox(ghost) : FOLDED;
            ghost?.remove();
            resize(element, from, box, options, () => delete element.dataset.thingsFolding);
        }
    });
}
