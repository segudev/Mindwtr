import { useLayoutEffect, useRef, type RefObject } from 'react';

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
