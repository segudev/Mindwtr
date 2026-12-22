import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { fadeOnRemove } from './things-motion';

export type MenuAnchor = { x: number; y: number; trigger: HTMLElement; above?: boolean };

type Props = {
    anchor: MenuAnchor;
    label: string;
    onClose: () => void;
    children: ReactNode;
};

export function ThingsActionMenu({ anchor, label, onClose, children }: Props) {
    const menu = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => fadeOnRemove(menu.current), []);
    useLayoutEffect(() => {
        const panel = menu.current!;
        const position = () => {
            const margin = 8;
            const left = Math.min(anchor.x, window.innerWidth - panel.offsetWidth - margin);
            const y = anchor.above ? anchor.y - panel.offsetHeight - 4 : anchor.y;
            const top = Math.min(y, window.innerHeight - panel.offsetHeight - margin);
            panel.style.left = Math.max(margin, left) + 'px';
            panel.style.top = Math.max(margin, top) + 'px';
        };
        position();
        panel.querySelector<HTMLElement>('input,button')?.focus({ preventScroll: true });
        const observer = new ResizeObserver(position);
        observer.observe(panel);
        window.addEventListener('resize', position);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', position);
        };
    }, [anchor]);

    useLayoutEffect(() => {
        const dismiss = (event: Event) => {
            if (event.target instanceof Element && event.target.closest('[data-things-date-popover]')) return;
            if (event.target instanceof Node && menu.current?.contains(event.target)) return;
            if (event.type === 'pointerdown' && anchor.trigger.matches('[aria-haspopup="menu"]')
                && event.target instanceof Node && anchor.trigger.contains(event.target)) return;
            onClose();
        };
        document.addEventListener('pointerdown', dismiss, true);
        document.addEventListener('scroll', dismiss, true);
        window.addEventListener('blur', onClose);
        return () => {
            document.removeEventListener('pointerdown', dismiss, true);
            document.removeEventListener('scroll', dismiss, true);
            window.removeEventListener('blur', onClose);
        };
    }, [anchor, onClose]);

    return (
        <div
            className="things-menu things-action-menu"
            ref={menu}
            role="menu"
            aria-label={label}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => {
                if (event.target instanceof Element && event.target.closest('[data-things-date-popover]')) return;
                if ((event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) && event.key !== 'Escape') return;
                const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'];
                if (!keys.includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key === 'Escape' || event.key === 'Tab') {
                    onClose();
                    anchor.trigger.focus({ preventScroll: true });
                    return;
                }
                const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)'));
                const index = items.indexOf(document.activeElement as HTMLElement);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[next]?.focus();
            }}
        >
            {children}
        </div>
    );
}
