import { useState, type KeyboardEvent } from 'react';
import { isImeComposing } from '../../lib/ime';

export function InlineEdit({
    label,
    initial = '',
    multiline,
    busy,
    onSave,
    onCancel,
}: {
    label: string;
    initial?: string;
    multiline?: boolean;
    busy?: boolean;
    onSave: (value: string) => void;
    onCancel: () => void;
}) {
    const [value, setValue] = useState(initial);
    const save = () => {
        if (busy) return;
        if (!multiline && !value.trim()) onCancel();
        else onSave(value.trim());
    };
    const onKeyDown = (event: KeyboardEvent) => {
        if (isImeComposing(event)) return;
        if (
            event.key === 'Escape' ||
            (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey))
        ) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') onCancel();
            else save();
        }
    };
    const props = {
        value,
        'aria-label': label,
        placeholder: label,
        readOnly: busy,
        autoFocus: true,
        onKeyDown,
        onBlur: save,
        className: 'things-inline-edit',
    };
    return multiline ? (
        <textarea {...props} rows={3} onChange={(event) => setValue(event.target.value)} />
    ) : (
        <input {...props} onChange={(event) => setValue(event.target.value)} />
    );
}
