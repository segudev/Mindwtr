import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLanguage } from '../../contexts/language-context';
import { qaDesktop } from '../../lib/things-desktop';

const widthKey = qaDesktop ? 'mindwtr.qa.sidebarWidth' : 'mindwtr.sidebarWidth';
const minWidth = 143;
const maxWidth = 360;
const viewportWidth = () => window.innerWidth;

function readWidth() {
    try {
        const value = Number(localStorage.getItem(widthKey));
        if (value >= minWidth && value <= maxWidth) return value;
    } catch { return undefined; }
}

export function ThingsSidebarFrame({ children }: { children: ReactNode }) {
    const { t } = useLanguage();
    const [preferred, setPreferred] = useState(readWidth);
    const [viewport, setViewport] = useState(viewportWidth);
    const drag = useRef<{ x: number; width: number } | null>(null);
    useEffect(() => {
        const resize = () => setViewport(viewportWidth());
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
    }, []);
    const limit = Math.max(minWidth, Math.min(maxWidth, viewport - 350));
    const clamp = (n: number) => Math.round(Math.max(minWidth, Math.min(limit, n)));
    const defaultWidth = viewport <= 530 ? minWidth : Math.max(189, Math.min(247, viewport * 0.22));
    const width = clamp(preferred ?? defaultWidth);
    const save = (next?: number) => {
        setPreferred(next);
        try {
            if (next === undefined) localStorage.removeItem(widthKey);
            else localStorage.setItem(widthKey, String(next));
        } catch { return; }
    };
    return (
        <aside className="things-sidebar" style={{ width }}>
            {children}
            <div className="things-sidebar-divider" role="separator" aria-orientation="vertical"
                aria-label={t('desktop.sidebarWidth')} tabIndex={0}
                aria-valuemin={minWidth} aria-valuemax={limit} aria-valuenow={width}
                onDoubleClick={() => save()}
                onKeyDown={event => {
                    if (event.key === 'ArrowLeft') save(clamp(width - 10));
                    else if (event.key === 'ArrowRight') save(clamp(width + 10));
                    else if (event.key === 'Home') save(minWidth);
                    else if (event.key === 'End') save(limit);
                    else if (event.key === 'Enter') save();
                    else return;
                    event.stopPropagation();
                    event.preventDefault();
                }}
                onPointerDown={event => {
                    if (event.button !== 0 || !event.isPrimary) return;
                    event.preventDefault();
                    event.currentTarget.focus({ preventScroll: true });
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { x: event.clientX, width };
                }}
                onPointerMove={event => {
                    if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
                        setPreferred(clamp(drag.current.width + event.clientX - drag.current.x));
                }}
                onPointerUp={event => {
                    if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId) && drag.current.x !== event.clientX)
                        save(clamp(drag.current.width + event.clientX - drag.current.x));
                    drag.current = null;
                }}
                onLostPointerCapture={() => { drag.current = null; }}
            />
        </aside>
    );
}
