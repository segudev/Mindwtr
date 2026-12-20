import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from '../../contexts/language-context';
import { thingsLabel } from './ThingsGlyph';

export function ThingsProjectNotes({ notes, onEdit }: { notes: string; onEdit?: () => void }) {
    const { language } = useLanguage();
    const id = useId();
    const text = useRef<HTMLParagraphElement>(null);
    const [expanded, setExpanded] = useState(false);
    const [overflow, setOverflow] = useState(false);
    useLayoutEffect(() => {
        const node = text.current!;
        const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1);
        if (expanded) return;
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [expanded, notes]);

    return (
        <div className="things-project-notes">
            <p id={id} ref={text} data-expanded={expanded} onDoubleClick={onEdit}>{notes}</p>
            {(overflow || expanded) && (
                <button aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                    {thingsLabel(expanded ? 'lessNotes' : 'moreNotes', language)}
                </button>
            )}
        </div>
    );
}
