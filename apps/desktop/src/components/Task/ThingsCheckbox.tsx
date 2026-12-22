import { cn } from '../../lib/utils';

type ThingsCheckboxProps = {
    checked?: boolean;
    cancelled?: boolean;
    className?: string;
};

export function ThingsCheckbox({ checked = false, cancelled = false, className }: ThingsCheckboxProps) {
    return (
        <span
            aria-hidden="true"
            data-things-checkbox={checked ? 'checked' : 'unchecked'}
            className={cn('things-checkbox', checked && 'things-checkbox--checked', className)}
        >
            <svg viewBox="0 0 12 12" className="things-checkbox__mark" fill="none">
                <path d={cancelled ? 'M3 6h6' : 'M2.6 6.3 4.9 8.5 9.4 3.6'} />
            </svg>
        </span>
    );
}
